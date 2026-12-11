/* English Learning App | 4-Tab Study Portal Controller (index.html)
 * Hash-routed (#/today, #/roadmap, #/review, #/profile), split-data (EngData),
 * Offline IndexedDB + SRS (EngDB / VocabDB), Offline TTS (EngAudio),
 * Documentary Photos + Brilliant SVG Diagrams (VocabConcepts / EngVocabVisual),
 * Learner Memory Anchor ("Đổi ảnh") and Visual Active Recall ("Ảnh → Từ").
 * Strictly CSP-safe: zero inline styles, zero inline event handlers.
 */
(function () {
  'use strict';

  var DB = window.EngDB;
  var DATA = window.EngData;
  var AUDIO = window.EngAudio;
  var VISUAL = window.EngVocabVisual;
  function getSync() { return window.EngCloudSync || null; }
  function getSwipeDeck() {
    return (window.EngSwipeDeck && typeof window.EngSwipeDeck.createController === 'function')
      ? window.EngSwipeDeck
      : null;
  }
  function getTerrarium() { return window.EngTerrarium || null; }

  var STAGE_NAMES = {
    1: 'Giai đoạn 1 · Nền tảng A1',
    2: 'Giai đoạn 2 · Xây dựng câu A2',
    3: 'Giai đoạn 3 · Cầu nối A2+',
    4: 'Giai đoạn 4 · Làm chủ B1',
    5: 'Giai đoạn 5 · Bứt phá B1+',
    6: 'Giai đoạn 6 · Tinh thông B2'
  };

  var STAGE_CEFR = {
    1: 'A1',
    2: 'A2',
    3: 'A2+',
    4: 'B1',
    5: 'B1+',
    6: 'B2'
  };

  var PART_LABELS = {
    mc: 'Trắc nghiệm',
    fill: 'Điền từ',
    build: 'Ghép câu',
    trans: 'Viết lại câu',
    review: 'Ôn tập'
  };

  var STAGE_HOOK_VIDS = {
    1: 'v_1a294a18', // A1: leisure activity (chess & morning coffee)
    2: 'v_c5220b3c', // A2: lantern (glowing Vietnamese lanterns)
    3: 'v_5b90071a', // A2+: discover (sunlit cave explorer)
    4: 'v_1761f2df', // B1: look forward to (joyful traveler packing)
    5: 'v_232303b2', // B1+: expedition (glacier team)
    6: 'v_7beb7f4a'  // B2: hypothesis (bright science lab)
  };

  var STEP_META_LABELS = {
    vocab: { no: 1, label: 'Từ vựng', practiceLabel: 'Ôn SRS', examLabel: 'Từ tổng hợp', icon: 'book' },
    grammar: { no: 2, label: 'Ngữ pháp', practiceLabel: 'Tóm tắt', examLabel: 'Trọng tâm', icon: 'layers' },
    dialogue: { no: 3, label: 'Hội thoại', practiceLabel: 'Chép chính tả', examLabel: 'Hội thoại', icon: 'message' },
    practice: { no: 4, label: 'Thực hành', practiceLabel: 'Thực hành', examLabel: 'Bài thi', icon: 'edit' }
  };

  var VALID_TABS = ['today', 'roadmap', 'review', 'profile'];
  var VALID_REVIEW_SUBTABS = ['srs', 'vocab', 'drill'];
  var VOCAB_PAGE_SIZE = 100;
  var REVIEW_MODE_KEY = 'ela_review_mode';
  var MEDIA_PREFS_KEY = 'ela_media_prefs';
  var MAX_CUSTOM_IMG_BYTES = 80 * 1024;
  var SAFE_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=]+$/i;

  /* ---------- state ---------- */
  var INDEX = null;
  var DAYS = [];
  var TOTAL_DAYS = 180;
  var VOCAB_LIST = null;
  var VOCAB_BY_WORD = {};
  var VOCAB_BY_VID = {};
  var VOCAB_HAY_BY_DAY = null;
  var GRAMMAR_LIST = null;
  var spotlightRequestToken = 0;
  var activeHookVid = '';
  var newStartMode = 'beginner';
  var lastRenderedFlowKey = '';
  var recallState = {
    pool: [],
    index: 0,
    revealed: false,
    mode: 'recall',
    currentWord: null
  };
  var warmupContext = {
    active: false,
    nextDay: 0,
    handoffTimer: null,
    cancelled: false
  };

  var activeTab = 'today';
  var activeReviewSubtab = 'srs';
  var reviewMode = loadReviewMode();

  var customMediaMap = {};
  var mediaPrefs = loadLegacyMediaPrefs();
  var activeMediaVocab = null;
  var mediaDialogOpener = null;

  var authDialogOpener = null;
  var authDialogView = 'forms';
  var authFormMode = 'login';
  var authBusy = false;
  var activeRecoveryCode = '';
  var activeRecoveryEmail = '';
  var pendingConflictAfterRecovery = null;
  var pendingRegisterParams = null;
  var activeConflictSource = 'login';
  var backupImportMode = 'merge';

  var roadmapState = { status: 'all', q: '', openStages: {} };
  var vocabState = { q: '', filter: 'all', page: 1 };
  var mistakeState = { q: '', filter: 'unresolved' };
  var mistakeInlineState = new Map();
  var grammarDictState = { q: '', stage: 'all' };
  var annotationFilter = 'all';
  var suppressNextVocabBankRebuild = false;
  var toastTimer = null;

  var srsSession = {
    queue: [],
    index: 0,
    initialTotal: 0,
    completed: 0,
    parked: 0,
    revealed: false,
    recallFeedback: null,
    typingFeedback: null,
    typingValue: '',
    pendingDecision: null,
    streakBumped: false,
    swipeRunEnd: 0,
    meta: null,
    isSampleDeck: false
  };
  var srsSwipeCtrl = null;
  var suppressSrsRerender = false;

  var drillSession = {
    items: [],
    buildState: [],
    results: {},
    checked: {},
    submitted: false,
    startedAt: 0,
    loggedCompletion: false,
    focusMode: true,
    focusIndex: 0,
    combo: 0,
    maxCombo: 0,
    preset: ''
  };
  var activeProfileTab = 'prefs';

  var waitingSwWorker = null;
  var swReloading = false;

  /* ---------- tiny helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0111/g, 'd');
  }
  function stripHtml(s) { return String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\*\*/g, ''); }
  function setText(id, v) { var el = $(id); if (el) el.textContent = v; }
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
  function lessonHref(dayNum, hash, extraParams) {
    if (DATA && typeof DATA.getCleanLessonUrl === 'function') {
      return DATA.getCleanLessonUrl(dayNum, hash, extraParams);
    }
    var q = 'day=' + dayNum;
    if (extraParams) {
      Object.keys(extraParams).forEach(function (k) {
        if (extraParams[k] != null && extraParams[k] !== '') {
          q += '&' + encodeURIComponent(k) + '=' + encodeURIComponent(String(extraParams[k]));
        }
      });
    }
    return 'lesson.html?' + q + (hash ? '#' + String(hash).replace(/^#/, '') : '');
  }
  function speakText(text) {
    if (!text) return;
    if (AUDIO && typeof AUDIO.speak === 'function') {
      AUDIO.speak(text);
    }
  }
  function mdInline(s) {
    var html = esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    return DB && DB.sanitizeCurriculumHtml ? DB.sanitizeCurriculumHtml(html) : html;
  }
  function showToast(msg, kind) {
    var region = $('toast-region');
    if (!region || !msg) return;
    if (toastTimer) clearTimeout(toastTimer);
    region.innerHTML = '<div class="inline-toast' + (kind === 'error' ? ' is-error' : '') + '">' + esc(msg) + '</div>';
    toastTimer = setTimeout(function () {
      toastTimer = null;
      if (region) region.innerHTML = '';
    }, 2800);
  }
  function setSyncSessionBusy(busy) {
    var syncApi = getSync();
    if (syncApi && typeof syncApi.setSessionBusy === 'function') {
      try { syncApi.setSessionBusy(!!busy); } catch (e) {}
    }
  }

  /* ---------- Review Mode & Media Prefs Persistence ---------- */
  function loadReviewMode() {
    try {
      var stored = localStorage.getItem(REVIEW_MODE_KEY);
      if (stored === 'word' || stored === 'visual' || stored === 'typing') return stored;
    } catch (e) {}
    return 'visual';
  }

  function saveReviewMode(mode) {
    reviewMode = (mode === 'word' || mode === 'typing') ? mode : 'visual';
    try { localStorage.setItem(REVIEW_MODE_KEY, reviewMode); } catch (e) {}
    syncReviewModeUI();
  }

  function syncReviewModeUI() {
    var seg = $('srs-review-mode-seg');
    if (seg) {
      each(seg.querySelectorAll('[data-review-mode]'), function (b) {
        var on = b.getAttribute('data-review-mode') === reviewMode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  function loadLegacyMediaPrefs() {
    try {
      var raw = localStorage.getItem(MEDIA_PREFS_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return {};
  }

  function syncMediaPrefsFromDb() {
    if (DB && typeof DB.getSetting === 'function') {
      var fromDb = DB.getSetting('mediaPrefs');
      if (fromDb && typeof fromDb === 'object' && !Array.isArray(fromDb)) {
        var legacy = loadLegacyMediaPrefs();
        var legacyKeys = Object.keys(legacy);
        var merged = Object.assign({}, fromDb);
        var changed = false;
        for (var i = 0; i < legacyKeys.length; i++) {
          var k = legacyKeys[i];
          var val = legacy[k];
          if ((val === 'diagram' || val === 'photo' || val === 'custom') && !merged[k]) {
            merged[k] = val;
            changed = true;
          }
        }
        if (changed && typeof DB.setSetting === 'function') {
          DB.setSetting('mediaPrefs', merged);
        }
        if (legacyKeys.length) {
          try { localStorage.removeItem(MEDIA_PREFS_KEY); } catch (e) {}
        }
        mediaPrefs = merged;
        return;
      }
    }
    mediaPrefs = loadLegacyMediaPrefs();
  }

  function setMediaPrefForVid(vid, mode) {
    if (!vid) return;
    if (mode) mediaPrefs[vid] = mode;
    else delete mediaPrefs[vid];

    if (DB && typeof DB.setMediaPref === 'function') {
      DB.setMediaPref(vid, mode || null);
      return;
    }
    if (DB && typeof DB.setSetting === 'function') {
      DB.setSetting('mediaPrefs', Object.assign({}, mediaPrefs));
      return;
    }
    try { localStorage.setItem(MEDIA_PREFS_KEY, JSON.stringify(mediaPrefs)); } catch (e) {}
  }

  function getEffectiveMediaPref(vid) {
    if (!vid) return null;
    if (DB && typeof DB.getMediaPref === 'function') {
      return DB.getMediaPref(vid);
    }
    return mediaPrefs[vid] || null;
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

    // 1. User manually chose Brilliant SVG diagram
    if (vid && getEffectiveMediaPref(vid) === 'diagram') {
      return renderVocabDiagramHtml(v, o);
    }

    // 2. Learner custom uploaded / pasted offline memory anchor photo
    var customRec = vid && customMediaMap[vid];
    if (customRec && typeof customRec.dataUrl === 'string' && SAFE_DATA_IMAGE_RE.test(customRec.dataUrl)) {
      return renderCustomPhotoHtml(v, customRec.dataUrl, o);
    }

    // 3. Manifest kind === "diagram"
    if (v.kind === 'diagram' || (v.diagram && !v.img)) {
      return renderVocabDiagramHtml(v, o);
    }

    // 4. Default real documentary photograph
    if (v.img && VISUAL && typeof VISUAL.renderCardMedia === 'function') {
      return VISUAL.renderCardMedia(v, o);
    }

    // 5. Concept / fallback -> prefer Brilliant SVG diagram, then concept card
    return renderVocabDiagramHtml(v, o);
  }

  /* ---------- Client-Side Canvas Compression (480x320 <= 80KB WebP/JPEG) ---------- */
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

          // Center-crop to clean 3:2 ratio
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

          var isDarkTheme = document.documentElement.getAttribute('data-theme') === 'dark';
          ctx.fillStyle = isDarkTheme ? '#131D31' : '#F1F4F7';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, sx, sy, cw, ch, 0, 0, targetW, targetH);

          var qualities = [0.82, 0.72, 0.62, 0.50, 0.40, 0.32];
          var dataUrl = '';
          var i;

          // Prefer WebP if supported by canvas
          var probeWebp = canvas.toDataURL('image/webp', 0.8);
          var mime = probeWebp.indexOf('data:image/webp') === 0 ? 'image/webp' : 'image/jpeg';

          for (i = 0; i < qualities.length; i++) {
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
    mediaDialogOpener = opener || document.activeElement;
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
    if (typeof dlg.close === 'function' && dlg.open) {
      try { dlg.close(); } catch (e) {}
    }
    dlg.removeAttribute('open');
    dlg.removeAttribute('data-open');
    activeMediaVocab = null;
    if (!document.querySelector('.modal:not([hidden])') && !isAuthDialogOpen()) {
      document.body.classList.remove('modal-open');
    }
    if (mediaDialogOpener && typeof mediaDialogOpener.focus === 'function') {
      try { mediaDialogOpener.focus(); } catch (e) {}
    }
    mediaDialogOpener = null;
  }

  function refreshMediaViews() {
    if (activeTab === 'today') renderToday();
    else if (activeTab === 'review') {
      if (activeReviewSubtab === 'vocab' && VOCAB_LIST) renderVocabBank();
      else if (activeReviewSubtab === 'srs') {
        if (srsSwipeCtrl && typeof srsSwipeCtrl.refreshCurrentCard === 'function') {
          srsSwipeCtrl.refreshCurrentCard();
        } else {
          renderSrsCard();
        }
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
      var savePromise = (api && typeof api.saveCustomVocabImage === 'function')
        ? Promise.resolve(api.saveCustomVocabImage(vid, res.dataUrl))
        : Promise.resolve();

      return savePromise.then(function () {
        setMediaPrefForVid(vid, null);
        customMediaMap[vid] = { vid: vid, dataUrl: res.dataUrl, updatedAt: new Date().toISOString() };
        renderMediaDialogPreview();
        refreshMediaViews();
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

    dlg.addEventListener('cancel', function () {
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
        setMediaPrefForVid(vid, 'diagram');
        renderMediaDialogPreview();
        refreshMediaViews();
        setStatus('media-dialog-status', 'Đã chuyển sang sơ đồ khái niệm cho từ này.', 'ok');
      });
    }

    var resetBtn = $('media-reset-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        if (!activeMediaVocab) return;
        var vid = vidOf(activeMediaVocab);
        if (!vid) return;
        var api = getCustomMediaDb();
        var delP = (api && typeof api.deleteCustomVocabImage === 'function')
          ? Promise.resolve(api.deleteCustomVocabImage(vid))
          : Promise.resolve();
        delP.then(function () {
          setMediaPrefForVid(vid, null);
          delete customMediaMap[vid];
          renderMediaDialogPreview();
          refreshMediaViews();
          setStatus('media-dialog-status', 'Đã khôi phục ảnh mặc định.', 'ok');
        }).catch(function (err) {
          setStatus('media-dialog-status', (err && err.message) || 'Không thể khôi phục ảnh mặc định lúc này.', 'error');
        });
      });
    }

    var pasteZone = $('media-paste-zone');
    if (pasteZone) {
      var dragDepth = 0;
      pasteZone.addEventListener('dragenter', function (ev) {
        ev.preventDefault();
        dragDepth++;
        pasteZone.classList.add('is-dragover');
      });
      pasteZone.addEventListener('dragover', function (ev) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        pasteZone.classList.add('is-dragover');
      });
      pasteZone.addEventListener('dragleave', function () {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) pasteZone.classList.remove('is-dragover');
      });
      pasteZone.addEventListener('dragend', function () {
        dragDepth = 0;
        pasteZone.classList.remove('is-dragover');
      });
      pasteZone.addEventListener('drop', function (ev) {
        ev.preventDefault();
        dragDepth = 0;
        pasteZone.classList.remove('is-dragover');
        if (!activeMediaVocab) return;
        var files = ev.dataTransfer && ev.dataTransfer.files;
        if (!files || !files.length) return;
        var picked = null;
        for (var i = 0; i < files.length; i++) {
          if (files[i] && files[i].type && files[i].type.indexOf('image/') === 0) {
            picked = files[i];
            break;
          }
        }
        if (picked) {
          handleCustomImageFile(picked);
        } else {
          setStatus('media-dialog-status', 'Tệp vừa kéo thả không phải định dạng hình ảnh hợp lệ.', 'error');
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

  /* ---------- Scrolled Header Separation ---------- */
  function initScrolledHeader() {
    var topbar = $('topbar');
    if (!topbar) return;
    function syncScroll() {
      topbar.classList.toggle('is-scrolled', (window.scrollY || 0) > 4);
    }
    syncScroll();
    window.addEventListener('scroll', syncScroll, { passive: true });
  }

  /* ---------- Theme & Font Size ---------- */
  function applyTheme(t) {
    var theme = t === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    var btn = $('theme-toggle');
    if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
  }

  function applyFontSize(fs) {
    var size = (fs === 'sm' || fs === 'lg') ? fs : 'md';
    document.documentElement.setAttribute('data-font-size', size);
    var grp = $('pref-font-size');
    if (grp) {
      each(grp.querySelectorAll('[data-font-size]'), function (b) {
        var on = b.getAttribute('data-font-size') === size;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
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

  /* ---------- Modals / Drawers with Focus Trap ---------- */
  var lastModalOpener = null;
  function getModalFocusableElements(container) {
    if (!container) return [];
    var raw = container.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])');
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var el = raw[i];
      if (el.hidden || el.closest('[hidden]')) continue;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
      out.push(el);
    }
    return out;
  }
  function openModal(el, opener) {
    if (!el) return;
    lastModalOpener = opener || document.activeElement;
    el.hidden = false;
    document.body.classList.add('modal-open');
    var focusables = getModalFocusableElements(el);
    var first = el.querySelector('input:not([hidden]), select, button:not([data-close-modal])') || focusables[0];
    if (first && first.focus) setTimeout(function () { first.focus(); }, 0);
  }
  function closeModal(el) {
    if (!el || el.hidden) return;
    el.hidden = true;
    if (!document.querySelector('.modal:not([hidden])') && !isMediaDialogOpen() && !isAuthDialogOpen()) {
      document.body.classList.remove('modal-open');
    }
    if (lastModalOpener && lastModalOpener.focus) {
      try { lastModalOpener.focus(); } catch (e) {}
    }
    lastModalOpener = null;
  }
  document.addEventListener('keydown', function (ev) {
    var openModals = document.querySelectorAll('.modal:not([hidden])');
    if (!openModals.length) return;
    if (ev.key === 'Escape') {
      each(openModals, closeModal);
      return;
    }
    if (ev.key === 'Tab') {
      var topModal = openModals[openModals.length - 1];
      var focusables = getModalFocusableElements(topModal);
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (ev.shiftKey) {
        if (document.activeElement === first || !topModal.contains(document.activeElement)) {
          ev.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last || !topModal.contains(document.activeElement)) {
          ev.preventDefault();
          first.focus();
        }
      }
    }
  });

  /* ---------- Cloud Account & 2-Way Sync UI (<dialog id="auth-dialog">) ---------- */
  function isAuthDialogOpen() {
    var dlg = $('auth-dialog');
    return !!(dlg && (dlg.open || dlg.getAttribute('data-open') === '1'));
  }

  function getCloudStatusSafe() {
    var syncApi = getSync();
    if (!syncApi || typeof syncApi.getStatus !== 'function') return null;
    try { return syncApi.getStatus(); } catch (e) { return null; }
  }

  function formatSyncTimestamp(iso) {
    if (!iso) return '';
    var ts = Date.parse(iso);
    if (Number.isNaN(ts)) return '';
    var dt = new Date(ts);
    var hhmm = pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
    var todayKey = DB && typeof DB.dateKey === 'function' ? DB.dateKey() : '';
    var dtKey = DB && typeof DB.dateKey === 'function' ? DB.dateKey(dt) : '';
    if (todayKey && dtKey === todayKey) return hhmm;
    return pad2(dt.getDate()) + '/' + pad2(dt.getMonth() + 1) + ' ' + hhmm;
  }

  function formatPlainSyncStatus(st) {
    if (!st || !st.hasLocalOwner) {
      return 'Chưa đăng nhập. Dữ liệu đang lưu cục bộ trên thiết bị này.';
    }
    if (st.needsReauth) {
      return 'Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục đồng bộ.';
    }
    if (st.state === 'syncing') {
      return 'Đang đồng bộ dữ liệu...';
    }
    if (!st.online || st.state === 'offline') {
      return st.dirty
        ? ('Đang chờ đồng bộ Offline (' + st.pendingChanges + ' thay đổi)')
        : 'Đang chờ đồng bộ Offline';
    }
    if (st.state === 'error' || st.state === 'conflict') {
      return st.lastError || 'Đồng bộ tạm gián đoạn. Tiến độ vẫn được lưu an toàn cục bộ.';
    }
    if (st.dirty) {
      return 'Có thay đổi mới đang chờ đồng bộ tự động';
    }
    if (st.lastSyncedAt) {
      return 'Đã đồng bộ lúc ' + formatSyncTimestamp(st.lastSyncedAt);
    }
    return 'Đã kết nối tài khoản đồng bộ';
  }

  function renderTopbarAccountBtn() {
    var btn = $('topbar-account-btn');
    if (!btn) return;
    var lblEl = $('topbar-account-label');
    function setBtnLabel(txt) {
      if (lblEl) lblEl.textContent = txt;
      else btn.textContent = txt;
    }
    var st = getCloudStatusSafe();
    if (st && st.authenticated) {
      var label = (st.displayName || (DB.getProfile().name || '') || (st.email ? st.email.split('@')[0] : '') || 'Đã đồng bộ').trim();
      if (label.length > 16) label = label.slice(0, 15) + '…';
      setBtnLabel(label);
      btn.setAttribute('title', 'Đã đồng bộ · Tài khoản: ' + (st.email || label));
      btn.setAttribute('aria-label', 'Đã đồng bộ tài khoản ' + (st.email || label));
    } else if (st && st.needsReauth) {
      setBtnLabel('Đăng nhập lại');
      btn.setAttribute('title', 'Phiên đăng nhập đã hết hạn');
      btn.setAttribute('aria-label', 'Đăng nhập lại tài khoản đồng bộ');
    } else {
      setBtnLabel('Đăng nhập');
      btn.setAttribute('title', 'Đăng nhập để đồng bộ tiến độ giữa các thiết bị');
      btn.setAttribute('aria-label', 'Đăng nhập hoặc tạo tài khoản đồng bộ');
    }
  }

  function renderProfileCloudSection() {
    var guestPanel = $('cloud-guest-panel');
    var signedPanel = $('cloud-signed-in-panel');
    if (!guestPanel || !signedPanel) return;

    var st = getCloudStatusSafe();
    var hasAccount = !!(st && st.hasLocalOwner);
    guestPanel.hidden = hasAccount;
    signedPanel.hidden = !hasAccount;

    if (!hasAccount) {
      var guestMeta = $('cloud-guest-meta');
      if (guestMeta) guestMeta.textContent = formatPlainSyncStatus(st);
      var openBtn = $('cloud-open-auth-btn');
      if (openBtn) openBtn.disabled = !!(st && st.supported === false);
      return;
    }

    setText('cloud-account-email', st.email || 'Tài khoản đang lưu trên máy này');
    setText('cloud-sync-status-text', formatPlainSyncStatus(st));

    var syncBtn = $('cloud-sync-now-btn');
    var reauthBtn = $('cloud-reauth-btn');
    var chPwBtn = $('cloud-change-pw-btn');
    var delBtn = $('cloud-delete-account-btn');
    if (syncBtn) {
      syncBtn.hidden = !!st.needsReauth;
      syncBtn.disabled = st.state === 'syncing';
    }
    if (reauthBtn) reauthBtn.hidden = !st.needsReauth;
    if (chPwBtn) chPwBtn.hidden = !!st.needsReauth;
    if (delBtn) delBtn.hidden = !!st.needsReauth;
  }

  function renderAuthAccountView() {
    var st = getCloudStatusSafe();
    if (!st) return;
    setText('auth-account-email', st.email || st.displayName || 'Tài khoản đồng bộ');
    setText('auth-account-sync-meta', formatPlainSyncStatus(st));
    var qSyncBtn = $('auth-quick-sync-btn');
    if (qSyncBtn) qSyncBtn.disabled = st.state === 'syncing';
  }

  function setAuthFormsDisabled(disabled, busyLabel) {
    authBusy = !!disabled;
    var submitIds = ['auth-login-submit', 'auth-reg-submit', 'auth-rec-submit', 'auth-pw-submit', 'auth-del-submit'];
    var defaultLabels = {
      'auth-login-submit': 'Đăng nhập',
      'auth-reg-submit': 'Tạo tài khoản',
      'auth-rec-submit': 'Đặt lại mật khẩu',
      'auth-pw-submit': 'Cập nhật mật khẩu',
      'auth-del-submit': 'Xóa vĩnh viễn tài khoản'
    };
    submitIds.forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.disabled = authBusy;
      b.textContent = authBusy ? (busyLabel || 'Đang xác thực...') : defaultLabels[id];
    });
    ['auth-conflict-merge-btn', 'auth-conflict-cloud-only-btn', 'auth-conflict-wipe-adopt-btn', 'auth-logout-confirm-btn', 'auth-logout-force-btn'].forEach(function (id) {
      var b = $(id);
      if (b) b.disabled = authBusy;
    });
  }

  function clearAuthPasswords() {
    ['auth-login-password', 'auth-reg-password', 'auth-reg-confirm', 'auth-rec-code', 'auth-rec-password', 'auth-pw-current', 'auth-pw-new', 'auth-pw-confirm', 'auth-del-password'].forEach(function (id) {
      var el = $(id);
      if (el) el.value = '';
    });
  }

  function switchAuthFormMode(mode) {
    authFormMode = (mode === 'register' || mode === 'recover') ? mode : 'login';
    var tabs = $('auth-mode-tabs');
    if (tabs) {
      each(tabs.querySelectorAll('[data-auth-mode]'), function (b) {
        var on = b.getAttribute('data-auth-mode') === authFormMode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    var loginF = $('auth-login-form');
    var regF = $('auth-register-form');
    var recF = $('auth-recover-form');
    if (loginF) loginF.hidden = authFormMode !== 'login';
    if (regF) regF.hidden = authFormMode !== 'register';
    if (recF) recF.hidden = authFormMode !== 'recover';
    setStatus('auth-dialog-status', '', '');
  }

  function switchAuthView(view) {
    authDialogView = view;
    var viewMap = {
      forms: 'auth-forms-view',
      recovery: 'auth-recovery-view',
      conflict: 'auth-conflict-view',
      account: 'auth-account-view',
      password: 'auth-password-form',
      logout: 'auth-logout-view',
      delete: 'auth-delete-form'
    };
    Object.keys(viewMap).forEach(function (k) {
      var el = $(viewMap[k]);
      if (el) el.hidden = (k !== view);
    });
    var titleMap = {
      forms: 'Tài khoản đồng bộ',
      recovery: 'Lưu mã khôi phục',
      conflict: 'Xác nhận dữ liệu trên máy',
      account: 'Tài khoản đồng bộ',
      password: 'Đổi mật khẩu',
      logout: 'Đăng xuất tài khoản',
      delete: 'Xóa tài khoản đám mây'
    };
    setText('auth-dialog-title', titleMap[view] || 'Tài khoản đồng bộ');
    setStatus('auth-dialog-status', '', '');
  }

  function showRecoveryCodeView(code, email, conflictFollowup) {
    activeRecoveryCode = String(code || '').trim();
    activeRecoveryEmail = String(email || '').trim();
    pendingConflictAfterRecovery = conflictFollowup || null;
    setText('auth-recovery-code-text', activeRecoveryCode);
    var chk = $('auth-recovery-saved-check');
    var doneBtn = $('auth-recovery-done-btn');
    if (chk) chk.checked = false;
    if (doneBtn) doneBtn.disabled = true;
    switchAuthView('recovery');
  }

  function showAuthConflictView(decisionRes, source) {
    activeConflictSource = source || 'login';
    var isForeign = decisionRes && decisionRes.decisionType === 'foreign_owner';
    var guestBox = $('auth-conflict-guest-actions');
    var foreignBox = $('auth-conflict-foreign-actions');
    if (guestBox) guestBox.hidden = isForeign;
    if (foreignBox) foreignBox.hidden = !isForeign;

    if (isForeign) {
      setText('auth-conflict-heading', 'Thiết bị đang chứa dữ liệu của tài khoản khác');
      var prevEmail = (decisionRes && (decisionRes.localOwnerEmail || decisionRes.localOwnerId)) || 'tài khoản trước';
      var warn = (decisionRes && decisionRes.hasUnsyncedLocal)
        ? ('Tài khoản trước (' + prevEmail + ') vẫn còn thay đổi chưa kịp đồng bộ lên đám mây. Tuyệt đối không thể gộp hai tài khoản khác nhau. Hãy xuất bản sao lưu (.json) trước rồi mới xóa dữ liệu máy này để tải tài khoản mới.')
        : ('Thiết bị này đang lưu dữ liệu của tài khoản trước (' + prevEmail + '). Tuyệt đối không thể gộp hai tài khoản khác nhau. Bạn có thể xuất bản sao lưu trước rồi xóa dữ liệu máy này để tải tài khoản mới.');
      setText('auth-conflict-desc', warn);
    } else {
      setText('auth-conflict-heading', 'Gộp tiến độ học tập trên thiết bị này?');
      setText('auth-conflict-desc', 'Thiết bị này đang có tiến độ học cục bộ và tài khoản của bạn trên đám mây cũng đã có dữ liệu. Bạn muốn gộp cả hai hay chỉ tải dữ liệu từ tài khoản?');
    }
    switchAuthView('conflict');
  }

  function openAuthDialog(initialView, initialMode, opener) {
    var dlg = $('auth-dialog');
    if (!dlg) return;
    authDialogOpener = opener || document.activeElement;
    clearAuthPasswords();
    setAuthFormsDisabled(false);

    var st = getCloudStatusSafe();
    var targetView = initialView || ((st && st.authenticated) ? 'account' : 'forms');

    if (targetView === 'forms') {
      switchAuthView('forms');
      switchAuthFormMode(initialMode || 'login');
      if (st && st.email) {
        var le = $('auth-login-email');
        if (le && !le.value) le.value = st.email;
      }
      if (st && st.needsReauth) {
        setStatus('auth-dialog-status', 'Phiên đăng nhập trước đã hết hạn. Vui lòng đăng nhập lại để đồng bộ.', '');
      }
      var regName = $('auth-reg-name');
      if (regName && !regName.value) regName.value = (DB.getProfile().name || '').trim();
    } else if (targetView === 'account') {
      switchAuthView('account');
      renderAuthAccountView();
    } else if (targetView === 'password') {
      switchAuthView('password');
      var pwEmail = $('auth-pw-email');
      if (pwEmail) pwEmail.value = (st && st.email) || '';
    } else if (targetView === 'logout') {
      switchAuthView('logout');
      var clearRad = $('auth-logout-clear-radio');
      if (clearRad) clearRad.checked = true;
      var unsyncedBox = $('auth-logout-unsynced-actions');
      if (unsyncedBox) unsyncedBox.hidden = true;
    } else if (targetView === 'delete') {
      switchAuthView('delete');
      var delEmail = $('auth-del-email');
      if (delEmail) delEmail.value = (st && st.email) || '';
      var delLocal = $('auth-del-clear-local');
      if (delLocal) delLocal.checked = true;
    }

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

  function closeAuthDialog(forceClose) {
    var dlg = $('auth-dialog');
    if (!dlg) return;
    if (!forceClose && authDialogView === 'recovery') {
      var chk = $('auth-recovery-saved-check');
      if (!chk || !chk.checked) {
        setStatus('auth-dialog-status', 'Vui lòng lưu mã khôi phục và đánh dấu "Tôi đã lưu mã khôi phục" trước khi đóng.', 'error');
        return;
      }
    }
    if (typeof dlg.close === 'function' && dlg.open) {
      try { dlg.close(); } catch (e) {}
    }
    dlg.removeAttribute('open');
    dlg.removeAttribute('data-open');
    activeRecoveryCode = '';
    activeRecoveryEmail = '';
    setText('auth-recovery-code-text', '');
    pendingConflictAfterRecovery = null;
    pendingRegisterParams = null;
    clearAuthPasswords();
    setAuthFormsDisabled(false);

    if (!document.querySelector('.modal:not([hidden])') && !isMediaDialogOpen()) {
      document.body.classList.remove('modal-open');
    }
    if (authDialogOpener && typeof authDialogOpener.focus === 'function') {
      try { authDialogOpener.focus(); } catch (e) {}
    }
    authDialogOpener = null;
  }

  function downloadRecoveryCodeTxt(code, email) {
    if (!code || typeof Blob === 'undefined' || typeof URL === 'undefined') return;
    var lines = [
      'English Learning App - Ma khoi phuc tai khoan',
      'Tai khoan (Email): ' + (email || ''),
      'Ma khoi phuc 128-bit: ' + code,
      'Ngay tao: ' + new Date().toISOString(),
      '',
      'Luu giu tep nay o noi an toan. He thong khong gui email khoi phuc.'
    ];
    var blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    var objUrl = URL.createObjectURL(blob);
    try {
      var a = document.createElement('a');
      a.href = objUrl;
      a.download = 'english-learning-app-recovery-code.txt';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(function () {
        try { URL.revokeObjectURL(objUrl); } catch (e) {}
      }, 250);
    }
  }

  function reloadLocalCachesAndRefresh() {
    syncMediaPrefsFromDb();
    return loadCustomMediaMap().then(function () {
      applyTheme(DB.getTheme());
      applyFontSize(DB.getSetting('fontSize'));
      refreshAll();
    });
  }

  function initAuthDialogEvents() {
    var topBtn = $('topbar-account-btn');
    if (topBtn) {
      topBtn.addEventListener('click', function () {
        var st = getCloudStatusSafe();
        openAuthDialog((st && st.authenticated) ? 'account' : 'forms', 'login', topBtn);
      });
    }

    var dlg = $('auth-dialog');
    if (!dlg) return;

    var closeBtn = $('auth-dialog-close');
    if (closeBtn) closeBtn.addEventListener('click', function () { closeAuthDialog(false); });

    dlg.addEventListener('cancel', function (ev) {
      if (authDialogView === 'recovery') {
        var chk = $('auth-recovery-saved-check');
        if (!chk || !chk.checked) {
          ev.preventDefault();
          setStatus('auth-dialog-status', 'Vui lòng lưu mã khôi phục và đánh dấu xác nhận trước khi đóng.', 'error');
          return;
        }
      }
      closeAuthDialog(true);
    });

    dlg.addEventListener('click', function (ev) {
      if (ev.target === dlg) closeAuthDialog(false);
    });

    var modeTabs = $('auth-mode-tabs');
    if (modeTabs) {
      modeTabs.addEventListener('click', function (ev) {
        if (authBusy) return;
        var b = closest(ev.target, '[data-auth-mode]');
        if (b) switchAuthFormMode(b.getAttribute('data-auth-mode'));
      });
    }

    // Login Form
    var loginForm = $('auth-login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (authBusy) return;
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.login !== 'function') {
          setStatus('auth-dialog-status', 'Tính năng đồng bộ đám mây chưa sẵn sàng trên trình duyệt này.', 'error');
          return;
        }
        var email = ($('auth-login-email') && $('auth-login-email').value || '').trim();
        var password = ($('auth-login-password') && $('auth-login-password').value) || '';
        setAuthFormsDisabled(true, 'Đang xác thực...');
        setStatus('auth-dialog-status', 'Đang xác thực an toàn trên trình duyệt...', '');

        setTimeout(function () {
          syncApi.login({ email: email, password: password }).then(function (res) {
            setAuthFormsDisabled(false);
            if (res && res.needsDecision) {
              showAuthConflictView(res, 'login');
              return;
            }
            if (res && res.ok) {
              reloadLocalCachesAndRefresh().then(function () {
                closeAuthDialog(true);
                showToast('Đã đăng nhập và đồng bộ dữ liệu.');
              });
              return;
            }
            setStatus('auth-dialog-status', (res && res.error) || 'Đăng nhập thất bại.', 'error');
          }).catch(function (err) {
            setAuthFormsDisabled(false);
            setStatus('auth-dialog-status', (err && err.message) || 'Không thể đăng nhập lúc này.', 'error');
          });
        }, 20);
      });
    }

    // Register Form
    var regForm = $('auth-register-form');
    if (regForm) {
      regForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (authBusy) return;
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.register !== 'function') {
          setStatus('auth-dialog-status', 'Tính năng đồng bộ đám mây chưa sẵn sàng.', 'error');
          return;
        }
        var email = ($('auth-reg-email') && $('auth-reg-email').value || '').trim();
        var displayName = ($('auth-reg-name') && $('auth-reg-name').value || '').trim();
        var password = ($('auth-reg-password') && $('auth-reg-password').value) || '';
        var confirmPw = ($('auth-reg-confirm') && $('auth-reg-confirm').value) || '';
        if (password !== confirmPw) {
          setStatus('auth-dialog-status', 'Mật khẩu nhập lại chưa khớp.', 'error');
          return;
        }
        setAuthFormsDisabled(true, 'Đang xác thực...');
        setStatus('auth-dialog-status', 'Đang xác thực và tạo tài khoản...', '');

        setTimeout(function () {
          syncApi.register({ email: email, displayName: displayName, password: password }).then(function (res) {
            setAuthFormsDisabled(false);
            if (res && res.needsDecision && res.decisionType === 'foreign_owner') {
              pendingRegisterParams = { email: email, displayName: displayName, password: password };
              showAuthConflictView(res, 'register');
              return;
            }
            if (res && res.ok) {
              reloadLocalCachesAndRefresh();
              showRecoveryCodeView(res.recoveryCode || '', email, null);
              return;
            }
            setStatus('auth-dialog-status', (res && res.error) || 'Không thể tạo tài khoản.', 'error');
          }).catch(function (err) {
            setAuthFormsDisabled(false);
            setStatus('auth-dialog-status', (err && err.message) || 'Không thể tạo tài khoản lúc này.', 'error');
          });
        }, 20);
      });
    }

    // Recover Form
    var recForm = $('auth-recover-form');
    if (recForm) {
      recForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (authBusy) return;
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.recover !== 'function') {
          setStatus('auth-dialog-status', 'Tính năng khôi phục chưa sẵn sàng.', 'error');
          return;
        }
        var email = ($('auth-rec-email') && $('auth-rec-email').value || '').trim();
        var recoveryCode = ($('auth-rec-code') && $('auth-rec-code').value || '').trim();
        var newPassword = ($('auth-rec-password') && $('auth-rec-password').value) || '';
        setAuthFormsDisabled(true, 'Đang xác thực...');
        setStatus('auth-dialog-status', 'Đang xác thực và đặt lại mật khẩu...', '');

        setTimeout(function () {
          syncApi.recover({ email: email, recoveryCode: recoveryCode, newPassword: newPassword }).then(function (res) {
            setAuthFormsDisabled(false);
            if (res && res.recoveryCode) {
              if (res.needsDecision) {
                showRecoveryCodeView(res.recoveryCode, email, res);
              } else {
                reloadLocalCachesAndRefresh();
                showRecoveryCodeView(res.recoveryCode, email, null);
              }
              return;
            }
            if (res && res.needsDecision) {
              showAuthConflictView(res, 'recover');
              return;
            }
            if (res && res.ok) {
              reloadLocalCachesAndRefresh().then(function () {
                closeAuthDialog(true);
                showToast('Đã đặt lại mật khẩu và đồng bộ tài khoản.');
              });
              return;
            }
            setStatus('auth-dialog-status', (res && res.error) || 'Không thể khôi phục tài khoản.', 'error');
          }).catch(function (err) {
            setAuthFormsDisabled(false);
            setStatus('auth-dialog-status', (err && err.message) || 'Khôi phục thất bại.', 'error');
          });
        }, 20);
      });
    }

    // One-time Recovery Code controls
    var recCopyBtn = $('auth-recovery-copy-btn');
    if (recCopyBtn) {
      recCopyBtn.addEventListener('click', function () {
        if (!activeRecoveryCode) return;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(activeRecoveryCode).then(function () {
            setStatus('auth-dialog-status', 'Đã sao chép mã khôi phục vào bộ nhớ tạm.', 'ok');
          }).catch(function () {
            setStatus('auth-dialog-status', 'Không thể tự động sao chép. Hãy chọn và chép thủ công hoặc tải tệp .txt.', 'error');
          });
        } else {
          setStatus('auth-dialog-status', 'Hãy chọn mã phía trên để sao chép hoặc bấm Tải tệp .txt.', '');
        }
      });
    }

    var recDownBtn = $('auth-recovery-download-btn');
    if (recDownBtn) {
      recDownBtn.addEventListener('click', function () {
        if (!activeRecoveryCode) return;
        downloadRecoveryCodeTxt(activeRecoveryCode, activeRecoveryEmail);
        setStatus('auth-dialog-status', 'Đã tải tệp mã khôi phục (.txt).', 'ok');
      });
    }

    var recCheck = $('auth-recovery-saved-check');
    var recDoneBtn = $('auth-recovery-done-btn');
    if (recCheck && recDoneBtn) {
      recCheck.addEventListener('change', function () {
        recDoneBtn.disabled = !recCheck.checked;
        if (recCheck.checked) setStatus('auth-dialog-status', '', '');
      });
      recDoneBtn.addEventListener('click', function () {
        if (!recCheck.checked) return;
        var followup = pendingConflictAfterRecovery;
        activeRecoveryCode = '';
        activeRecoveryEmail = '';
        setText('auth-recovery-code-text', '');
        pendingConflictAfterRecovery = null;
        if (followup && followup.needsDecision) {
          showAuthConflictView(followup, 'recover');
          return;
        }
        closeAuthDialog(true);
        showToast('Tài khoản đồng bộ đã sẵn sàng.');
      });
    }

    // Ownership Conflict buttons
    function resolveConflictChoice(strategy) {
      if (authBusy) return;
      var syncApi = getSync();
      if (!syncApi) return;

      if (activeConflictSource === 'register') {
        if (strategy === 'cancel') {
          pendingRegisterParams = null;
          switchAuthView('forms');
          switchAuthFormMode('register');
          return;
        }
        if (strategy === 'wipe_and_adopt' && pendingRegisterParams && typeof syncApi.register === 'function') {
          setAuthFormsDisabled(true, 'Đang xác thực...');
          setStatus('auth-dialog-status', 'Đang xóa dữ liệu máy này và tạo tài khoản mới...', '');
          var params = Object.assign({}, pendingRegisterParams, { localStrategy: 'wipe_and_adopt' });
          setTimeout(function () {
            syncApi.register(params).then(function (res) {
              setAuthFormsDisabled(false);
              if (res && res.ok) {
                pendingRegisterParams = null;
                reloadLocalCachesAndRefresh();
                showRecoveryCodeView(res.recoveryCode || '', params.email, null);
                return;
              }
              setStatus('auth-dialog-status', (res && res.error) || 'Không thể tạo tài khoản mới.', 'error');
            }).catch(function (err) {
              setAuthFormsDisabled(false);
              setStatus('auth-dialog-status', (err && err.message) || 'Thao tác thất bại.', 'error');
            });
          }, 20);
        }
        return;
      }

      if (typeof syncApi.resolvePendingLogin !== 'function') return;
      setAuthFormsDisabled(true, 'Đang xử lý...');
      setStatus('auth-dialog-status', 'Đang áp dụng lựa chọn đồng bộ...', '');
      syncApi.resolvePendingLogin(strategy).then(function (res) {
        setAuthFormsDisabled(false);
        if (res && res.cancelled) {
          switchAuthView('forms');
          switchAuthFormMode('login');
          setStatus('auth-dialog-status', 'Đã hủy đăng nhập. Dữ liệu trên máy vẫn giữ nguyên.', '');
          return;
        }
        if (res && res.ok) {
          reloadLocalCachesAndRefresh().then(function () {
            closeAuthDialog(true);
            showToast('Đã đồng bộ tài khoản thành công.');
          });
          return;
        }
        setStatus('auth-dialog-status', (res && res.error) || 'Không thể hoàn tất đồng bộ.', 'error');
      }).catch(function (err) {
        setAuthFormsDisabled(false);
        setStatus('auth-dialog-status', (err && err.message) || 'Lỗi khi đồng bộ tài khoản.', 'error');
      });
    }

    var mergeBtn = $('auth-conflict-merge-btn');
    if (mergeBtn) mergeBtn.addEventListener('click', function () { resolveConflictChoice('merge'); });
    var cloudOnlyBtn = $('auth-conflict-cloud-only-btn');
    if (cloudOnlyBtn) cloudOnlyBtn.addEventListener('click', function () { resolveConflictChoice('cloud_only'); });
    var guestCancelBtn = $('auth-conflict-guest-cancel-btn');
    if (guestCancelBtn) guestCancelBtn.addEventListener('click', function () { resolveConflictChoice('cancel'); });

    var expPrevBtn = $('auth-conflict-export-prev-btn');
    if (expPrevBtn) {
      expPrevBtn.addEventListener('click', function () {
        if (DB.exportBackupToFile({ includeMedia: false })) {
          setStatus('auth-dialog-status', 'Đã xuất bản sao lưu (.json) của tài khoản trước.', 'ok');
        }
      });
    }
    var wipeAdoptBtn = $('auth-conflict-wipe-adopt-btn');
    if (wipeAdoptBtn) wipeAdoptBtn.addEventListener('click', function () { resolveConflictChoice('wipe_and_adopt'); });
    var foreignCancelBtn = $('auth-conflict-foreign-cancel-btn');
    if (foreignCancelBtn) foreignCancelBtn.addEventListener('click', function () { resolveConflictChoice('cancel'); });

    // Signed-in Quick Account Summary buttons
    var qSyncBtn = $('auth-quick-sync-btn');
    if (qSyncBtn) {
      qSyncBtn.addEventListener('click', function () {
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.syncNow !== 'function') return;
        setStatus('auth-dialog-status', 'Đang đồng bộ dữ liệu...', '');
        syncApi.syncNow({ force: true }).then(function (res) {
          renderAuthAccountView();
          renderProfileCloudSection();
          if (res && res.ok) {
            setStatus('auth-dialog-status', 'Đã đồng bộ xong.', 'ok');
          } else {
            setStatus('auth-dialog-status', (res && res.error) || 'Chưa thể đồng bộ lúc này.', 'error');
          }
        });
      });
    }
    var gotoProf = $('auth-goto-profile-link');
    if (gotoProf) gotoProf.addEventListener('click', function () { closeAuthDialog(true); });
    var qPwBtn = $('auth-quick-pw-btn');
    if (qPwBtn) {
      qPwBtn.addEventListener('click', function () {
        var st = getCloudStatusSafe();
        switchAuthView('password');
        var pwEmail = $('auth-pw-email');
        if (pwEmail) pwEmail.value = (st && st.email) || '';
      });
    }
    var qLogoutBtn = $('auth-quick-logout-btn');
    if (qLogoutBtn) {
      qLogoutBtn.addEventListener('click', function () {
        switchAuthView('logout');
        var clearRad = $('auth-logout-clear-radio');
        if (clearRad) clearRad.checked = true;
        var unsyncedBox = $('auth-logout-unsynced-actions');
        if (unsyncedBox) unsyncedBox.hidden = true;
      });
    }

    // Change Password Form
    var pwForm = $('auth-password-form');
    if (pwForm) {
      pwForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (authBusy) return;
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.changePassword !== 'function') return;
        var curPw = ($('auth-pw-current') && $('auth-pw-current').value) || '';
        var newPw = ($('auth-pw-new') && $('auth-pw-new').value) || '';
        var confPw = ($('auth-pw-confirm') && $('auth-pw-confirm').value) || '';
        if (newPw !== confPw) {
          setStatus('auth-dialog-status', 'Mật khẩu mới nhập lại chưa khớp.', 'error');
          return;
        }
        setAuthFormsDisabled(true, 'Đang xác thực...');
        setStatus('auth-dialog-status', 'Đang cập nhật mật khẩu và làm mới phiên...', '');
        setTimeout(function () {
          syncApi.changePassword({ currentPassword: curPw, newPassword: newPw }).then(function (res) {
            setAuthFormsDisabled(false);
            if (res && res.ok) {
              closeAuthDialog(true);
              showToast('Đã đổi mật khẩu. Các phiên trên thiết bị khác đã được đăng xuất.');
              return;
            }
            setStatus('auth-dialog-status', (res && res.error) || 'Không thể đổi mật khẩu.', 'error');
          }).catch(function (err) {
            setAuthFormsDisabled(false);
            setStatus('auth-dialog-status', (err && err.message) || 'Không thể đổi mật khẩu lúc này.', 'error');
          });
        }, 20);
      });
    }
    var pwCancel = $('auth-pw-cancel-btn');
    if (pwCancel) pwCancel.addEventListener('click', function () { closeAuthDialog(true); });

    // Logout View
    function performLogout(force) {
      if (authBusy) return;
      var syncApi = getSync();
      if (!syncApi || typeof syncApi.logout !== 'function') return;
      var keepRad = $('auth-logout-keep-radio');
      var clearLocal = !(keepRad && keepRad.checked);
      setAuthFormsDisabled(true, 'Đang đăng xuất...');
      setStatus('auth-dialog-status', 'Đang đồng bộ lần cuối và đăng xuất...', '');
      syncApi.logout({ clearLocal: clearLocal, force: !!force }).then(function (res) {
        setAuthFormsDisabled(false);
        if (res && res.code === 'unsynced_changes') {
          setStatus('auth-dialog-status', res.error || 'Chưa thể đẩy các thay đổi cuối cùng.', 'error');
          var ub = $('auth-logout-unsynced-actions');
          if (ub) ub.hidden = false;
          return;
        }
        if (res && res.ok) {
          reloadLocalCachesAndRefresh().then(function () {
            closeAuthDialog(true);
            showToast(clearLocal ? 'Đã đăng xuất và xóa dữ liệu khỏi máy này.' : 'Đã đăng xuất. Dữ liệu vẫn được giữ trên máy này.');
          });
          return;
        }
        setStatus('auth-dialog-status', (res && res.error) || 'Đăng xuất thất bại.', 'error');
      }).catch(function (err) {
        setAuthFormsDisabled(false);
        setStatus('auth-dialog-status', (err && err.message) || 'Không thể đăng xuất lúc này.', 'error');
      });
    }

    var logoutConfirmBtn = $('auth-logout-confirm-btn');
    if (logoutConfirmBtn) logoutConfirmBtn.addEventListener('click', function () { performLogout(false); });
    var logoutForceBtn = $('auth-logout-force-btn');
    if (logoutForceBtn) logoutForceBtn.addEventListener('click', function () { performLogout(true); });
    var logoutCancelBtn = $('auth-logout-cancel-btn');
    if (logoutCancelBtn) logoutCancelBtn.addEventListener('click', function () { closeAuthDialog(true); });
    var logoutExportBtn = $('auth-logout-export-btn');
    if (logoutExportBtn) {
      logoutExportBtn.addEventListener('click', function () {
        if (DB.exportBackupToFile({ includeMedia: false })) {
          setStatus('auth-dialog-status', 'Đã xuất tệp sao lưu .json an toàn.', 'ok');
        }
      });
    }

    // Delete Account Form
    var delForm = $('auth-delete-form');
    if (delForm) {
      delForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (authBusy) return;
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.deleteAccount !== 'function') return;
        var pw = ($('auth-del-password') && $('auth-del-password').value) || '';
        var clearLocal = !!($('auth-del-clear-local') && $('auth-del-clear-local').checked);
        setAuthFormsDisabled(true, 'Đang xác thực...');
        setStatus('auth-dialog-status', 'Đang xác thực và xóa tài khoản...', '');
        setTimeout(function () {
          syncApi.deleteAccount({ password: pw, clearLocal: clearLocal }).then(function (res) {
            setAuthFormsDisabled(false);
            if (res && res.ok) {
              reloadLocalCachesAndRefresh().then(function () {
                closeAuthDialog(true);
                showToast('Đã xóa vĩnh viễn tài khoản đám mây.');
              });
              return;
            }
            setStatus('auth-dialog-status', (res && res.error) || 'Không thể xóa tài khoản.', 'error');
          }).catch(function (err) {
            setAuthFormsDisabled(false);
            setStatus('auth-dialog-status', (err && err.message) || 'Xóa tài khoản thất bại.', 'error');
          });
        }, 20);
      });
    }
    var delCancel = $('auth-del-cancel-btn');
    if (delCancel) delCancel.addEventListener('click', function () { closeAuthDialog(true); });
  }

  /* ---------- PWA Update Banner, DB Status Banner & Migration Receiver ---------- */
  function showPwaUpdateBanner(worker) {
    waitingSwWorker = worker;
    var b = $('pwa-update-banner');
    if (b) b.hidden = false;
  }

  function initServiceWorker() {
    var updBtn = $('pwa-update-btn');
    if (updBtn) {
      updBtn.addEventListener('click', function () {
        if (waitingSwWorker) {
          waitingSwWorker.postMessage({ type: 'SKIP_WAITING' });
        } else {
          window.location.reload();
        }
      });
    }
    var disBtn = $('pwa-update-dismiss');
    if (disBtn) {
      disBtn.addEventListener('click', function () {
        var b = $('pwa-update-banner');
        if (b) b.hidden = true;
      });
    }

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
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            showPwaUpdateBanner(nw);
          }
        });
      });
      if (typeof reg.update === 'function') reg.update().catch(function () {});
    }).catch(function () {});
  }

  function initDbStatusBanner() {
    var reloadBtn = $('db-reload-btn');
    if (reloadBtn) reloadBtn.addEventListener('click', function () { window.location.reload(); });
    var expBtn = $('db-emergency-export-btn');
    if (expBtn) expBtn.addEventListener('click', function () { DB.exportBackupToFile(); });

    function handleStatus(st) {
      if (!st) return;
      var banner = $('db-status-banner');
      if (!banner) return;
      if (st.status === 'versionchange' || st.status === 'blocked' || st.status === 'error') {
        setText('db-status-msg', st.message || 'Cơ sở dữ liệu vừa thay đổi phiên bản ở tab khác. Hãy tải lại trang.');
        banner.hidden = false;
      } else if (st.status === 'ready') {
        banner.hidden = true;
      }
    }
    if (typeof DB.onStatusChange === 'function') DB.onStatusChange(handleStatus);
    if (typeof DB.getStorageStatus === 'function') handleStatus(DB.getStorageStatus());
  }

  function initBackupReminder() {
    var expBtn = $('reminder-export-btn');
    if (expBtn) {
      expBtn.addEventListener('click', function () {
        if (DB.exportBackupToFile()) {
          DB.markBackupPrompted();
          var b = $('backup-reminder-banner');
          if (b) b.hidden = true;
        }
      });
    }
    var disBtn = $('reminder-dismiss-btn');
    if (disBtn) {
      disBtn.addEventListener('click', function () {
        DB.markBackupPrompted();
        var b = $('backup-reminder-banner');
        if (b) b.hidden = true;
      });
    }
  }

  function refreshBackupReminder() {
    var b = $('backup-reminder-banner');
    if (!b || typeof DB.shouldPromptBackup !== 'function') return;
    var st = getCloudStatusSafe();
    if (st && st.authenticated && !st.needsReauth) {
      b.hidden = true;
      return;
    }
    b.hidden = !DB.shouldPromptBackup();
  }

  function initMigrationReceiver() {
    var disBtn = $('migration-dismiss-btn');
    if (disBtn) {
      disBtn.addEventListener('click', function () {
        var b = $('migration-banner');
        if (b) b.hidden = true;
      });
    }

    function isAllowedMigrationOrigin(origin) {
      if (!origin || typeof origin !== 'string') return false;
      if (origin === window.location.origin) return true;
      return /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin);
    }

    window.addEventListener('message', function (ev) {
      if (!ev || !isAllowedMigrationOrigin(ev.origin)) return;
      var data = ev.data;
      if (!data || typeof data !== 'object') return;
      var payload = (data.type === 'ELA_MIGRATE_BACKUP' && data.backup) ? data.backup : data;
      var check = DB.validateBackupObject(payload);
      if (!check.ok) return;

      var clean = check.data || {};
      var msg = 'Nhận được dữ liệu sao lưu từ ' + ev.origin + ' (' +
        ((clean.dayScores && clean.dayScores.length) || 0) + ' bài học, ' +
        ((clean.vocabSrs && clean.vocabSrs.length) || 0) + ' từ vựng, ' +
        ((clean.mistakes && clean.mistakes.length) || 0) + ' câu sai). Nhập vào ứng dụng ngay?';
      if (!window.confirm(msg)) return;

      DB.importBackupObject(payload, { keepExtendedOnV1Import: true }).then(function (res) {
        if (!res || !res.ok) return;
        applyTheme(DB.getTheme());
        applyFontSize(DB.getSetting('fontSize'));
        refreshAll();
        var b = $('migration-banner');
        setText('migration-msg', 'Đã chuyển dữ liệu thành công từ địa chỉ cũ (' + res.stats.completedDays + ' bài hoàn thành, ' + res.stats.masteredVocab + ' từ vựng).');
        if (b) b.hidden = false;
        try {
          if (ev.source && typeof ev.source.postMessage === 'function') {
            ev.source.postMessage({ type: 'ELA_IMPORT_OK' }, ev.origin);
          }
        } catch (e) {}
      });
    });

    if (location.hash === '#import' || location.hash === '#/import') {
      var b = $('migration-banner');
      setText('migration-msg', 'Sẵn sàng nhận dữ liệu chuyển từ phiên bản Vercel cũ. Nếu trang cũ không tự gửi, bạn có thể nhập tệp .json trong tab Hồ sơ.');
      if (b) b.hidden = false;
      try {
        if (window.opener && typeof window.opener.postMessage === 'function') {
          window.opener.postMessage({ type: 'ELA_IMPORT_READY' }, '*');
        }
      } catch (e) {}
    }
  }

  /* ---------- Hash Router (#/today, #/roadmap, #/review, #/profile) ---------- */
  function parseHashRoute() {
    var rawFull = String(location.hash || '').replace(/^#\/?/, '').trim();
    var qIdx = rawFull.indexOf('?');
    var pathPart = (qIdx !== -1 ? rawFull.slice(0, qIdx) : rawFull).toLowerCase();
    var queryPart = qIdx !== -1 ? rawFull.slice(qIdx + 1) : '';
    var params = {};
    if (queryPart) {
      try {
        var sp = new URLSearchParams(queryPart);
        sp.forEach(function (v, k) { params[k] = v; });
      } catch (e) {}
    }
    if (!pathPart || pathPart === 'import') return { tab: 'today', sub: null, params: params };
    var parts = pathPart.split('/');
    var tab = VALID_TABS.indexOf(parts[0]) !== -1 ? parts[0] : 'today';
    var sub = parts[1] || null;
    return { tab: tab, sub: sub, params: params };
  }

  function clearWarmupHandoffTimer() {
    if (warmupContext.handoffTimer) {
      clearTimeout(warmupContext.handoffTimer);
      warmupContext.handoffTimer = null;
    }
  }

  function activateTab(tab, sub, shouldFocus, routeParams) {
    if (VALID_TABS.indexOf(tab) === -1) tab = 'today';
    var prevTab = activeTab;
    activeTab = tab;

    if (prevTab === 'review' && tab !== 'review') {
      syncAndDestroySrsSwipe(true);
      setSyncSessionBusy(false);
      clearWarmupHandoffTimer();
    }

    VALID_TABS.forEach(function (t) {
      var sec = $('view-' + t);
      if (sec) sec.hidden = (t !== tab);
    });

    each(document.querySelectorAll('[data-nav]'), function (a) {
      var on = a.getAttribute('data-nav') === tab;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });

    if (tab === 'review') {
      var nextSub = (sub && VALID_REVIEW_SUBTABS.indexOf(sub) !== -1) ? sub : activeReviewSubtab;
      activateReviewSubtab(nextSub, routeParams || {});
    } else if (tab === 'today') {
      renderToday();
    } else if (tab === 'roadmap') {
      renderRoadmap();
    } else if (tab === 'profile') {
      renderProfile();
      if (!VOCAB_LIST) {
        ensureVocabLoaded().then(function () {
          if (activeTab === 'profile') renderAnnotationsList();
        }).catch(function () {});
      }
    }

    if (shouldFocus) {
      var heading = $('view-' + tab) && $('view-' + tab).querySelector('h1, h2');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        try { heading.focus({ preventScroll: true }); } catch (e) {}
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  function initRouter() {
    window.addEventListener('hashchange', function () {
      var r = parseHashRoute();
      var tabChanged = r.tab !== activeTab;
      activateTab(r.tab, r.sub, tabChanged, r.params);
    });
  }

  /* ---------- Lazy Vocab & Grammar Loaders ---------- */
  function ensureVocabLoaded() {
    if (VOCAB_LIST) return Promise.resolve(VOCAB_LIST);
    return DATA.getVocabIndex().then(function (list) {
      VOCAB_LIST = Array.isArray(list) ? list : [];
      VOCAB_BY_WORD = {};
      VOCAB_BY_VID = {};
      VOCAB_HAY_BY_DAY = {};
      VOCAB_LIST.forEach(function (v) {
        if (!v) return;
        if (v.vid) VOCAB_BY_VID[v.vid] = v;
        var wk = vocabKey(v.en);
        if (wk && !VOCAB_BY_WORD[wk]) VOCAB_BY_WORD[wk] = v;
        if (v.day) {
          VOCAB_HAY_BY_DAY[v.day] = (VOCAB_HAY_BY_DAY[v.day] || '') + ' ' + norm((v.en || '') + ' ' + (v.vi || ''));
        }
      });
      return VOCAB_LIST;
    });
  }

  function ensureGrammarLoaded() {
    if (GRAMMAR_LIST) return Promise.resolve(GRAMMAR_LIST);
    return DATA.getGrammarIndex().then(function (list) {
      GRAMMAR_LIST = Array.isArray(list) ? list : [];
      return GRAMMAR_LIST;
    });
  }

  /* ---------- Topbar Stats & Due Count ---------- */
  function isDayCleared(dayObj, doneSet, skippedStages) {
    if (!dayObj) return false;
    if (doneSet.has(dayObj.day)) return true;
    return !!(skippedStages && skippedStages[dayObj.stage] && skippedStages[dayObj.stage].passed);
  }

  function renderTopbarMeta() {
    var streakInfo = DB.getStreakInfo();
    var streakCount = streakInfo.count || 0;
    setText('topbar-streak-count', String(streakCount));
    var streakLink = $('topbar-streak-link');
    if (streakLink) {
      streakLink.hidden = streakCount === 0;
    }
    var nm = (DB.getProfile().name || '').trim();
    var cloudSt = getCloudStatusSafe();
    setText('desk-profile-label', (cloudSt && cloudSt.authenticated) ? 'Hồ sơ' : (nm ? nm.slice(0, 18) : 'Hồ sơ'));

    var q = DB.getUnifiedReviewQueue({ cap: 40, catchUp: true });
    var due = q.totalDue || 0;
    var deskDue = $('desk-due-badge');
    if (deskDue) {
      deskDue.hidden = due === 0;
      deskDue.textContent = due > 99 ? '(99+)' : ('(' + due + ')');
    }
    var mobDue = $('mobile-due-badge');
    if (mobDue) {
      mobDue.hidden = due === 0;
      mobDue.textContent = due > 99 ? '99+' : String(due);
    }
    renderTopbarAccountBtn();
  }

  /* ---------- TAB 1: HÔM NAY (#/today) — 3-Surface 5-State Flow Engine ---------- */
  function formatDotNumber(n) {
    return String(Math.max(0, Math.floor(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function pickTodayDay() {
    if (!DAYS.length) return null;
    var doneSet = new Set(DB.getCompletedDays());
    var skipped = DB.getSkippedStages();
    var last = DB.getLastDay();

    if (last) {
      var lastObj = DAYS.find(function (d) { return d.day === last; });
      if (lastObj && !doneSet.has(last) && !(skipped[lastObj.stage] && skipped[lastObj.stage].passed)) return lastObj;
    }
    for (var i = 0; i < DAYS.length; i++) {
      var d = DAYS[i];
      if (!doneSet.has(d.day) && !(skipped[d.stage] && skipped[d.stage].passed)) return d;
    }
    for (var j = 0; j < DAYS.length; j++) {
      if (!doneSet.has(DAYS[j].day)) return DAYS[j];
    }
    return DAYS[Math.max(0, Math.min(DAYS.length - 1, (last || 1) - 1))];
  }

  function resolveVocabImageUrl(v) {
    if (!v) return '';
    var vid = vidOf(v);
    var customRec = vid && customMediaMap[vid];
    if (customRec && typeof customRec.dataUrl === 'string' && SAFE_DATA_IMAGE_RE.test(customRec.dataUrl)) {
      return customRec.dataUrl;
    }
    if (typeof v.img === 'string' && v.img.trim()) {
      var trimmed = v.img.trim();
      var safe = (VISUAL && typeof VISUAL.isSafeImageUrl === 'function')
        ? VISUAL.isSafeImageUrl(trimmed)
        : /^(?:\.?\/)?(?:assets|media)\/[A-Za-z0-9._\/-]+$/.test(trimmed);
      if (safe) return trimmed;
    }
    return '';
  }

  function isRealPhotoVocab(v) {
    if (!v) return false;
    var vid = vidOf(v);
    if (vid && getEffectiveMediaPref(vid) === 'diagram') return false;
    if (v.kind === 'diagram' || v.kind === 'concept') {
      return !!(vid && customMediaMap[vid] && SAFE_DATA_IMAGE_RE.test(customMediaMap[vid].dataUrl));
    }
    return !!resolveVocabImageUrl(v);
  }

  function resolveStageHookPhoto(dayObj, learnerState, vocabList) {
    var st = (dayObj && dayObj.stage) || 1;
    var fallbackVid = STAGE_HOOK_VIDS[st] || STAGE_HOOK_VIDS[1];
    var fallbackRec = (fallbackVid && VOCAB_BY_VID[fallbackVid]) || null;

    var picked = null;
    if (learnerState !== 'new' && dayObj && !dayObj.isExam && Array.isArray(vocabList)) {
      var targetDay = dayObj.isPractice ? (dayObj.reviewOfDay || Math.max(1, dayObj.day - 1)) : dayObj.day;
      for (var i = 0; i < vocabList.length; i++) {
        var cand = vocabList[i];
        if (cand && Number(cand.day) === Number(targetDay) && isRealPhotoVocab(cand)) {
          picked = cand;
          break;
        }
      }
    }

    if (!picked && fallbackRec && resolveVocabImageUrl(fallbackRec)) {
      picked = fallbackRec;
    }
    if (!picked && Array.isArray(vocabList)) {
      picked = vocabList.find(function (v) { return v && Number(v.stage) === st && isRealPhotoVocab(v); }) ||
        vocabList.find(function (v) { return v && isRealPhotoVocab(v); }) ||
        null;
    }
    if (!picked) return null;

    var url = resolveVocabImageUrl(picked);
    if (!url) return null;
    var caption = learnerState === 'new'
      ? ('A1 → B2 · ' + (picked.en || '') + (picked.vi ? ' · ' + picked.vi : ''))
      : ((picked.en || '') + (picked.vi ? ' · ' + picked.vi : ''));
    return {
      vocab: picked,
      vid: vidOf(picked),
      url: url,
      alt: picked.imgAlt || (picked.en ? (picked.vi ? picked.en + ': ' + picked.vi : picked.en) : 'Minh họa bài học'),
      caption: caption
    };
  }

  function defaultLessonTabForDay(dayObjOrNum) {
    var dObj = (dayObjOrNum && typeof dayObjOrNum === 'object')
      ? dayObjOrNum
      : DAYS.find(function (x) { return x.day === Number(dayObjOrNum); });
    if (dObj && dObj.isExam) return 'practice';
    if (!dObj && typeof dayObjOrNum === 'number' && (dayObjOrNum % 10 === 9)) return 'practice';
    return 'vocab';
  }

  function displayTodayTitle(dayObj) {
    if (!dayObj) return '';
    if (dayObj.titleShort) {
      var isCompact = typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 1080;
      if (isCompact || String(dayObj.title || '').length > 76) {
        return dayObj.titleShort;
      }
    }
    return dayObj.title || dayObj.titleShort || '';
  }

  function computeResumeTab(dayObj, progress) {
    var steps = (progress && progress.steps) || {};
    if (dayObj && dayObj.isExam) {
      var examOrder = ['practice', 'grammar'];
      if (progress && progress.lastTab && examOrder.indexOf(progress.lastTab) !== -1 && !steps[progress.lastTab]) {
        return progress.lastTab;
      }
      return steps.practice ? 'grammar' : 'practice';
    }
    var hasDialogue = !(dayObj && dayObj.isExam && !dayObj.dialogueLines);
    var order = hasDialogue ? ['vocab', 'grammar', 'dialogue', 'practice'] : ['vocab', 'grammar', 'practice'];
    if (progress && progress.lastTab && order.indexOf(progress.lastTab) !== -1 && !steps[progress.lastTab]) {
      return progress.lastTab;
    }
    for (var i = 0; i < order.length; i++) {
      if (!steps[order[i]]) return order[i];
    }
    if (progress && progress.lastTab && order.indexOf(progress.lastTab) !== -1) {
      return progress.lastTab;
    }
    return 'practice';
  }

  function stepDisplayName(stepKey, dayObj) {
    var cfg = STEP_META_LABELS[stepKey] || STEP_META_LABELS.vocab;
    if (dayObj && dayObj.isExam) return cfg.examLabel;
    if (dayObj && dayObj.isPractice) return cfg.practiceLabel;
    return cfg.label;
  }

  function syncNewLevelChoiceUI() {
    var seg = $('new-level-seg');
    if (seg) {
      each(seg.querySelectorAll('[data-start-mode]'), function (btn) {
        var on = btn.getAttribute('data-start-mode') === newStartMode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    var viewEl = $('view-today');
    if (!viewEl || viewEl.getAttribute('data-learner-state') !== 'new') return;
    var ctaBtn = $('today-start-btn');
    if (!ctaBtn) return;
    ctaBtn.classList.remove('is-outline');
    if (newStartMode === 'experienced') {
      ctaBtn.setAttribute('href', '#stage-skip');
      ctaBtn.setAttribute('data-open-skip-modal', '1');
      setText('today-cta-label', 'Kiểm tra vượt chặng · 5 phút');
    } else {
      ctaBtn.setAttribute('href', lessonHref(1, 'vocab'));
      ctaBtn.removeAttribute('data-open-skip-modal');
      setText('today-cta-label', 'Bắt đầu Ngày 01 · 20 phút');
    }
  }

  function renderTodayJourneyBar() {
    var bar = $('today-journey-bar');
    if (!bar) return;
    var segs = [1, 2, 3, 4, 5, 6].map(function (st) {
      var cls = 'journey-seg' + (st === 1 ? ' is-start' : '');
      return '<div class="' + cls + '" data-seg-stage="' + st + '">' +
        '<span>' + esc(STAGE_CEFR[st] || ('C' + st)) + '</span>' +
      '</div>';
    }).join('');
    bar.innerHTML =
      '<div class="journey-marker" aria-hidden="true"><span>Bạn bắt đầu ở đây · Giai đoạn 1 A1</span></div>' +
      '<div class="journey-segments" role="img" aria-label="Lộ trình 6 chặng từ A1 đến B2 trong 180 ngày. Bạn bắt đầu ở chặng 1 A1.">' +
        segs +
      '</div>';
  }

  function renderTodayStagePath(stageDays, activeDayObj, nextDayObj, learnerState, doneSet, skippedStages, progress, justCelebratedDay) {
    var pathEl = $('today-stage-path');
    if (!pathEl) return;
    var st = (activeDayObj && activeDayObj.stage) || 1;
    pathEl.setAttribute('aria-label', 'Tiến độ giai đoạn ' + st);

    var visibleDays = stageDays;
    if (stageDays.length > 16) {
      // Stages 5 & 6 (60 days each): show the active 10-day Sprint Module ending on Exam (X9) + Debrief (X0)
      var curIdx = stageDays.findIndex(function (x) { return x.day === activeDayObj.day; });
      if (curIdx < 0) curIdx = 0;
      var blockStart = Math.floor(curIdx / 10) * 10;
      if (blockStart + 10 > stageDays.length) blockStart = Math.max(0, stageDays.length - 10);
      visibleDays = stageDays.slice(blockStart, blockStart + 10);
    }

    var tomorrowNum = (learnerState === 'done' && nextDayObj && nextDayObj.day !== activeDayObj.day) ? nextDayObj.day : 0;

    pathEl.innerHTML = visibleDays.map(function (item) {
      var isDone = isDayCleared(item, doneSet, skippedStages);
      var isCurrent = (learnerState !== 'done' && item.day === activeDayObj.day);
      var isTomorrow = (tomorrowNum > 0 && item.day === tomorrowNum);
      var isJustDone = (justCelebratedDay > 0 && item.day === justCelebratedDay);

      var nodeState = 'next';
      if (isCurrent) nodeState = 'current';
      else if (isDone) nodeState = 'done';
      else if (isTomorrow) nodeState = 'tomorrow';
      else if (item.isExam) nodeState = 'exam';

      var ariaStatus = nodeState === 'done'
        ? 'đã hoàn thành'
        : (nodeState === 'current'
          ? 'hôm nay'
          : (nodeState === 'tomorrow' ? 'ngày mai' : (item.isExam ? 'bài thi cột mốc' : 'chưa học')));
      var ariaLabel = 'Ngày ' + pad2(item.day) + ', ' + (item.title || '') + ', ' + ariaStatus;

      var inner = nodeState === 'done'
        ? icon('check', 'icon-sm') + '<span class="sr-only">' + pad2(item.day) + '</span>'
        : '<span>' + pad2(item.day) + '</span>';

      var resumeArcHtml = (isCurrent && learnerState === 'resume')
        ? '<svg class="path-node-arc" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18" pathLength="100"/></svg>'
        : '';
      var tomorrowLblHtml = isTomorrow
        ? '<span class="path-tomorrow-lbl" aria-hidden="true">Ngày mai</span>'
        : '';

      return '<li' + (nodeState === 'done' ? ' data-done="1"' : '') + '>' +
        '<a class="path-node" href="' + esc(lessonHref(item.day, defaultLessonTabForDay(item))) + '"' +
          ' data-state="' + nodeState + '"' +
          (item.isExam ? ' data-exam="1"' : '') +
          (isJustDone ? ' data-just-done="1"' : '') +
          (isCurrent ? ' aria-current="step"' : '') +
          ' aria-label="' + esc(ariaLabel) + '"' +
          ' title="Ngày ' + pad2(item.day) + ': ' + esc(item.title || '') + '">' +
          resumeArcHtml +
          inner +
          tomorrowLblHtml +
        '</a>' +
      '</li>';
    }).join('');

    // Apply RESUME partial ring progress strictly via CSSOM custom property
    if (learnerState === 'resume') {
      var arcCircle = pathEl.querySelector('.path-node-arc circle');
      if (arcCircle && arcCircle.style && typeof arcCircle.style.setProperty === 'function') {
        var arcRatio = Math.max(0.08, Math.min(1, ((progress && progress.pct) || 0) / 100));
        arcCircle.style.setProperty('--p', String(arcRatio));
      }
    }

    // Center current or just-completed node horizontally inside scrollable path strip
    var focusNode = pathEl.querySelector('.path-node[data-state="current"], .path-node[data-just-done="1"]');
    if (focusNode && typeof pathEl.scrollLeft === 'number' && pathEl.clientWidth > 0) {
      var targetLeft = focusNode.offsetLeft - Math.round((pathEl.clientWidth - focusNode.offsetWidth) / 2);
      pathEl.scrollLeft = Math.max(0, targetLeft);
    }
  }

  function renderStepperGlyphHtml(stepState) {
    if (stepState === 'done') return icon('check', 'icon-sm');
    if (stepState === 'current') return '●';
    if (stepState === 'skipped') return '·';
    return '○';
  }

  function renderTodayStepper(dayObj, flow, learnerState, resumeTab, warmupQueue) {
    var stepsEl = $('today-session-steps');
    if (!stepsEl || !dayObj) return;

    var prog = flow.progress || {};
    var progSteps = prog.steps || {};
    var hasDialogue = !dayObj.isExam && !(dayObj.isExam && !dayObj.dialogueLines);
    var isDebrief = !!(dayObj.isPractice && (dayObj.day % 10 === 0));
    var defaultCoreQ = dayObj.isExam
      ? ((dayObj.stage <= 4) ? 32 : (dayObj.questionCount || 34))
      : (dayObj.isPractice ? (dayObj.questionCount || 20) : 14);
    var totalQ = prog.practiceTotal || defaultCoreQ;
    var vocabCount = dayObj.vocabCount || 12;
    var coreVocabCount = vocabCount >= 13 ? 8 : Math.min(vocabCount, 7);
    var dlgLines = dayObj.dialogueLines || 6;
    var grammarPreview = stripHtml(dayObj.grammarPoint || '');
    var warmupCap = (DB && DB.WARMUP_CAP) || 6;

    var baseSteps = [];
    if (dayObj.isExam) {
      baseSteps.push({
        key: 'grammar',
        iconName: 'layers',
        name: '1. Trọng tâm ôn thi',
        meta: '~3 phút',
        preview: grammarPreview || 'Hệ thống hóa cấu trúc chặng',
        href: lessonHref(dayObj.day, 'grammar')
      });
      baseSteps.push({
        key: 'practice',
        iconName: 'trophy',
        name: '2. Làm đề cột mốc',
        meta: (learnerState === 'resume' && prog.practiceAnswered > 0)
          ? (prog.practiceAnswered + '/' + totalQ + ' câu')
          : (defaultCoreQ + ' câu chuẩn · ~25p'),
        preview: (dayObj.stage <= 4) ? 'Chọn Đề chuẩn 32 câu hoặc Toàn phần 60 câu' : 'Đề tổng hợp 5 dạng có bấm giờ',
        href: lessonHref(dayObj.day, 'practice')
      });
      baseSteps.push({
        key: 'result',
        iconName: 'check',
        name: '3. Phân tích kết quả',
        meta: 'Theo 5 kỹ năng',
        preview: 'Đối chiếu đáp án và lưu câu sai SRS',
        href: lessonHref(dayObj.day, 'practice')
      });
    } else {
      baseSteps.push({
        key: 'vocab',
        iconName: 'book',
        name: '1. ' + (isDebrief ? 'Từ khóa đề thi' : stepDisplayName('vocab', dayObj)),
        meta: isDebrief
          ? ('14 từ Ngày ' + pad2(dayObj.reviewOfDay || Math.max(1, dayObj.day - 1)) + ' · ~5p')
          : (dayObj.isPractice
            ? ('Ôn ngày ' + pad2(dayObj.reviewOfDay || Math.max(1, dayObj.day - 1)) + ' · ~5p')
            : (coreVocabCount + ' từ trọng tâm · ~4p')),
        preview: isDebrief ? 'Học mới từ khóa tổng hợp của đề thi' : (dayObj.isPractice ? 'Từ mở rộng & thẻ SRS đến hạn' : 'Ảnh thực tế & phát âm'),
        href: lessonHref(dayObj.day, 'vocab')
      });
      baseSteps.push({
        key: 'grammar',
        iconName: 'layers',
        name: '2. ' + stepDisplayName('grammar', dayObj),
        meta: dayObj.isPractice ? '~3 phút' : '~4 phút',
        preview: grammarPreview || 'Công thức và kiểm tra nhanh',
        href: lessonHref(dayObj.day, 'grammar')
      });
      if (hasDialogue) {
        baseSteps.push({
          key: 'dialogue',
          iconName: 'message',
          name: '3. ' + stepDisplayName('dialogue', dayObj),
          meta: dlgLines + ' câu · ~4p',
          preview: dayObj.isPractice ? 'Chép chính tả chủ động & ghi âm' : 'Hội thoại & phòng thu phát âm',
          href: lessonHref(dayObj.day, 'dialogue')
        });
      }
      baseSteps.push({
        key: 'practice',
        iconName: 'edit',
        name: (hasDialogue ? '4. ' : '3. ') + stepDisplayName('practice', dayObj),
        meta: (learnerState === 'resume' && prog.practiceAnswered > 0)
          ? (prog.practiceAnswered + '/' + totalQ + ' câu')
          : (defaultCoreQ + ' câu · ~8p'),
        preview: 'Thử thách 1-1 & chuỗi Combo tức thì',
        href: lessonHref(dayObj.day, 'practice')
      });
    }

    var items = [];
    if (learnerState === 'warmup') {
      var dueCount = Math.min(warmupCap, (flow.dueSummary && flow.dueSummary.totalDue) || (warmupQueue && warmupQueue.items.length) || 0);
      var warmupMin = Math.max(1, Math.min(2, Math.ceil(dueCount / 3)));
      items.push({
        key: 'warmup',
        iconName: 'flame',
        name: 'Khởi động',
        meta: dueCount + ' thẻ · ~' + warmupMin + 'p',
        preview: '',
        href: '#/review/srs?warmup=1&next=' + dayObj.day,
        state: 'current',
        isCurrent: true,
        isWarmup: true
      });
    }

    baseSteps.forEach(function (st, idx) {
      var stepState = 'next';
      var isCurrent = false;
      var miniRatio = -1;

      if (learnerState === 'done') {
        stepState = 'done';
      } else if (learnerState === 'resume') {
        if (progSteps[st.key]) {
          stepState = 'done';
        } else if (st.key === resumeTab) {
          stepState = 'current';
          isCurrent = true;
          if (st.key === 'practice' && prog.practiceAnswered > 0) {
            miniRatio = Math.max(0.06, Math.min(1, prog.practiceAnswered / Math.max(1, totalQ)));
          }
        } else {
          stepState = 'next';
        }
      } else if (learnerState === 'ready') {
        stepState = 'next';
        isCurrent = dayObj.isExam ? (st.key === 'practice') : (idx === 0);
      } else {
        stepState = 'next';
      }

      items.push(Object.assign({}, st, {
        state: stepState,
        isCurrent: isCurrent,
        miniRatio: miniRatio
      }));
    });

    stepsEl.innerHTML = items.map(function (it) {
      var miniBarHtml = (typeof it.miniRatio === 'number' && it.miniRatio >= 0)
        ? '<span class="stepper-mini-bar" aria-hidden="true"><i data-mini-p="' + it.miniRatio.toFixed(3) + '"></i></span>'
        : '';
      var warmupThumbsHtml = it.isWarmup
        ? '<div class="warmup-thumbs" id="today-warmup-thumbs" aria-hidden="true"></div>'
        : '';
      var previewHtml = it.preview
        ? '<span class="stepper-preview">' + esc(it.preview) + '</span>'
        : '';

      return '<li>' +
        '<a class="stepper-item" href="' + esc(it.href) + '" data-step-key="' + esc(it.key) + '" data-state="' + it.state + '"' + (it.isCurrent ? ' aria-current="step"' : '') + '>' +
          '<div class="stepper-top">' +
            '<span class="stepper-title-wrap">' +
              icon(it.iconName, 'stepper-icon') +
              '<span class="stepper-name">' + esc(it.name) + '</span>' +
            '</span>' +
            '<span class="stepper-glyph" aria-hidden="true">' + renderStepperGlyphHtml(it.state) + '</span>' +
          '</div>' +
          '<span class="stepper-meta">' + esc(it.meta) + '</span>' +
          previewHtml +
          miniBarHtml +
          warmupThumbsHtml +
        '</a>' +
      '</li>';
    }).join('');

    // Apply CSSOM progress custom property on any mini progress bar
    each(stepsEl.querySelectorAll('.stepper-mini-bar > i[data-mini-p]'), function (bar) {
      var val = bar.getAttribute('data-mini-p');
      if (val && bar.style && typeof bar.style.setProperty === 'function') {
        bar.style.setProperty('--p', val);
      }
    });
  }

  function renderWarmupThumbs(warmupQueue) {
    var box = $('today-warmup-thumbs');
    if (!box || !warmupQueue || !Array.isArray(warmupQueue.items)) return;
    var urls = [];
    var seen = {};
    for (var i = 0; i < warmupQueue.items.length && urls.length < 3; i++) {
      var item = warmupQueue.items[i];
      if (!item || item.kind !== 'vocab') continue;
      var enriched = enrichVocabRecord(item.record);
      var url = resolveVocabImageUrl(enriched);
      if (url && !seen[url]) {
        seen[url] = true;
        urls.push(url);
      }
    }
    if (!urls.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = urls.map(function (u) {
      return '<img class="warmup-thumb" src="' + esc(u) + '" alt="" width="34" height="34" loading="lazy">';
    }).join('');
  }

  function renderRhythmCard(flow, learnerState, shouldCelebrate) {
    var card = $('today-rhythm-card');
    if (!card || card.hidden) return;
    var todayStr = DB.dateKey();
    var streakInfo = DB.getStreakInfo(todayStr);
    var statsWrap = $('rhythm-stats-wrap');
    var isNew = learnerState === 'new' || (flow && flow.state === 'NEW');

    // Mount / update Living Botanical Terrarium inside Rhythm Card
    var terrEl = $('today-terrarium');
    var terrApi = getTerrarium();
    if (terrEl && terrApi) {
      var cumDays = (typeof DB.getCumulativeStudyDays === 'function') ? DB.getCumulativeStudyDays() : 0;
      var terrState = {
        cumulativeDays: cumDays,
        streak: streakInfo.count || 0,
        freezes: streakInfo.freezes || 0,
        lapsedDays: (flow && typeof flow.lapsedDays === 'number') ? flow.lapsedDays : 0,
        protectedByFreeze: !!streakInfo.protectedByFreeze,
        isNew: isNew,
        celebrate: !!shouldCelebrate
      };
      if (typeof terrApi.update === 'function') {
        terrApi.update(terrEl, terrState);
      } else if (typeof terrApi.mount === 'function') {
        terrApi.mount(terrEl, terrState);
      }
    }

    // NEW state hides numeric streak/week stats while keeping the sleeping seed Terrarium visible
    if (statsWrap) {
      statsWrap.hidden = isNew;
    }
    if (isNew) return;

    var cadence = (typeof DB.getWeeklyCadence === 'function') ? DB.getWeeklyCadence(todayStr) : [];
    var todayLog = DB.getTodayStudyLog(todayStr);
    var goalMin = DB.getSetting('dailyGoalMinutes') || 20;

    setText('rhythm-streak-num', String(streakInfo.count || 0));

    var shieldsEl = $('rhythm-shields');
    if (shieldsEl) {
      var earned = Math.max(0, Math.min(2, streakInfo.freezes || 0));
      shieldsEl.setAttribute('aria-label', earned + ' trên 2 khiên bảo vệ chuỗi');
      shieldsEl.setAttribute('title', earned + '/2 khiên bảo vệ chuỗi');
      var shHtml = '';
      for (var s = 0; s < 2; s++) {
        shHtml += icon('shield', 'shield-icon ' + (s < earned ? 'is-earned' : 'is-empty'));
      }
      shieldsEl.innerHTML = shHtml;
    }

    var weekEl = $('rhythm-week-bars');
    if (weekEl && cadence.length) {
      var maxMin = goalMin;
      var activeDays = 0;
      for (var c = 0; c < cadence.length; c++) {
        if (cadence[c].minutes > maxMin) maxMin = cadence[c].minutes;
        if (cadence[c].active) activeDays++;
      }
      var minsTodayRound = Math.round(todayLog.minutes || 0);
      weekEl.setAttribute('aria-label', 'Tuần này: ' + activeDays + ' trên 7 ngày có học, hôm nay ' + minsTodayRound + ' trên ' + goalMin + ' phút');

      weekEl.innerHTML = cadence.map(function (dayItem) {
        var fillCls = 'rhythm-bar-fill' + (dayItem.goalMet ? ' is-goal-met' : '');
        var lblCls = 'rhythm-day-lbl' + (dayItem.isToday ? ' is-today' : '');
        var ratio = dayItem.minutes > 0
          ? Math.max(0.12, Math.min(1, dayItem.minutes / Math.max(1, maxMin)))
          : (dayItem.active ? 0.16 : 0);
        return '<div class="rhythm-day-col" title="' + esc(dayItem.label + ' (' + dayItem.iso + '): ' + Math.round(dayItem.minutes) + ' phút') + '">' +
          '<div class="rhythm-bar-track"><i class="' + fillCls + '" data-bar-p="' + ratio.toFixed(3) + '"></i></div>' +
          '<span class="' + lblCls + '">' + esc(dayItem.label) + '</span>' +
        '</div>';
      }).join('');

      each(weekEl.querySelectorAll('.rhythm-bar-fill[data-bar-p]'), function (bar) {
        var pVal = bar.getAttribute('data-bar-p');
        if (pVal && bar.style && typeof bar.style.setProperty === 'function') {
          bar.style.setProperty('--p', pVal);
        }
      });
    }

    var todayMins = Math.round(todayLog.minutes || 0);
    var todayCards = todayLog.cardsReviewed || todayLog.reviewedCards || 0;
    setText('rhythm-goal-text', 'Hôm nay ' + todayMins + ' / ' + goalMin + ' phút');
    setText('rhythm-cards-text', todayCards + ' thẻ đã ôn');

    var goalFill = $('rhythm-goal-fill');
    if (goalFill) {
      var goalRatio = Math.max(0, Math.min(1, (todayLog.minutes || 0) / Math.max(1, goalMin)));
      if (goalFill.style && typeof goalFill.style.setProperty === 'function') {
        goalFill.style.setProperty('--p', String(goalRatio));
      }
      goalFill.classList.toggle('is-done', (todayLog.minutes || 0) >= goalMin);
    }
  }

  function renderRecallCardContent(opts) {
    opts = opts || {};
    var mediaBox = $('hero-vocab-media');
    var speakBtn = $('hero-vocab-speak');
    var clueBox = $('recall-clue-box');
    var clueSpeakBtn = $('recall-clue-speak');
    var anchorBtn = $('hero-vocab-anchor-btn');
    var answerPanel = $('recall-answer-panel');
    var revealBtn = $('recall-reveal-btn');
    var nextBtn = $('recall-next-btn');
    var spot = recallState.currentWord;
    if (!mediaBox || !spot) return;

    var isInteractive = recallState.mode === 'recall';
    var isRevealed = !isInteractive || !!recallState.revealed;
    var maskMedia = isInteractive && !isRevealed;

    setText('hero-vocab-word', spot.en || '');
    var metaParts = [];
    if (spot.pos) metaParts.push(spot.pos);
    if (spot.ipa) metaParts.push(spot.ipa);
    if (spot.cefr) metaParts.push(spot.cefr);
    setText('hero-vocab-meta', metaParts.join(' · '));
    setText('hero-vocab-vi', spot.vi || '');

    var clueParts = [];
    if (spot.pos) clueParts.push('Từ loại: ' + spot.pos);
    if (spot.cefr) clueParts.push('Trình độ ' + spot.cefr);
    setText('recall-clue-meta', clueParts.join(' · ') || 'Ôn nhanh từ đã học');

    var exEl = $('hero-vocab-example');
    if (exEl) {
      exEl.textContent = spot.example ? ('"' + spot.example + '"') : '';
      exEl.hidden = !spot.example;
    }
    if (speakBtn) {
      speakBtn.setAttribute('data-speak', spot.en || '');
      speakBtn.setAttribute('aria-label', 'Nghe phát âm ' + (spot.en || ''));
    }
    if (clueSpeakBtn) {
      clueSpeakBtn.setAttribute('data-speak', spot.en || '');
    }
    if (anchorBtn) {
      anchorBtn.setAttribute('data-change-media', vidOf(spot));
    }

    if (clueBox) clueBox.hidden = !(isInteractive && !isRevealed);
    if (answerPanel) answerPanel.hidden = !isRevealed;
    if (revealBtn) {
      revealBtn.hidden = !isInteractive;
      revealBtn.setAttribute('aria-expanded', isRevealed ? 'true' : 'false');
      var lblSpan = revealBtn.querySelector('span');
      if (lblSpan) lblSpan.textContent = isRevealed ? 'Ẩn từ' : 'Hiện từ';
    }
    if (nextBtn) {
      nextBtn.hidden = !(isInteractive && recallState.pool.length > 1);
    }

    // Avoid unnecessary photo flicker when toggling reveal on a photo word
    if (!opts.preservePhoto || !isRealPhotoVocab(spot)) {
      mediaBox.innerHTML = renderVocabMediaHtml(spot, { eager: true, hideWord: maskMedia });
      if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
        VISUAL.attachImageFallbackHandler(mediaBox);
      }
    }
  }

  function buildRecallPool(flow, dayObj, learnerState, vocabList) {
    if (!Array.isArray(vocabList) || !vocabList.length) return [];
    function notHook(v) {
      return !activeHookVid || vidOf(v) !== activeHookVid;
    }

    if (learnerState === 'new') {
      var day1 = vocabList.filter(function (v) { return v && Number(v.day) === 1 && notHook(v); });
      var day1Photos = day1.filter(isRealPhotoVocab);
      if (day1Photos.length) return day1Photos;
      if (day1.length) return day1;
      return vocabList.filter(notHook).slice(0, 4);
    }

    if (learnerState === 'done') {
      var nextD = flow.nextDay || dayObj;
      var tDay = nextD && nextD.isPractice ? (nextD.reviewOfDay || Math.max(1, nextD.day - 1)) : ((nextD && nextD.day) || 1);
      var tList = vocabList.filter(function (v) { return v && Number(v.day) === Number(tDay) && notHook(v); });
      var tPhotos = tList.filter(isRealPhotoVocab);
      if (tPhotos.length) return tPhotos;
      if (tList.length) return tList;
      return vocabList.filter(function (v) { return v && Number(v.day) === Number(tDay); });
    }

    // READY / WARMUP / RESUME: prior learned days' vocab first (real retrieval practice!), skipping activeHookVid & unseen reviewCount===0 words
    var curDayNum = (dayObj && dayObj.day) || 1;
    var doneSet = new Set(DB.getCompletedDays());
    var priorLearned = vocabList.filter(function (v) {
      if (!v || !notHook(v)) return false;
      var srsRec = DB.getVocabSrsRecord(v.en);
      var isSeen = !!(srsRec && ((srsRec.reviewCount || 0) > 0 || srsRec.mastered));
      return (Number(v.day) < curDayNum) && (doneSet.has(Number(v.day)) || isSeen);
    });
    // Sort most-recent prior day first so yesterday's word leads!
    priorLearned.sort(function (a, b) { return (Number(b.day) || 0) - (Number(a.day) || 0); });
    var priorPhotos = priorLearned.filter(isRealPhotoVocab);
    if (priorPhotos.length) return priorPhotos.slice(0, 12);
    if (priorLearned.length) return priorLearned.slice(0, 12);

    // Fallback when on Day 1 (e.g. RESUME on Day 1): other words from current day skipping activeHookVid
    var targetDay = dayObj && dayObj.isPractice ? (dayObj.reviewOfDay || Math.max(1, dayObj.day - 1)) : curDayNum;
    var sameDay = vocabList.filter(function (v) { return v && Number(v.day) === Number(targetDay) && notHook(v); });
    var sameDayPhotos = sameDay.filter(isRealPhotoVocab);
    if (sameDayPhotos.length) return sameDayPhotos;
    if (sameDay.length) return sameDay;
    return vocabList.filter(notHook).slice(0, 6);
  }

  function renderTodayMediaAndRecall(flow, dayObj, learnerState, warmupQueue, resetReveal) {
    var reqId = ++spotlightRequestToken;
    var hookImg = $('stage-hook-img');
    var hookCap = $('stage-hook-caption');

    ensureVocabLoaded().then(function (list) {
      if (reqId !== spotlightRequestToken || !Array.isArray(list) || !list.length) return;

      // 1. Dynamic Lesson Hook Photo (or verified Stage Hook Fallback)
      var hookInfo = resolveStageHookPhoto(dayObj, learnerState, list);
      activeHookVid = hookInfo ? hookInfo.vid : '';
      if (hookImg) {
        if (hookInfo && hookInfo.url) {
          hookImg.setAttribute('src', hookInfo.url);
          hookImg.setAttribute('alt', hookInfo.alt || '');
          hookImg.hidden = false;
        } else {
          hookImg.removeAttribute('src');
          hookImg.hidden = true;
        }
      }
      if (hookCap) {
        hookCap.textContent = (hookInfo && hookInfo.caption) ? hookInfo.caption : '';
      }

      // 2. Warmup fading thumbnails (3 overlapping due word photos)
      if (learnerState === 'warmup') {
        renderWarmupThumbs(warmupQueue);
      }

      // 3. Recall Card (never duplicates activeHookVid!)
      var pool = buildRecallPool(flow, dayObj, learnerState, list);
      if (!pool.length) return;
      var prevKey = recallState.currentWord ? vidOf(recallState.currentWord) : '';
      recallState.pool = pool;
      recallState.mode = (learnerState === 'new' || learnerState === 'done') ? learnerState : 'recall';
      if (resetReveal) {
        recallState.index = 0;
        recallState.revealed = (recallState.mode !== 'recall');
      } else {
        var keepIdx = prevKey ? pool.findIndex(function (v) { return vidOf(v) === prevKey; }) : -1;
        recallState.index = keepIdx >= 0 ? keepIdx : (recallState.index % pool.length);
        if (recallState.mode !== 'recall') recallState.revealed = true;
      }

      var spot = pool[recallState.index % pool.length];
      recallState.currentWord = spot;

      if (learnerState === 'new') {
        setText('spotlight-heading', 'Từ đầu tiên bạn sẽ học');
        setText('hero-vocab-source', 'Ngày 01 · A1 · Xem trước bài học');
      } else if (learnerState === 'done') {
        var nextD = flow.nextDay || dayObj;
        setText('spotlight-heading', 'Ngày mai: ' + ((nextD && nextD.title) || 'Bài tiếp theo'));
        setText('hero-vocab-source', 'Ngày ' + pad2((nextD && nextD.day) || 1) + ' · ' + ((nextD && nextD.cefr) || 'A1') + ' · Xem trước từ khóa');
      } else {
        setText('spotlight-heading', 'Bạn còn nhớ từ này?');
        setText('hero-vocab-source', 'Từ của Ngày ' + pad2(spot.day || 1));
      }

      renderRecallCardContent({ preservePhoto: false });
    }).catch(function () {});
  }

  function renderToday() {
    if (!DAYS.length) return;
    var todayStr = DB.dateKey();
    var flow = (typeof DB.resolveTodayState === 'function')
      ? DB.resolveTodayState(DAYS, INDEX && INDEX.stages, todayStr)
      : {
          state: 'READY',
          day: pickTodayDay(),
          nextDay: pickTodayDay(),
          completedTodayDay: null,
          progress: { steps: {}, lastTab: '', practiceAnswered: 0, practiceTotal: 0, completedStepsCount: 0, pct: 0, hasProgress: false },
          dueSummary: DB.getDueSummary(todayStr),
          lapsedDays: 0,
          flags: {}
        };

    var d = flow.day || pickTodayDay();
    if (!d) return;

    var stateAttrMap = {
      NEW: 'new',
      WARMUP: 'warmup',
      RESUME: 'resume',
      READY: 'ready',
      DONE_TODAY: 'done'
    };
    var learnerState = stateAttrMap[flow.state] || 'ready';
    var st = d.stage || 1;
    var flowKey = learnerState + ':' + d.day;
    var flowChanged = flowKey !== lastRenderedFlowKey;
    lastRenderedFlowKey = flowKey;

    var viewEl = $('view-today');
    var panelEl = $('stage-panel');
    if (viewEl) {
      viewEl.setAttribute('data-learner-state', learnerState);
      viewEl.setAttribute('data-stage', String(st));
    }
    if (panelEl) {
      panelEl.setAttribute('data-learner-state', learnerState);
      panelEl.setAttribute('data-stage', String(st));
    }
    if (document.documentElement && typeof document.documentElement.setAttribute === 'function') {
      document.documentElement.setAttribute('data-stage', String(st));
    }
    if (document.body && typeof document.body.setAttribute === 'function') {
      document.body.setAttribute('data-stage', String(st));
    }
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.setItem('ela_last_stage_v1', String(st));
      }
    } catch (e) {}

    var emblemUse = $('stage-emblem-use');
    if (emblemUse) {
      emblemUse.setAttribute('href', '#i-stage-' + st);
    }

    var doneSet = new Set(DB.getCompletedDays());
    var skippedStages = DB.getSkippedStages();
    var stageDays = DAYS.filter(function (x) { return x.stage === st; });
    var stageSkipped = !!(skippedStages[st] && skippedStages[st].passed);
    var stageDone = stageDays.filter(function (x) { return doneSet.has(x.day); }).length;
    var stageRemaining = Math.max(0, stageDays.length - stageDone);

    setText('active-stage-title', STAGE_NAMES[st] || ('Giai đoạn ' + st));
    if (learnerState === 'new') {
      setText('active-stage-count', '180 ngày (A1 → B2)');
    } else if (stageSkipped) {
      setText('active-stage-count', 'Đã vượt chặng (' + stageDone + '/' + stageDays.length + ' ngày)');
    } else if (stageRemaining === 0) {
      setText('active-stage-count', stageDone + ' / ' + stageDays.length + ' ngày · Hoàn thành ' + (STAGE_CEFR[st] || ''));
    } else {
      setText('active-stage-count', stageDone + ' / ' + stageDays.length + ' ngày');
    }

    // One-time DONE_TODAY celebration trigger
    var justCelebratedDay = 0;
    if (learnerState === 'done' && flow.completedTodayDay) {
      try {
        var celVal = sessionStorage.getItem('ela:celebrate');
        if (celVal && Number(celVal) === Number(flow.completedTodayDay)) {
          justCelebratedDay = Number(flow.completedTodayDay);
          sessionStorage.removeItem('ela:celebrate');
        }
      } catch (e) {}
    }
    if (panelEl) {
      panelEl.classList.toggle('is-celebrating', justCelebratedDay > 0);
    }

    var goalMin = DB.getSetting('dailyGoalMinutes') || 20;
    var warmupCap = (DB && DB.WARMUP_CAP) || 6;
    var estMin = d.isExam ? (d.estimatedMinutes || 25) : (d.estimatedMinutes || goalMin);
    var defaultTab = defaultLessonTabForDay(d);
    var resumeTab = learnerState === 'resume' ? computeResumeTab(d, flow.progress) : defaultTab;
    var qWarmup = learnerState === 'warmup' ? DB.getUnifiedReviewQueue({ cap: warmupCap, maxMinutes: 2, today: todayStr }) : null;

    // Element refs
    var numEl = $('today-day-numeral');
    var doneMarkEl = $('today-done-mark');
    var titleEnEl = $('today-title-en');
    var goalEl = $('today-goal');
    var resultLineEl = $('today-result-line');
    var journeyEl = $('today-journey-bar');
    var pathEl = $('today-stage-path');
    var levelChoiceEl = $('today-level-choice');
    var ctaBtn = $('today-start-btn');
    var secLink1 = $('today-sec-link-1');
    var secLink1El = $('today-sec-link-1');
    if (secLink1El) {
      secLink1El.addEventListener('click', function () {
        if (secLink1El.getAttribute('data-skip-warmup') === '1' && typeof DB.markWarmupDone === 'function') {
          DB.markWarmupDone();
        }
      });
    }

    var secBtn1 = $('today-sec-btn-1');
    var skipBtn = $('open-stage-skip-btn');
    var hintEl = $('today-cta-hint');
    var rhythmCard = $('today-rhythm-card');

    if (secBtn1) secBtn1.removeAttribute('data-reset-draft-day');
    if (ctaBtn) {
      ctaBtn.removeAttribute('data-open-skip-modal');
      ctaBtn.classList.remove('is-outline');
    }

    if (learnerState === 'new') {
      if (numEl) numEl.hidden = true;
      if (doneMarkEl) doneMarkEl.hidden = true;
      if (journeyEl) { journeyEl.hidden = false; renderTodayJourneyBar(); }
      if (pathEl) pathEl.hidden = true;
      if (levelChoiceEl) levelChoiceEl.hidden = false;
      if (rhythmCard) rhythmCard.hidden = false;
      if (resultLineEl) resultLineEl.hidden = true;
      if (titleEnEl) { titleEnEl.textContent = ''; titleEnEl.hidden = true; }
      if (goalEl) {
        goalEl.hidden = false;
        goalEl.textContent = 'Mỗi ngày 4 bước gọn gàng: từ vựng hình ảnh, ngữ pháp lõi, hội thoại và thực hành.';
      }
      setText('today-title', 'Nói tiếng Anh tự tin sau 180 ngày, mỗi ngày 20 phút');
      setText('today-meta-line', '1.142 từ vựng lõi · 72 chủ điểm ngữ pháp');

      if (secLink1) secLink1.hidden = true;
      if (secBtn1) secBtn1.hidden = true;
      if (skipBtn) skipBtn.hidden = true;
      if (hintEl) {
        hintEl.hidden = false;
        hintEl.textContent = 'Không cần tài khoản · tiến độ lưu trên máy này';
      }
      syncNewLevelChoiceUI();
    } else if (learnerState === 'done') {
      var doneDayNum = flow.completedTodayDay || d.day;
      var nextDayObj = flow.nextDay || DAYS.find(function (x) { return x.day === doneDayNum + 1; }) || d;
      if (numEl) numEl.hidden = true;
      if (doneMarkEl) doneMarkEl.hidden = false;
      if (journeyEl) journeyEl.hidden = true;
      if (pathEl) {
        pathEl.hidden = false;
        renderTodayStagePath(stageDays, d, nextDayObj, learnerState, doneSet, skippedStages, flow.progress, justCelebratedDay);
      }
      if (levelChoiceEl) levelChoiceEl.hidden = true;
      if (rhythmCard) rhythmCard.hidden = false;
      if (titleEnEl) { titleEnEl.textContent = ''; titleEnEl.hidden = true; }
      if (goalEl) { goalEl.textContent = ''; goalEl.hidden = true; }

      setText('today-title', 'Xong Ngày ' + pad2(doneDayNum));
      setText('today-meta-line', (d.title || '') + ' · Trình độ ' + (d.cefr || 'A1'));

      // Study4-style post-lesson breakdown + weakest skill
      if (resultLineEl) {
        var todayLog = DB.getTodayStudyLog(todayStr);
        var scoreRec = DB.getDayScoresMap()[doneDayNum];
        var minsSpent = Math.max(1, Math.round(todayLog.minutes || d.estimatedMinutes || 15));
        var firstPct = (scoreRec && scoreRec.firstAttemptTotal)
          ? Math.round((scoreRec.firstAttemptScore / scoreRec.firstAttemptTotal) * 100)
          : (scoreRec ? scoreRec.pct : 100);
        var newVocabCount = d.isPractice ? 0 : (d.vocabCount || 0);
        var accByPart = DB.getAccuracyByPart();
        var weakestPart = null;
        ['mc', 'fill', 'build', 'trans', 'review'].forEach(function (pk) {
          var row = accByPart && accByPart[pk];
          if (row && row.total > 0 && row.pct < 95) {
            if (!weakestPart || row.pct < weakestPart.pct) {
              weakestPart = { key: pk, pct: row.pct };
            }
          }
        });
        var breakdownParts = [
          minsSpent + ' phút',
          'đúng ' + firstPct + '% lần đầu'
        ];
        if (newVocabCount > 0) breakdownParts.push(newVocabCount + ' từ mới');
        if (weakestPart) breakdownParts.push((PART_LABELS[weakestPart.key] || weakestPart.key) + ' cần luyện (' + weakestPart.pct + '%)');
        resultLineEl.textContent = breakdownParts.join(' · ');
        resultLineEl.hidden = false;
      }

      var dueMistakes = (flow.dueSummary && flow.dueSummary.dueMistakes) || 0;
      if (ctaBtn) {
        if (dueMistakes > 0) {
          ctaBtn.setAttribute('href', '#/review/srs');
          setText('today-cta-label', 'Ôn lại ' + dueMistakes + ' câu vừa sai · 2 phút');
        } else if (nextDayObj && nextDayObj.day !== doneDayNum) {
          ctaBtn.classList.add('is-outline');
          ctaBtn.setAttribute('href', lessonHref(nextDayObj.day, defaultLessonTabForDay(nextDayObj)));
          setText('today-cta-label', 'Học trước Ngày ' + pad2(nextDayObj.day));
        } else {
          ctaBtn.classList.add('is-outline');
          ctaBtn.setAttribute('href', '#/roadmap');
          setText('today-cta-label', 'Xem trọn lộ trình 180 ngày');
        }
      }
      if (secLink1) {
        secLink1.hidden = false;
        secLink1.setAttribute('href', lessonHref(doneDayNum, defaultTab));
        secLink1.textContent = 'Xem lại bài Ngày ' + pad2(doneDayNum);
      }
      if (secBtn1) secBtn1.hidden = true;
      if (skipBtn) skipBtn.hidden = true;
      if (hintEl) hintEl.hidden = true;
    } else {
      // WARMUP, RESUME, READY
      if (numEl) numEl.hidden = false;
      setText('today-day-num', pad2(d.day));
      if (doneMarkEl) doneMarkEl.hidden = true;
      if (journeyEl) journeyEl.hidden = true;
      if (pathEl) {
        pathEl.hidden = false;
        renderTodayStagePath(stageDays, d, flow.nextDay, learnerState, doneSet, skippedStages, flow.progress, 0);
      }
      if (levelChoiceEl) levelChoiceEl.hidden = true;
      if (rhythmCard) rhythmCard.hidden = false;
      if (resultLineEl) resultLineEl.hidden = true;

      var shownTitle = displayTodayTitle(d);
      setText('today-title', shownTitle);
      var todayTitleEl = $('today-title');
      if (todayTitleEl) {
        if (d.title && d.title !== shownTitle) todayTitleEl.setAttribute('title', d.title);
        else todayTitleEl.removeAttribute('title');
      }
      if (titleEnEl) {
        titleEnEl.textContent = d.titleEn || '';
        titleEnEl.hidden = !d.titleEn;
      }
      if (goalEl) {
        goalEl.hidden = !d.dailyGoal;
        goalEl.textContent = d.dailyGoal || '';
      }

      if (learnerState === 'warmup') {
        var warmupTotal = Math.min(warmupCap, (flow.dueSummary && flow.dueSummary.totalDue) || 0);
        var warmupMeta = 'Ngày ' + pad2(d.day) + ' / ' + TOTAL_DAYS + ' · Trình độ ' + d.cefr + ' · ' + estMin + ' phút';
        if (flow.flags && flow.flags.lapsed) {
          warmupMeta = 'Chào mừng quay lại · ' + warmupMeta;
        }
        setText('today-meta-line', warmupMeta);
        if (ctaBtn) {
          ctaBtn.setAttribute('href', '#/review/srs?warmup=1&next=' + d.day);
          setText('today-cta-label', 'Khởi động ' + warmupTotal + ' thẻ, rồi vào Ngày ' + pad2(d.day));
        }
        if (secLink1) {
          secLink1.hidden = false;
          secLink1.setAttribute('href', lessonHref(d.day, defaultTab));
          secLink1.setAttribute('data-skip-warmup', '1');
          secLink1.textContent = 'Bỏ qua khởi động';
        }
        if (secBtn1) secBtn1.hidden = true;
        if (skipBtn) skipBtn.hidden = true;
        if (hintEl) hintEl.hidden = true;
      } else if (learnerState === 'resume') {
        if (secLink1) secLink1.removeAttribute('data-skip-warmup');
        var stepCfg = STEP_META_LABELS[resumeTab] || STEP_META_LABELS.vocab;
        var stepTitle = stepDisplayName(resumeTab, d);
        var resumeStepNo = d.isExam ? (resumeTab === 'grammar' ? 1 : 2) : stepCfg.no;
        var resumePct = (flow.progress && flow.progress.pct) || 0;
        setText('today-meta-line', 'Bạn đang ở Bước ' + resumeStepNo + ' · ' + stepTitle + (resumePct > 0 ? (' · ' + resumePct + '%') : ''));
        if (ctaBtn) {
          ctaBtn.setAttribute('href', lessonHref(d.day, resumeTab));
          setText('today-cta-label', 'Tiếp tục Bước ' + resumeStepNo + ' · ' + stepTitle);
        }
        if (secLink1) secLink1.hidden = true;
        if (secBtn1) {
          secBtn1.hidden = false;
          secBtn1.textContent = 'Bắt đầu lại bài này';
          secBtn1.setAttribute('data-reset-draft-day', String(d.day));
        }
        if (skipBtn) skipBtn.hidden = true;
        if (hintEl) hintEl.hidden = true;
      } else {
        // READY
        if (secLink1) secLink1.removeAttribute('data-skip-warmup');
        var readyMetaParts = [];
        if (flow.flags && flow.flags.lapsed) {
          readyMetaParts.push('Chào mừng quay lại');
          if (flow.flags.protectedByFreeze) {
            readyMetaParts.push('Khiên đã bảo vệ chuỗi của bạn');
          } else if (flow.flags.freezes > 0) {
            readyMetaParts.push(flow.flags.freezes + ' khiên bảo vệ');
          }
        }
        readyMetaParts.push('Ngày ' + pad2(d.day) + ' / ' + TOTAL_DAYS);
        readyMetaParts.push('Trình độ ' + d.cefr);
        readyMetaParts.push(estMin + ' phút');
        setText('today-meta-line', readyMetaParts.join(' · '));

        if (ctaBtn) {
          ctaBtn.setAttribute('href', lessonHref(d.day, defaultTab));
          setText('today-cta-label', (d.isExam ? 'Vào bài thi Ngày ' : 'Bắt đầu Ngày ') + pad2(d.day) + ' · ' + estMin + ' phút');
        }
        if (secLink1) {
          secLink1.hidden = false;
          secLink1.setAttribute('href', '#/roadmap');
          secLink1.textContent = 'Mục lục 180 ngày';
        }
        if (secBtn1) secBtn1.hidden = true;
        if (skipBtn) skipBtn.hidden = false;
        if (hintEl) hintEl.hidden = true;
      }
    }

    renderTodayStepper(d, flow, learnerState, resumeTab, qWarmup);
    renderRhythmCard(flow, learnerState, learnerState === 'done' && justCelebratedDay > 0);
    renderTodayMediaAndRecall(flow, d, learnerState, qWarmup, flowChanged);
  }

  function initTodayEvents() {
    var levelSeg = $('new-level-seg');
    if (levelSeg) {
      levelSeg.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-start-mode]');
        if (!btn) return;
        newStartMode = btn.getAttribute('data-start-mode') === 'experienced' ? 'experienced' : 'beginner';
        syncNewLevelChoiceUI();
      });
    }

    var startBtn = $('today-start-btn');
    if (startBtn) {
      startBtn.addEventListener('click', function (ev) {
        if (startBtn.getAttribute('data-open-skip-modal') === '1') {
          ev.preventDefault();
          var modal = $('stage-skip-modal');
          if (modal) {
            renderStageSkipModal();
            openModal(modal, startBtn);
          }
        }
      });
    }

    var secLink1El = $('today-sec-link-1');
    if (secLink1El) {
      secLink1El.addEventListener('click', function () {
        if (secLink1El.getAttribute('data-skip-warmup') === '1' && typeof DB.markWarmupDone === 'function') {
          DB.markWarmupDone();
        }
      });
    }

    var secBtn1 = $('today-sec-btn-1');
    if (secBtn1) {
      secBtn1.addEventListener('click', function () {
        var resetDay = parseInt(secBtn1.getAttribute('data-reset-draft-day') || '0', 10);
        if (!resetDay) return;
        if (!window.confirm('Bắt đầu lại bài Ngày ' + pad2(resetDay) + ' từ đầu? Tiến độ nháp hiện tại của bài này sẽ bị xóa.')) return;
        DB.clearDraft(resetDay).then(function () {
          showToast('Đã đặt lại bản nháp Ngày ' + pad2(resetDay) + '.');
          renderToday();
        });
      });
    }

    var revealBtn = $('recall-reveal-btn');
    if (revealBtn) {
      revealBtn.addEventListener('click', function () {
        if (recallState.mode !== 'recall' || !recallState.currentWord) return;
        recallState.revealed = !recallState.revealed;
        renderRecallCardContent({ preservePhoto: true });
      });
    }

    var nextBtn = $('recall-next-btn');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        if (!recallState.pool.length) return;
        recallState.index = (recallState.index + 1) % recallState.pool.length;
        recallState.revealed = false;
        recallState.currentWord = recallState.pool[recallState.index];
        setText('hero-vocab-source', 'Từ của Ngày ' + pad2(recallState.currentWord.day || 1));
        renderRecallCardContent({ preservePhoto: false });
      });
    }

    var hookImg = $('stage-hook-img');
    if (hookImg) {
      hookImg.addEventListener('error', function () {
        hookImg.hidden = true;
      });
    }

    var stepsEl = $('today-session-steps');
    if (stepsEl) {
      stepsEl.addEventListener('error', function (ev) {
        if (ev.target && ev.target.tagName === 'IMG' && ev.target.classList && ev.target.classList.contains('warmup-thumb')) {
          ev.target.hidden = true;
        }
      }, true);
    }

    // Spacebar shortcut on Today tab flips the Recall Card cleanly
    document.addEventListener('keydown', function (ev) {
      if (activeTab !== 'today') return;
      if (ev.key !== ' ' && ev.code !== 'Space') return;
      if (ev.ctrlKey || ev.altKey || ev.metaKey || ev.defaultPrevented) return;
      if (document.querySelector('.modal:not([hidden])') || isMediaDialogOpen() || isAuthDialogOpen()) return;
      if (recallState.mode !== 'recall' || !recallState.currentWord) return;

      var t = ev.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || tag === 'a' || (t && t.isContentEditable)) {
        return;
      }
      var revBtn = $('recall-reveal-btn');
      if (!revBtn || revBtn.hidden) return;
      ev.preventDefault();
      recallState.revealed = !recallState.revealed;
      renderRecallCardContent({ preservePhoto: true });
    });
  }

  /* ---------- Stage Skip Modal ---------- */
  function renderStageSkipModal() {
    var box = $('stage-skip-list');
    if (!box) return;
    var doneSet = new Set(DB.getCompletedDays());
    var skipped = DB.getSkippedStages();

    box.innerHTML = [1, 2, 3, 4, 5, 6].map(function (st) {
      var stDays = DAYS.filter(function (d) { return d.stage === st; });
      var exams = stDays.filter(function (d) { return d.isExam; });
      var milestone = exams.length ? exams[exams.length - 1] : stDays[stDays.length - 1];
      var doneCount = stDays.filter(function (d) { return doneSet.has(d.day); }).length;
      var skipInfo = skipped[st];

      var statusText = '';
      if (skipInfo && skipInfo.passed) {
        statusText = '<span class="meta-success">Đã vượt (' + skipInfo.pct + '%)</span>';
      } else if (stDays.length && doneCount === stDays.length) {
        statusText = '<span class="meta-success">Đã hoàn thành</span>';
      } else {
        statusText = '<span class="meta-text">Xong ' + doneCount + '/' + stDays.length + ' ngày</span>';
      }

      var href = milestone ? lessonHref(milestone.day, 'practice', { skipStage: st }) : '#';
      return '<div class="skip-stage-row">' +
        '<div class="skip-stage-info">' +
          '<p class="sub-heading">' + esc(STAGE_NAMES[st]) + ' · ' + statusText + '</p>' +
          '<p class="field-hint">Bài thi cột mốc ngày ' + (milestone ? pad2(milestone.day) : '00') + ': ' + esc(milestone ? milestone.title : '') + '</p>' +
        '</div>' +
        '<a class="text-link" href="' + esc(href) + '">' + (skipInfo ? 'Thi lại vượt chặng' : 'Thi vượt chặng') + '</a>' +
      '</div>';
    }).join('');
  }

  /* ---------- TAB 2: LỘ TRÌNH (#/roadmap) ---------- */
  function dayMatchesRoadmapFilter(d, doneSet, skippedStages, bookmarkSet, queryNorm) {
    var st = roadmapState.status;
    var isCleared = isDayCleared(d, doneSet, skippedStages);
    if (st === 'incomplete' && isCleared) return false;
    if (st === 'completed' && !isCleared) return false;
    if (st === 'exam' && !d.isExam) return false;
    if (st === 'bookmarked' && !bookmarkSet.has(String(d.day))) return false;

    if (queryNorm) {
      var hay = norm([
        d.title, d.titleEn, d.dailyGoal, d.grammarPoint, d.cefr,
        'day ' + d.day, 'ngay ' + d.day, 'day ' + pad2(d.day)
      ].join(' '));
      var vocabHay = (VOCAB_HAY_BY_DAY && VOCAB_HAY_BY_DAY[d.day]) || '';
      if (hay.indexOf(queryNorm) === -1 && vocabHay.indexOf(queryNorm) === -1) return false;
    }
    return true;
  }

  function renderDayCardHtml(d, todayDayNum, doneSet, skippedStages, bookmarkSet, scoresMap) {
    var isDone = doneSet.has(d.day);
    var isStageSkipped = !!(skippedStages && skippedStages[d.stage] && skippedStages[d.stage].passed);
    var isCleared = isDone || isStageSkipped;
    var isBm = bookmarkSet.has(String(d.day));
    var sc = scoresMap[d.day];
    var scoreStr = sc ? (sc.score + '/' + sc.total) : '';

    var cls = 'day-card day-row-compact' +
      (isCleared ? ' is-done' : '') +
      (d.isPractice ? ' is-practice' : '') +
      (d.isExam ? ' is-exam' : '') +
      (d.day === todayDayNum ? ' is-today' : '');

    var isDebriefDay = !!(d.isPractice && (d.day % 10 === 0));
    var kindLabel = d.isExam
      ? 'Bài thi cột mốc'
      : (isDebriefDay ? 'Chữa đề & Từ khóa' : (d.isPractice ? 'Thực hành SRS' : 'Bài học mới'));

    var practiceReviewLabel = isDebriefDay
      ? ('Học từ khóa Ngày ' + pad2(d.reviewOfDay || (d.day - 1)) + ' · ' + (d.questionCount || 20) + ' câu chữa đề')
      : ('Ôn Ngày ' + pad2(d.reviewOfDay || (d.day - 1)) + ' · ' + (d.questionCount || 20) + ' câu');

    var statusText = isDone
      ? icon('check', 'icon-sm') + ' Hoàn thành'
      : (isStageSkipped
        ? icon('check', 'icon-sm') + ' Đã vượt chặng'
        : (d.isExam ? 'Đề chuẩn ' + ((d.stage <= 4) ? '32' : (d.questionCount || 34)) + ' câu · 25 phút'
          : (d.isPractice ? practiceReviewLabel
            : (d.vocabCount || 0) + ' từ lõi · 14 câu trọng tâm')));

    var goalLineHtml = d.isPractice
      ? (isCleared ? '<span class="day-goal">' + esc(practiceReviewLabel) + '</span>' : '<span class="day-goal"></span>')
      : '<span class="day-goal">' + esc(d.dailyGoal || '') + '</span>';

    var cardHref = d.isExam ? lessonHref(d.day, 'practice') : lessonHref(d.day);
    return '<a class="' + cls + '" href="' + esc(cardHref) + '" data-day="' + d.day + '"' + (d.day === todayDayNum ? ' aria-current="step"' : '') + '>' +
      '<div class="day-card-top">' +
        '<span class="day-card-meta">Ngày ' + pad2(d.day) + ' · ' + esc(kindLabel) + ' · ' + esc(d.cefr) + '</span>' +
        (isBm ? icon('bookmark-fill', 'icon-sm') : '') +
      '</div>' +
      '<span class="day-title">' + esc(d.title) + '</span>' +
      (d.titleEn ? '<span class="day-title-en">' + esc(d.titleEn) + '</span>' : '') +
      goalLineHtml +
      '<div class="day-meta">' +
        '<span class="day-status">' + statusText + '</span>' +
        (scoreStr ? '<span class="day-score" title="Điểm cao nhất">' + esc(scoreStr) + '</span>' : '') +
      '</div>' +
    '</a>';
  }

  function groupStageIntoUnitPairs(daysList) {
    var pairs = [];
    var i = 0;
    while (i < daysList.length) {
      var cur = daysList[i];
      var next = daysList[i + 1];
      if (!cur.isPractice && next && next.isPractice && next.day === cur.day + 1) {
        pairs.push([cur, next]);
        i += 2;
      } else {
        pairs.push([cur]);
        i += 1;
      }
    }
    return pairs;
  }

  function renderRoadmapStageNodes(allInStage, todayDayNum, doneSet, skippedStages) {
    return '<nav class="stage-band-nodes" aria-label="Các ngày trong giai đoạn">' +
      allInStage.map(function (item) {
        var cleared = isDayCleared(item, doneSet, skippedStages);
        var isCur = item.day === todayDayNum;
        var stAttr = isCur ? 'current' : (cleared ? 'done' : (item.isExam ? 'exam' : 'next'));
        var lbl = 'Ngày ' + pad2(item.day) + ': ' + (item.title || '');
        var inner = stAttr === 'done'
          ? icon('check', 'icon-sm') + '<span class="sr-only">' + pad2(item.day) + '</span>'
          : pad2(item.day);
        return '<a class="stage-band-node" href="' + esc(lessonHref(item.day, defaultLessonTabForDay(item))) + '" data-state="' + stAttr + '"' +
          (isCur ? ' aria-current="step"' : '') +
          ' aria-label="' + esc(lbl) + '" title="' + esc(lbl) + '">' + inner + '</a>';
      }).join('') +
    '</nav>';
  }

  function renderStagePairsWithSprints(st, allInStage, visible, todayDayNum, doneSet, skippedStages, bookmarkSet, scoresMap) {
    if (st < 5 || allInStage.length < 30) {
      var pairs = groupStageIntoUnitPairs(visible);
      return '<div class="unit-pairs-grid">' + pairs.map(function (pair) {
        var singleCls = pair.length === 1 ? ' is-single' : '';
        return '<div class="unit-pair' + singleCls + '">' +
          pair.map(function (d) { return renderDayCardHtml(d, todayDayNum, doneSet, skippedStages, bookmarkSet, scoresMap); }).join('') +
        '</div>';
      }).join('') + '</div>';
    }

    var baseDay = st === 5 ? 61 : 121;
    var chunks = [];
    for (var sIdx = 0; sIdx < 6; sIdx++) {
      var sStart = baseDay + sIdx * 10;
      var sEnd = sStart + 9;
      var sprintVisible = visible.filter(function (d) { return d.day >= sStart && d.day <= sEnd; });
      if (!sprintVisible.length) continue;
      var sprintAll = allInStage.filter(function (d) { return d.day >= sStart && d.day <= sEnd; });
      var sprintDone = sprintAll.filter(function (d) { return isDayCleared(d, doneSet, skippedStages); }).length;
      var examDayNum = sStart + 8;
      var debriefDayNum = sStart + 9;
      var sprintPairs = groupStageIntoUnitPairs(sprintVisible);
      var sprintPairsHtml = sprintPairs.map(function (pair) {
        var singleCls = pair.length === 1 ? ' is-single' : '';
        return '<div class="unit-pair' + singleCls + '">' +
          pair.map(function (d) { return renderDayCardHtml(d, todayDayNum, doneSet, skippedStages, bookmarkSet, scoresMap); }).join('') +
        '</div>';
      }).join('');

      chunks.push(
        '<div class="roadmap-sprint-block" data-sprint="' + st + '.' + (sIdx + 1) + '">' +
          '<div class="roadmap-sprint-head">' +
            '<div>' +
              '<strong>Cụm ' + st + '.' + (sIdx + 1) + ' · Ngày ' + pad2(sStart) + '–' + pad2(sEnd) + '</strong>' +
              '<span class="meta-text"> · Thi cột mốc Ngày ' + pad2(examDayNum) + ' &amp; Chữa đề Ngày ' + pad2(debriefDayNum) + '</span>' +
            '</div>' +
            '<span class="meta-text tabular-num">' + sprintDone + '/' + sprintAll.length + ' ngày</span>' +
          '</div>' +
          '<div class="unit-pairs-grid">' + sprintPairsHtml + '</div>' +
        '</div>'
      );
    }
    return chunks.join('');
  }

  function renderRoadmap() {
    var box = $('roadmap-container');
    if (!box || !DAYS.length) return;

    var todayObj = pickTodayDay();
    var todayDayNum = todayObj ? todayObj.day : 1;
    var activeStage = todayObj ? todayObj.stage : 1;

    var doneList = DB.getCompletedDays();
    var doneSet = new Set(doneList);
    var scoresMap = DB.getDayScoresMap();
    var skippedStages = DB.getSkippedStages();
    var bookmarkSet = new Set(
      DB.getAnnotations({ kind: 'day', bookmarkedOnly: true }).map(function (a) { return String(a.refId); })
    );

    var qNorm = norm(roadmapState.q).trim();
    var isFiltering = roadmapState.status !== 'all' || !!qNorm;

    var totalShown = 0;
    var effectiveTotalDone = DAYS.filter(function (d) { return isDayCleared(d, doneSet, skippedStages); }).length;

    // Update 6-Stage Chapter Jump Bar counters & active stage highlight
    var chapterBar = $('roadmap-chapter-bar');
    if (chapterBar) {
      [1, 2, 3, 4, 5, 6].forEach(function (stNum) {
        var stAll = DAYS.filter(function (d) { return d.stage === stNum; });
        var stDone = stAll.filter(function (d) { return isDayCleared(d, doneSet, skippedStages); }).length;
        setText('jump-stage-count-' + stNum, stDone + '/' + stAll.length);
        var btn = chapterBar.querySelector('[data-jump-stage="' + stNum + '"]');
        if (btn) {
          var isAct = stNum === activeStage;
          btn.classList.toggle('is-active', isAct);
          if (isAct) btn.setAttribute('aria-current', 'true');
          else btn.removeAttribute('aria-current');
        }
      });
    }

    var html = [1, 2, 3, 4, 5, 6].map(function (st) {
      var allInStage = DAYS.filter(function (d) { return d.stage === st; });
      var visible = allInStage.filter(function (d) {
        return dayMatchesRoadmapFilter(d, doneSet, skippedStages, bookmarkSet, qNorm);
      });
      if (!visible.length) return '';
      totalShown += visible.length;

      var doneCount = allInStage.filter(function (d) { return doneSet.has(d.day); }).length;
      var first = allInStage[0], last = allInStage[allInStage.length - 1];
      var isSkipped = !!(skippedStages[st] && skippedStages[st].passed);
      var pct = isSkipped ? 100 : (allInStage.length ? Math.round((doneCount / allInStage.length) * 100) : 0);

      var shouldOpen = isFiltering
        ? true
        : (roadmapState.openStages[st] !== undefined ? roadmapState.openStages[st] : (st === activeStage));

      var bodyCardsHtml = renderStagePairsWithSprints(st, allInStage, visible, todayDayNum, doneSet, skippedStages, bookmarkSet, scoresMap);

      var rightLabel = isSkipped
        ? ('Đã vượt (' + doneCount + '/' + allInStage.length + ')')
        : (doneCount + '/' + allInStage.length);

      var immersionNote = st >= 4
        ? ' · Khuyên kết hợp đọc hoặc nghe tiếng Anh tự chọn 15 phút mỗi ngày'
        : '';

      return '<details class="stage-acc stage-group" id="roadmap-stage-' + st + '" data-stage="' + st + '"' + (shouldOpen ? ' open' : '') + '>' +
        '<summary class="stage-acc-summary stage-accordion-head">' +
          '<div class="stage-acc-left">' +
            icon('chevron-down', 'stage-acc-chevron') +
            icon('stage-' + st, 'stage-emblem') +
            '<span class="stage-acc-title">' + esc(STAGE_NAMES[st]) + '</span>' +
            '<span class="meta-text">Ngày ' + (first ? pad2(first.day) : '') + '–' + (last ? pad2(last.day) : '') +
              (isSkipped ? ' · Đã vượt chặng (' + skippedStages[st].pct + '%)' : '') + '</span>' +
          '</div>' +
          '<div class="stage-acc-right">' +
            '<span class="meta-text tabular-num">' + rightLabel + '</span>' +
            '<progress class="meter-bar meter-compact" value="' + pct + '" max="100" aria-label="Tiến độ giai đoạn ' + st + '"></progress>' +
          '</div>' +
        '</summary>' +
        '<div class="stage-acc-body">' +
          renderRoadmapStageNodes(allInStage, todayDayNum, doneSet, skippedStages) +
          '<div class="stage-acc-tools">' +
            '<span class="meta-text" data-prefetch-status="' + st + '">' + visible.length + ' ngày học theo cặp ngày lẻ học mới và ngày chẵn thực hành SRS' + immersionNote + '</span>' +
            '<button class="text-action" type="button" data-prefetch-stage="' + st + '">' +
              icon('image', 'icon-sm') + '<span>Tải trước ảnh giai đoạn ' + st + '</span>' +
            '</button>' +
          '</div>' +
          bodyCardsHtml +
        '</div>' +
      '</details>';
    }).join('');

    box.innerHTML = html;
    var empty = $('roadmap-empty');
    if (empty) empty.hidden = totalShown > 0;

    setText('roadmap-progress-text', effectiveTotalDone + ' / ' + TOTAL_DAYS + ' ngày');
    var bar = $('roadmap-progress-bar');
    if (bar) bar.value = Math.round((effectiveTotalDone / TOTAL_DAYS) * 100);
  }

  function initRoadmap() {
    var chapterBar = $('roadmap-chapter-bar');
    if (chapterBar) {
      chapterBar.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-jump-stage]');
        if (!btn) return;
        var st = parseInt(btn.getAttribute('data-jump-stage'), 10);
        if (!st) return;
        roadmapState.openStages[st] = true;
        each(chapterBar.querySelectorAll('[data-jump-stage]'), function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          if (on) b.setAttribute('aria-current', 'true');
          else b.removeAttribute('aria-current');
        });
        var det = $('roadmap-stage-' + st) || ($('roadmap-container') && $('roadmap-container').querySelector('.stage-acc[data-stage="' + st + '"]'));
        if (!det && roadmapState.status !== 'all') {
          roadmapState.status = 'all';
          var seg = $('roadmap-status-seg');
          if (seg) {
            each(seg.querySelectorAll('[data-roadmap-status]'), function (b) {
              var on = b.getAttribute('data-roadmap-status') === 'all';
              b.classList.toggle('is-active', on);
              b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
          }
          renderRoadmap();
          det = $('roadmap-stage-' + st);
        }
        if (det) {
          det.open = true;
          try { det.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
        }
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (activeTab !== 'roadmap') return;
      if (document.querySelector('.modal:not([hidden])') || isMediaDialogOpen() || isAuthDialogOpen()) return;
      var t = ev.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      var inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable);
      if (((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) || (!inInput && !ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === '/')) {
        var sInp = $('lesson-search');
        if (sInp) {
          ev.preventDefault();
          sInp.focus();
        }
      }
    });

    var statusSeg = $('roadmap-status-seg');
    if (statusSeg) {
      statusSeg.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-roadmap-status]');
        if (!btn) return;
        roadmapState.status = btn.getAttribute('data-roadmap-status') || 'all';
        each(statusSeg.querySelectorAll('[data-roadmap-status]'), function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderRoadmap();
      });
    }

    var searchInp = $('lesson-search');
    if (searchInp) {
      var onSearch = debounce(function () {
        roadmapState.q = searchInp.value || '';
        if (roadmapState.q.trim() && !VOCAB_HAY_BY_DAY) {
          ensureVocabLoaded().then(function () { renderRoadmap(); }).catch(function () { renderRoadmap(); });
        } else {
          renderRoadmap();
        }
      }, 150);
      searchInp.addEventListener('input', onSearch);
    }

    var container = $('roadmap-container');
    if (container) {
      container.addEventListener('toggle', function (ev) {
        var det = ev.target;
        if (!det || !det.classList || !det.classList.contains('stage-acc')) return;
        var st = parseInt(det.getAttribute('data-stage'), 10);
        if (st && roadmapState.status === 'all' && !roadmapState.q.trim()) {
          roadmapState.openStages[st] = !!det.open;
        }
      }, true);

      container.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-prefetch-stage]');
        if (!btn) return;
        var st = parseInt(btn.getAttribute('data-prefetch-stage'), 10);
        var statusEl = container.querySelector('[data-prefetch-status="' + st + '"]');
        btn.disabled = true;
        if (statusEl) statusEl.textContent = 'Đang chuẩn bị tải trước ảnh giai đoạn ' + st + '...';
        DATA.prefetchStageMedia(st).then(function (res) {
          btn.disabled = false;
          if (statusEl) {
            if (res && res.requested > 0) {
              statusEl.textContent = res.swActive
                ? 'Đã gửi tải trước ' + res.requested + ' ảnh minh họa giai đoạn ' + st + ' vào bộ nhớ Offline.'
                : 'Tìm thấy ' + res.requested + ' ảnh giai đoạn ' + st + ' (tự động cache khi Service Worker sẵn sàng).';
            } else {
              statusEl.textContent = 'Giai đoạn ' + st + ' dùng sơ đồ khái niệm nhẹ hoặc chưa có ảnh mới.';
            }
          }
        }).catch(function () {
          btn.disabled = false;
          if (statusEl) statusEl.textContent = 'Không thể tải trước ảnh lúc này. Kiểm tra lại kết nối mạng.';
        });
      });
    }

    var gramModal = $('grammar-dict-modal');
    var openGramBtn = $('open-grammar-dict-btn');
    var closeGramBtn = $('close-grammar-dict-btn');
    if (openGramBtn && gramModal) {
      openGramBtn.addEventListener('click', function () {
        openModal(gramModal, openGramBtn);
        setText('grammar-dict-count', 'Đang tải 72 chủ điểm ngữ pháp...');
        ensureGrammarLoaded().then(renderGrammarDict).catch(function () {
          var list = $('grammar-dict-list');
          if (list) list.innerHTML = '<p class="empty">Không thể tải từ điển ngữ pháp lúc này.</p>';
        });
      });
    }
    if (closeGramBtn && gramModal) {
      closeGramBtn.addEventListener('click', function () { closeModal(gramModal); });
    }
    if (gramModal) {
      each(gramModal.querySelectorAll('[data-close-modal]'), function (el) {
        el.addEventListener('click', function () { closeModal(gramModal); });
      });
    }
    var gSearch = $('grammar-dict-search');
    if (gSearch) {
      gSearch.addEventListener('input', debounce(function () {
        grammarDictState.q = gSearch.value || '';
        renderGrammarDict();
      }, 150));
    }
    var gStage = $('grammar-dict-stage');
    if (gStage) {
      gStage.addEventListener('change', function () {
        grammarDictState.stage = gStage.value || 'all';
        renderGrammarDict();
      });
    }
    var gList = $('grammar-dict-list');
    if (gList) {
      gList.addEventListener('click', function (ev) {
        var sp = closest(ev.target, '[data-speak]');
        if (sp) speakText(sp.getAttribute('data-speak'));
      });
    }
  }

  function renderGrammarDict() {
    var listEl = $('grammar-dict-list');
    if (!listEl || !GRAMMAR_LIST) return;
    var q = norm(grammarDictState.q).trim();
    var st = grammarDictState.stage;

    var filtered = GRAMMAR_LIST.filter(function (g) {
      if (st !== 'all' && String(g.stage) !== st) return false;
      if (q) {
        var exHay = Array.isArray(g.examples)
          ? g.examples.map(function (ex) { return typeof ex === 'string' ? ex : ((ex && ex.en) || '') + ' ' + ((ex && ex.vi) || ''); }).join(' ')
          : '';
        var hay = norm([g.point, g.title, g.titleEn, stripHtml(g.explanation), g.memoryTip || '', exHay, g.cefr, 'day ' + g.day].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    setText('grammar-dict-count', 'Hiển thị ' + filtered.length + ' / ' + GRAMMAR_LIST.length + ' chủ điểm ngữ pháp cốt lõi');
    if (!filtered.length) {
      listEl.innerHTML = '<p class="empty">Không tìm thấy chủ điểm ngữ pháp khớp với từ khóa.</p>';
      return;
    }

    listEl.innerHTML = filtered.map(function (g) {
      var cm = g.commonMistake;
      var examples = Array.isArray(g.examples) ? g.examples : [];
      var examplesHtml = examples.length
        ? '<ul class="grammar-dict-examples">' + examples.map(function (ex) {
            var enRaw = typeof ex === 'string' ? ex : ((ex && ex.en) || '');
            var viStr = (ex && typeof ex === 'object' && ex.vi) ? '<span class="ex-vi">' + esc(ex.vi) + '</span>' : '';
            var enHtml = enRaw.indexOf('<') !== -1 ? DB.sanitizeCurriculumHtml(enRaw) : mdInline(enRaw);
            var spoken = stripHtml(enRaw).trim();
            return '<li>' +
              '<span class="ex-text"><span>' + enHtml + '</span>' + viStr + '</span>' +
              (spoken ? '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(spoken) + '" aria-label="Nghe câu ví dụ">' + icon('speaker', 'icon-sm') + '</button>' : '') +
            '</li>';
          }).join('') + '</ul>'
        : '';
      var tipHtml = g.memoryTip
        ? '<p class="grammar-dict-tip"><strong>Mẹo nhớ:</strong> ' + mdInline(g.memoryTip) + '</p>'
        : '';

      return '<details class="grammar-dict-item">' +
        '<summary class="grammar-dict-summary">' +
          '<span class="meta-text">Ngày ' + pad2(g.day) + ' · ' + esc(g.cefr) + '</span>' +
          '<span>' + esc(stripHtml(g.point)) + '</span>' +
          icon('chevron-down', 'icon-sm grammar-chevron') +
        '</summary>' +
        '<div class="grammar-dict-body">' +
          '<div class="grammar-explanation">' + DB.sanitizeCurriculumHtml(g.explanation || '') + '</div>' +
          examplesHtml +
          (cm ? (
            '<div class="mistake">' +
              '<p class="mistake-row mistake-wrong"><span class="mistake-text">' + mdInline(cm.wrong || '') + '</span></p>' +
              '<p class="mistake-row mistake-right"><span class="mistake-text">' + mdInline(cm.right || '') + '</span></p>' +
              (cm.note ? '<p class="mistake-note">' + mdInline(cm.note) + '</p>' : '') +
            '</div>'
          ) : '') +
          tipHtml +
          '<div><a class="text-link" href="' + esc(lessonHref(g.day, 'grammar')) + '">Mở bài ngày ' + pad2(g.day) + ' →</a></div>' +
        '</div>' +
      '</details>';
    }).join('');
  }

  /* ---------- TAB 3: ÔN TẬP (#/review) ---------- */
  var selectedVaultBox = 0;

  var VAULT_TIER_META = [
    { box: 1, name: 'Mới học', cadence: 'Ôn sau 1 ngày', desc: 'Từ vừa gặp hoặc hay quên, hệ thống nhắc lại sớm nhất.' },
    { box: 2, name: 'Nhớ sơ', cadence: 'Ôn sau 3 ngày', desc: 'Bắt đầu nhận ra nghĩa, cần củng cố thêm vài lượt.' },
    { box: 3, name: 'Ổn định', cadence: 'Ôn sau 7 ngày', desc: 'Đã quen mặt từ và cách đọc trong ngữ cảnh.' },
    { box: 4, name: 'Nhớ vững', cadence: 'Ôn sau 14 ngày', desc: 'Phản xạ nhanh, ít khi bị nhầm lẫn.' },
    { box: 5, name: 'Thuộc sâu', cadence: 'Ôn sau 30+ ngày', desc: 'Đã vào trí nhớ dài hạn, chỉ nhắc định kỳ.' }
  ];

  // Crisp faceted Isometric 3D vector sculptures (multi-plane light/mid/shadow depth, zero SVG gradients, CSP-safe)
  function renderVaultTierArtSvg(boxNum) {
    if (boxNum === 1) {
      return '<svg class="vault-iso-svg" viewBox="0 0 64 64" aria-hidden="true">' +
        '<ellipse cx="32" cy="54" rx="18" ry="5" fill="#0F172A" opacity="0.12"/>' +
        '<polygon points="18,36 32,43 46,36 42,51 32,55 22,51" fill="#C2591A"/>' +
        '<polygon points="18,36 32,43 32,55 22,51" fill="#D97736"/>' +
        '<polygon points="32,43 46,36 42,51 32,55" fill="#9A3E0F"/>' +
        '<polygon points="16,32 32,40 48,32 32,25" fill="#EA8C4B"/>' +
        '<polygon points="16,32 32,40 32,44 16,36" fill="#D97736"/>' +
        '<polygon points="48,32 32,40 32,44 48,36" fill="#A64615"/>' +
        '<ellipse cx="32" cy="32" rx="11" ry="4.5" fill="#5C3A21"/>' +
        '<path d="M32 32 C32 24 32 19 32 16" stroke="#16A34A" stroke-width="2.8" stroke-linecap="round"/>' +
        '<path d="M32 21 C25 18 22 13 24 9 C29 10 32 15 32 21 Z" fill="#4ADE80"/>' +
        '<path d="M32 19 C38 15 42 12 41 8 C36 9 33 13 32 19 Z" fill="#FACC15"/>' +
      '</svg>';
    }
    if (boxNum === 2) {
      return '<svg class="vault-iso-svg" viewBox="0 0 64 64" aria-hidden="true">' +
        '<ellipse cx="32" cy="54" rx="19" ry="5" fill="#0F172A" opacity="0.12"/>' +
        '<polygon points="18,36 32,43 32,55 21,50" fill="#3B82F6"/>' +
        '<polygon points="32,43 46,36 43,50 32,55" fill="#1D4ED8"/>' +
        '<polygon points="16,32 32,40 48,32 32,25" fill="#60A5FA"/>' +
        '<ellipse cx="32" cy="32" rx="11" ry="4.5" fill="#1E3A8A"/>' +
        '<path d="M32 32 L32 15" stroke="#15803D" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M32 24 C22 22 18 15 21 10 C27 11 31 17 32 24 Z" fill="#22C55E"/>' +
        '<path d="M32 22 C42 20 46 13 43 8 C37 9 33 15 32 22 Z" fill="#4ADE80"/>' +
        '<path d="M32 16 C28 11 29 6 32 4 C35 6 36 11 32 16 Z" fill="#86EFAC"/>' +
      '</svg>';
    }
    if (boxNum === 3) {
      return '<svg class="vault-iso-svg" viewBox="0 0 64 64" aria-hidden="true">' +
        '<ellipse cx="32" cy="55" rx="20" ry="5" fill="#0F172A" opacity="0.12"/>' +
        '<polygon points="16,42 32,49 32,55 18,49" fill="#4338CA"/>' +
        '<polygon points="32,49 48,42 46,49 32,55" fill="#312E81"/>' +
        '<polygon points="16,42 32,49 48,42 32,36" fill="#6366F1"/>' +
        '<path d="M32 42 L32 25" stroke="#78350F" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M32 34 L25 27 M32 32 L39 26" stroke="#92400E" stroke-width="2.6" stroke-linecap="round"/>' +
        '<circle cx="24" cy="24" r="9" fill="#16A34A"/>' +
        '<circle cx="40" cy="24" r="8.5" fill="#15803D"/>' +
        '<circle cx="32" cy="16" r="10.5" fill="#22C55E"/>' +
        '<circle cx="29" cy="13" r="4" fill="#86EFAC" opacity="0.65"/>' +
        '<circle cx="39" cy="18" r="2.2" fill="#93C5FD"/>' +
        '<circle cx="24" cy="20" r="2" fill="#BAE6FD"/>' +
      '</svg>';
    }
    if (boxNum === 4) {
      return '<svg class="vault-iso-svg" viewBox="0 0 64 64" aria-hidden="true">' +
        '<ellipse cx="32" cy="55" rx="22" ry="5.5" fill="#0F172A" opacity="0.14"/>' +
        '<polygon points="13,31 32,41 32,54 13,44" fill="#0D9488"/>' +
        '<polygon points="32,41 51,31 51,44 32,54" fill="#115E59"/>' +
        '<polygon points="13,31 32,41 51,31 32,21" fill="#14B8A6"/>' +
        '<polygon points="13,26 32,36 51,26 32,16" fill="#2DD4BF"/>' +
        '<polygon points="13,26 32,36 32,41 13,31" fill="#0F766E"/>' +
        '<polygon points="32,36 51,26 51,31 32,41" fill="#134E4A"/>' +
        '<polygon points="29,34 35,34 35,43 29,43" fill="#F59E0B"/>' +
        '<polygon points="29,34 35,34 32,31" fill="#FDE047"/>' +
        '<polygon points="32,8 39,16 32,24 25,16" fill="#38BDF8"/>' +
        '<polygon points="32,8 39,16 32,16" fill="#BAE6FD"/>' +
      '</svg>';
    }
    return '<svg class="vault-iso-svg" viewBox="0 0 64 64" aria-hidden="true">' +
      '<ellipse cx="32" cy="56" rx="22" ry="5.5" fill="#0F172A" opacity="0.14"/>' +
      '<polygon points="14,41 32,50 32,56 14,47" fill="#059669"/>' +
      '<polygon points="32,50 50,41 50,47 32,56" fill="#065F46"/>' +
      '<polygon points="14,41 32,50 50,41 32,32" fill="#34D399"/>' +
      '<polygon points="16,36 18,17 26,26 32,12 38,26 46,17 48,36 32,42" fill="#F59E0B"/>' +
      '<polygon points="16,36 18,17 26,26 32,12 32,42" fill="#FBBF24"/>' +
      '<polygon points="32,12 38,26 46,17 48,36 32,42" fill="#D97706"/>' +
      '<circle cx="32" cy="11" r="3" fill="#FEF08A"/>' +
      '<circle cx="18" cy="16" r="2.4" fill="#FEF08A"/>' +
      '<circle cx="46" cy="16" r="2.4" fill="#FEF08A"/>' +
      '<polygon points="32,24 36,30 32,36 28,30" fill="#10B981"/>' +
    '</svg>';
  }

  function renderVaultDrawer() {
    var drawer = $('srs-vault-drawer');
    if (!drawer) return;
    if (!selectedVaultBox || selectedVaultBox < 1 || selectedVaultBox > 5) {
      drawer.hidden = true;
      drawer.innerHTML = '';
      return;
    }
    var meta = VAULT_TIER_META[selectedVaultBox - 1];
    var words = (typeof DB.getVocabByBox === 'function') ? DB.getVocabByBox(selectedVaultBox) : [];
    drawer.hidden = false;

    if (!words.length) {
      drawer.innerHTML =
        '<div class="vault-drawer-head">' +
          '<div><strong>Cấp ' + meta.box + ' · ' + esc(meta.name) + '</strong> <span class="meta-text">(' + esc(meta.cadence) + ')</span></div>' +
          '<button type="button" class="text-action" data-vault-close>Đóng</button>' +
        '</div>' +
        '<p class="vault-drawer-empty">' + esc(meta.desc) + ' Hiện chưa có từ nào ở cấp này.</p>';
      return;
    }

    var shown = words.slice(0, 18);
    var todayIso = DB.todayISO ? DB.todayISO() : '';
    drawer.innerHTML =
      '<div class="vault-drawer-head">' +
        '<div><strong>Cấp ' + meta.box + ' · ' + esc(meta.name) + '</strong> <span class="meta-text">(' + words.length + ' từ · ' + esc(meta.cadence) + ')</span></div>' +
        '<button type="button" class="text-action" data-vault-close>Đóng</button>' +
      '</div>' +
      '<p class="vault-drawer-desc">' + esc(meta.desc) + '</p>' +
      '<ul class="vault-word-list">' + shown.map(function (w) {
        var dueTxt = w.dueDate && todayIso && w.dueDate <= todayIso ? 'Đến hạn hôm nay' : (w.dueDate ? ('Ôn ' + w.dueDate.slice(5).replace('-', '/')) : '');
        return '<li class="vault-word-item">' +
          '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(w.word) + '" aria-label="Nghe ' + esc(w.word) + '">' + icon('speaker', 'icon-sm') + '</button>' +
          '<div class="vault-word-copy">' +
            '<span class="vault-word-en">' + esc(w.word) + '</span>' +
            (w.vi ? '<span class="vault-word-vi">' + esc(w.vi) + '</span>' : '') +
          '</div>' +
          (dueTxt ? '<span class="vault-word-due tabular-num">' + esc(dueTxt) + '</span>' : '') +
        '</li>';
      }).join('') + '</ul>' +
      (words.length > shown.length ? '<p class="vault-drawer-more">Và ' + (words.length - shown.length) + ' từ khác trong Kho 1.142 từ lõi.</p>' : '');
  }

  function renderMemoryVault() {
    var barsEl = $('srs-vault-bars');
    if (!barsEl) return;
    var dist = (typeof DB.getVocabBoxDistribution === 'function')
      ? DB.getVocabBoxDistribution()
      : { counts: [0, 0, 0, 0, 0], totalTracked: 0, masteredCount: 0 };
    var counts = Array.isArray(dist.counts) && dist.counts.length === 5 ? dist.counts : [0, 0, 0, 0, 0];
    var totalTracked = dist.totalTracked || 0;
    var masteredCount = dist.masteredCount || 0;
    var coreTotal = (INDEX && INDEX.meta && INDEX.meta.coreVocabCount) || 1142;

    setText('memory-vault-summary', masteredCount + ' đã thuộc · ' + totalTracked + ' / ' + formatDotNumber(coreTotal) + ' đang ôn');

    var maxCount = 1;
    for (var i = 0; i < 5; i++) {
      if (counts[i] > maxCount) maxCount = counts[i];
    }

    barsEl.innerHTML = counts.map(function (cnt, idx) {
      var meta = VAULT_TIER_META[idx];
      var boxNum = meta.box;
      var ratio = cnt > 0 ? Math.max(0.14, Math.min(1, cnt / maxCount)) : 0;
      var isSel = selectedVaultBox === boxNum;
      return '<button type="button" class="vault-tier-card' + (cnt === 0 ? ' is-empty' : '') + (isSel ? ' is-selected' : '') + '" data-box="' + boxNum + '" data-vault-box="' + boxNum + '" aria-pressed="' + (isSel ? 'true' : 'false') + '" title="' + esc('Cấp ' + boxNum + ' (' + meta.name + '): ' + meta.desc) + '">' +
        '<span class="vault-tier-art">' + renderVaultTierArtSvg(boxNum) + '</span>' +
        '<span class="vault-tier-count tabular-num">' + cnt + ' từ</span>' +
        '<span class="vault-tier-name">Cấp ' + boxNum + ' · ' + esc(meta.name) + '</span>' +
        '<span class="vault-tier-cadence">' + esc(meta.cadence) + '</span>' +
        '<span class="vault-mini-track" aria-hidden="true"><i class="vault-mini-fill" data-vault-p="' + ratio.toFixed(3) + '"></i></span>' +
      '</button>';
    }).join('');

    each(barsEl.querySelectorAll('.vault-mini-fill[data-vault-p]'), function (bar) {
      var pVal = bar.getAttribute('data-vault-p');
      if (pVal && bar.style && typeof bar.style.setProperty === 'function') {
        bar.style.setProperty('--p', pVal);
      }
    });

    renderVaultDrawer();
  }

  function syncWarmupBannerUI() {
    var bar = $('srs-warmup-bar');
    if (!bar) return;
    if (!warmupContext.active) {
      bar.hidden = true;
      return;
    }
    var nextNum = warmupContext.nextDay || 1;
    bar.hidden = false;
    setText('srs-warmup-title', 'Khởi động trước Ngày ' + pad2(nextNum));
    var qLen = srsSession.initialTotal || srsSession.queue.length || 0;
    setText('srs-warmup-sub', qLen > 0
      ? ('Ôn nhanh ' + qLen + ' thẻ đến hạn (~2 phút), xong sẽ tự động mở bài Ngày ' + pad2(nextNum) + '.')
      : ('Không còn thẻ đến hạn, bạn có thể vào thẳng bài Ngày ' + pad2(nextNum) + '.'));
    var skipLink = $('srs-warmup-skip');
    if (skipLink) {
      skipLink.setAttribute('href', lessonHref(nextNum, defaultLessonTabForDay(nextNum)));
    }
  }

  function activateReviewSubtab(sub, routeParams) {
    if (VALID_REVIEW_SUBTABS.indexOf(sub) === -1) sub = 'srs';
    routeParams = routeParams || {};
    var prevSub = activeReviewSubtab;
    activeReviewSubtab = sub;
    if (prevSub === 'srs' && sub !== 'srs') {
      syncAndDestroySrsSwipe(true);
      setSyncSessionBusy(false);
      clearWarmupHandoffTimer();
    }
    var bar = $('review-subtabs');
    if (bar) {
      each(bar.querySelectorAll('[data-subtab]'), function (b) {
        var on = b.getAttribute('data-subtab') === sub;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    VALID_REVIEW_SUBTABS.forEach(function (k) {
      var p = $('review-sub-' + k);
      if (p) p.hidden = (k !== sub);
    });

    if (sub === 'srs') {
      var wantsWarmup = routeParams.warmup === '1';
      var nextDayParam = parseInt(routeParams.next, 10);
      var fallbackDayObj = pickTodayDay();
      var resolvedNextDay = (!Number.isNaN(nextDayParam) && nextDayParam >= 1 && nextDayParam <= (TOTAL_DAYS || 180))
        ? nextDayParam
        : ((fallbackDayObj && fallbackDayObj.day) || 1);

      var needsWarmupStart = false;
      var needsRegularReset = false;
      if (wantsWarmup) {
        if (!warmupContext.active || warmupContext.nextDay !== resolvedNextDay || !srsSession.isWarmup) {
          clearWarmupHandoffTimer();
          warmupContext.active = true;
          warmupContext.nextDay = resolvedNextDay;
          warmupContext.cancelled = false;
          needsWarmupStart = true;
        }
      } else if (warmupContext.active) {
        clearWarmupHandoffTimer();
        warmupContext.active = false;
        warmupContext.cancelled = false;
        if (srsSession.isWarmup) needsRegularReset = true;
      }

      syncReviewModeUI();
      renderMemoryVault();
      syncWarmupBannerUI();

      ensureVocabLoaded().then(function () {
        if (needsWarmupStart) {
          startSrsSession({ warmup: true, nextDay: warmupContext.nextDay });
        } else if (needsRegularReset || !srsSession.meta) {
          startSrsSession();
        } else {
          setSyncSessionBusy(srsSession.queue.length > 0 && srsSession.index < srsSession.queue.length);
          renderSrsCard();
        }
        renderMemoryVault();
        syncWarmupBannerUI();
        renderMistakeBankList();
      }).catch(function () {
        if (needsWarmupStart) {
          startSrsSession({ warmup: true, nextDay: warmupContext.nextDay });
        } else if (needsRegularReset || !srsSession.meta) {
          startSrsSession();
        }
        renderMemoryVault();
        syncWarmupBannerUI();
        renderMistakeBankList();
      });
    } else if (sub === 'vocab') {
      ensureVocabLoaded().then(renderVocabBank).catch(function () {
        var el = $('vocab-bank-list');
        if (el) el.innerHTML = '<li class="empty">Không thể tải kho từ vựng.</li>';
      });
    }
  }

  function mapSrsSwipeFallback(params) {
    var api = getSwipeDeck();
    if (api && typeof api.mapSwipe === 'function') return api.mapSwipe(params);
    if (params.dir === 'left') {
      if (!params.lapsedThisSession) return { rating: 1, requeue: true, park: false, shouldLogCard: true };
      if ((params.leftCountThisSession || 0) >= 2) return { rating: null, requeue: false, park: true, shouldLogCard: false };
      return { rating: null, requeue: true, park: false, shouldLogCard: false };
    }
    return params.lapsedThisSession
      ? { rating: 2, requeue: false, park: false, shouldLogCard: false }
      : { rating: 3, requeue: false, park: false, shouldLogCard: true };
  }

  function syncAndDestroySrsSwipe(syncRemaining) {
    if (!srsSwipeCtrl) return;
    var ctrl = srsSwipeCtrl;
    srsSwipeCtrl = null;
    if (syncRemaining && typeof ctrl.flush === 'function') {
      ctrl.flush();
      var st = typeof ctrl.getState === 'function' ? ctrl.getState() : null;
      var remEntries = typeof ctrl.getRemainingEntries === 'function' ? ctrl.getRemainingEntries() : [];
      var runEnd = Math.max(srsSession.index, Math.min(srsSession.queue.length, srsSession.swipeRunEnd || srsSession.index));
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
      srsSession.queue.splice(srsSession.index, runEnd - srsSession.index);
      for (var ri = 0; ri < mappedRem.length; ri++) {
        srsSession.queue.splice(srsSession.index + ri, 0, mappedRem[ri]);
      }
      if (st) {
        srsSession.completed += st.doneCount || 0;
        srsSession.parked = (srsSession.parked || 0) + (st.parkedCount || 0);
      }
      srsSession.swipeRunEnd = srsSession.index + mappedRem.length;
    }
    if (typeof ctrl.destroy === 'function') ctrl.destroy();
  }

  function startSrsSession(opts) {
    opts = opts || {};
    syncAndDestroySrsSwipe(false);
    clearWarmupHandoffTimer();
    var isWarmup = !!opts.warmup;
    var warmupCap = (DB && DB.WARMUP_CAP) || 6;
    var q = isWarmup
      ? DB.getUnifiedReviewQueue({ cap: warmupCap, maxMinutes: 2 })
      : DB.getUnifiedReviewQueue({ cap: 40, catchUp: true });
    var items = q.items.slice();
    srsSession = {
      queue: items,
      index: 0,
      initialTotal: items.length,
      completed: 0,
      parked: 0,
      revealed: false,
      recallFeedback: null,
      typingFeedback: null,
      typingValue: '',
      pendingDecision: null,
      streakBumped: false,
      swipeRunEnd: 0,
      meta: q,
      isSampleDeck: false,
      isWarmup: isWarmup
    };
    setSyncSessionBusy(items.length > 0);
    syncWarmupBannerUI();
    renderSrsCard();
  }

  function startSampleVisualDeck() {
    ensureVocabLoaded().then(function (list) {
      if (!Array.isArray(list) || !list.length) return;
      syncAndDestroySrsSwipe(false);
      var preferred = list.filter(function (v) { return v && (v.img || v.kind === 'diagram'); });
      var pool = preferred.length >= 10 ? preferred : list;
      var sample = pool.slice(0, 10).map(function (v) {
        var srsRec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
        var revCnt = srsRec ? (srsRec.reviewCount || 0) : 0;
        return {
          kind: 'vocab',
          box: srsRec ? (srsRec.box || 1) : 1,
          isIntro: revCnt === 0,
          reviewCount: revCnt,
          record: Object.assign({}, v, { reviewCount: revCnt })
        };
      });
      srsSession = {
        queue: sample,
        index: 0,
        initialTotal: sample.length,
        completed: 0,
        parked: 0,
        revealed: false,
        recallFeedback: null,
        typingFeedback: null,
        typingValue: '',
        pendingDecision: null,
        streakBumped: false,
        swipeRunEnd: 0,
        meta: {
          items: sample,
          totalDue: sample.length,
          estimatedMinutes: 3,
          selectedVocab: sample.length,
          selectedMistakes: 0,
          catchUpActive: false
        },
        isSampleDeck: true
      };
      setSyncSessionBusy(sample.length > 0);
      renderSrsCard();
    });
  }

  function renderMemoryStrengthHtml(box) {
    var level = Math.max(0, Math.min(5, parseInt(box, 10) || 0));
    var segs = '';
    for (var i = 1; i <= 5; i++) {
      segs += '<span class="mem-seg' + (i <= level ? ' is-filled' : '') + '"></span>';
    }
    return '<div class="memory-strength' + (level >= 5 ? ' is-mastered' : '') + '" data-box="' + level + '" role="img" aria-label="Mức độ thuộc: ' + level + ' trên 5">' + segs + '</div>';
  }

  function resolveExpectedMcText(qObj) {
    if (DB && typeof DB.resolveMcExpectedOption === 'function') {
      return DB.resolveMcExpectedOption(qObj);
    }
    return DB.displayAnswer(qObj);
  }

  function renderWordDiffHtml(userStr, acceptedList) {
    if (!DB || typeof DB.wordDiff !== 'function') return '';
    var diff = DB.wordDiff(userStr, acceptedList);
    if (!diff || !diff.tokens || !diff.tokens.length) return '';
    return '<div class="word-diff" aria-label="So sánh từng từ với đáp án đúng">' +
      diff.tokens.map(function (tk) {
        if (tk.kind === 'del') {
          return '<del class="diff-del"><span class="sr-only">Dư hoặc sai: </span>' + esc(tk.text) + '</del>';
        }
        if (tk.kind === 'ins') {
          return '<ins class="diff-ins"><span class="sr-only">Cần thêm: </span>' + esc(tk.text) + '</ins>';
        }
        return '<span>' + esc(tk.text) + '</span>';
      }).join(' ') +
    '</div>';
  }

  function enrichVocabRecord(rec) {
    var hit = (rec.vid && VOCAB_BY_VID[rec.vid]) || VOCAB_BY_WORD[vocabKey(rec.word || rec.en)] || null;
    if (hit) {
      return Object.assign({}, hit, { box: rec.box, dueDate: rec.dueDate, mastered: rec.mastered });
    }
    return {
      vid: rec.vid || rec.word,
      en: rec.word || rec.en || '',
      pos: '',
      ipa: '',
      vi: '',
      example: '',
      day: rec.day || 1,
      cefr: rec.cefr || 'A1',
      box: rec.box || 1
    };
  }

  function renderSrsCard() {
    var stage = $('srs-session-stage');
    if (!stage) return;
    syncAndDestroySrsSwipe(false);
    var meta = srsSession.meta;
    if (!meta) {
      stage.innerHTML = '<p class="empty">Đang chuẩn bị hàng đợi SRS...</p>';
      return;
    }

    var warmupCap = (DB && DB.WARMUP_CAP) || 6;
    var metaText = srsSession.isSampleDeck
      ? 'Đang luyện bộ 10 thẻ từ vựng lõi mẫu. Vuốt trái hoặc phải để đưa vào lịch ôn SRS.'
      : (warmupContext.active
        ? (srsSession.queue.length === 0
          ? 'Không còn thẻ nào đến hạn cho phiên khởi động.'
          : ('Phiên khởi động: ' + srsSession.initialTotal + ' thẻ (tối đa ' + warmupCap + ' thẻ · khoảng ' + Math.max(1, Math.min(2, meta.estimatedMinutes || 2)) + ' phút) trước Ngày ' + pad2(warmupContext.nextDay) + '.'))
        : (meta.totalDue === 0
          ? 'Hôm nay chưa có thẻ nào đến hạn ôn tập.'
          : ('Hàng đợi hôm nay: ' + meta.items.length + ' thẻ (khoảng ' + meta.estimatedMinutes + ' phút · ' + meta.selectedVocab + ' từ vựng, ' + meta.selectedMistakes + ' câu sai).' +
            (meta.catchUpActive ? ' Chế độ bắt kịp đang bật cho ' + meta.totalDue + ' thẻ quá hạn.' : ''))));
    setText('srs-queue-meta', metaText);
    syncWarmupBannerUI();

    if (!srsSession.queue.length) {
      setSyncSessionBusy(false);
      if (warmupContext.active && !warmupContext.cancelled) {
        if (typeof DB.markWarmupDone === 'function') DB.markWarmupDone();
        var emptyNextNum = warmupContext.nextDay || 1;
        var targetEmptyHref = lessonHref(emptyNextNum, defaultLessonTabForDay(emptyNextNum));
        stage.innerHTML = '<article class="srs-card">' +
          '<div class="srs-card-front">' +
            '<h3 class="section-heading">Không còn thẻ khởi động nào đến hạn</h3>' +
            '<p class="meta-success">Đã sẵn sàng vào bài mới.</p>' +
            '<div class="srs-empty-actions">' +
              '<a class="btn btn-primary btn-sm" href="' + esc(targetEmptyHref) + '">Mở Ngày ' + pad2(emptyNextNum) + ' ngay</a>' +
              '<button class="btn btn-ghost btn-sm" type="button" data-warmup-cancel>Ở lại Ôn tập</button>' +
            '</div>' +
          '</div>' +
        '</article>';
        return;
      }
      stage.innerHTML = '<div class="empty">' +
        '<p>Không có thẻ SRS nào đến hạn hôm nay. Bạn có thể học bài mới ở tab Hôm nay hoặc luyện nhanh 10 thẻ từ vựng lõi bằng hình ảnh.</p>' +
        '<div class="srs-empty-actions"><button class="btn btn-primary btn-sm" type="button" data-srs-practice-sample>Luyện nhanh 10 thẻ ảnh</button></div>' +
      '</div>';
      return;
    }

    if (srsSession.index >= srsSession.queue.length) {
      setSyncSessionBusy(false);
      var parkedNum = srsSession.parked || 0;
      var doneSummary = 'Đã ôn xong ' + srsSession.completed + ' thẻ' +
        (parkedNum > 0 ? (' · ' + parkedNum + ' thẻ tạm cất cho ngày mai') : '') + '.';
      if (warmupContext.active && !warmupContext.cancelled) {
        if (typeof DB.markWarmupDone === 'function') DB.markWarmupDone();
        var nextNum = warmupContext.nextDay || 1;
        var nextUrl = lessonHref(nextNum, defaultLessonTabForDay(nextNum));
        stage.innerHTML = '<article class="srs-card">' +
          '<div class="srs-card-front">' +
            '<h3 class="section-heading">Xong khởi động! Đang mở Ngày ' + pad2(nextNum) + '...</h3>' +
            '<p class="meta-success">Hoàn thành khởi động (' + srsSession.completed + ' thẻ).</p>' +
            '<p class="field-hint">' + esc(doneSummary) + ' Tự động chuyển sang bài học sau giây lát.</p>' +
            '<div class="srs-empty-actions">' +
              '<a class="btn btn-primary btn-sm" href="' + esc(nextUrl) + '">Mở Ngày ' + pad2(nextNum) + ' ngay</a>' +
              '<button class="btn btn-ghost btn-sm" type="button" data-warmup-cancel>Ở lại Ôn tập</button>' +
            '</div>' +
          '</div>' +
        '</article>';
        if (!warmupContext.handoffTimer) {
          warmupContext.handoffTimer = setTimeout(function () {
            warmupContext.handoffTimer = null;
            if (warmupContext.active && !warmupContext.cancelled && activeTab === 'review') {
              window.location.href = nextUrl;
            }
          }, 1200);
        }
        return;
      }
      stage.innerHTML = '<article class="srs-card">' +
        '<div class="srs-card-front">' +
          '<h3 class="section-heading">Hoàn thành phiên ôn SRS</h3>' +
          '<p class="meta-success">' + esc(doneSummary) + '</p>' +
          '<p class="field-hint">Các thẻ đã được rải lịch tự động cho các ngày tiếp theo.</p>' +
          '<button class="btn btn-primary btn-sm" type="button" data-srs-restart>Kiểm tra lại hàng đợi</button>' +
        '</div>' +
      '</article>';
      return;
    }

    var item = srsSession.queue[srsSession.index];
    var totalTarget = Math.max(1, srsSession.initialTotal || srsSession.queue.length);
    var pct = Math.min(100, Math.round(((srsSession.completed + (srsSession.parked || 0)) / totalTarget) * 100));

    // Vocab cards in Visual ("Ảnh -> Từ") or Word ("Từ -> Nghĩa") mode use the shared EngSwipeDeck
    if (item.kind === 'vocab' && reviewMode !== 'typing') {
      var swipeApi = getSwipeDeck();
      if (swipeApi) {
        var runEnd = srsSession.index;
        while (runEnd < srsSession.queue.length && srsSession.queue[runEnd] && srsSession.queue[runEnd].kind === 'vocab') {
          runEnd++;
        }
        srsSession.swipeRunEnd = runEnd;
        var afterRunCount = srsSession.queue.length - runEnd;
        var modeTitle = reviewMode === 'word' ? 'Từ → Nghĩa' : 'Ảnh → Từ';

        var batchEntries = srsSession.queue.slice(srsSession.index, runEnd).map(function (it) {
          var metaSwipe = it._swipeMeta || null;
          var vEn = it && it.record ? (it.record.word || it.record.en) : '';
          var freshRec = (DB && typeof DB.getVocabSrsRecord === 'function' && vEn) ? DB.getVocabSrsRecord(vEn) : null;
          var revCnt = freshRec ? (freshRec.reviewCount || 0) : (typeof it.reviewCount === 'number' ? it.reviewCount : 1);
          var isUnseenIntro = !!(it.isIntro || revCnt === 0);
          return {
            __swipeEntry: true,
            card: Object.assign({}, it, { reviewCount: revCnt, isIntro: isUnseenIntro }),
            id: it.id || (it.record && (it.record.vid || it.record.word || it.record.en)) || '',
            isNewWord: isUnseenIntro,
            box: (freshRec && typeof freshRec.box === 'number') ? freshRec.box : (it.box || 1),
            lapsedThisSession: !!(metaSwipe && metaSwipe.lapsedThisSession),
            leftCountThisSession: (metaSwipe && metaSwipe.leftCountThisSession) || 0,
            requeuedCount: (metaSwipe && metaSwipe.requeuedCount) || 0,
            cardLogged: !!(metaSwipe && metaSwipe.cardLogged)
          };
        });

        stage.innerHTML = '<div class="srs-swipe-mount"></div>';
        var mountEl = stage.querySelector('.srs-swipe-mount');

        srsSwipeCtrl = swipeApi.createController({
          container: mountEl,
          items: batchEntries,
          isIntro: false,
          autoAudio: false,
          isNewWord: function (it) { return !!(it && (it.isIntro || it.reviewCount === 0)); },
          getBox: function (it) {
            var vEn = it && it.record ? (it.record.word || it.record.en) : '';
            var rec = (DB && typeof DB.getVocabSrsRecord === 'function' && vEn) ? DB.getVocabSrsRecord(vEn) : null;
            return (rec && typeof rec.box === 'number') ? rec.box : ((it && it.box) || 1);
          },
          getSpeakText: function (it) {
            var v = enrichVocabRecord(it.record);
            return v.en || '';
          },
          shouldAutoSpeakFront: function (it, entry) {
            return !!(entry && entry.isNewWord && entry.requeuedCount === 0);
          },
          speak: speakText,
          renderProgress: function (st) {
            var remAll = st.remaining + afterRunCount;
            var doneAll = srsSession.completed + st.doneCount;
            var parkedAll = (srsSession.parked || 0) + st.parkedCount;
            return 'Còn ' + remAll + ' thẻ · Đã nhớ ' + doneAll +
              (parkedAll > 0 ? (' · Tạm cất ' + parkedAll) : '') +
              ' · ' + modeTitle;
          },
          renderFront: function (it, entry, ctx) {
            var v = enrichVocabRecord(it.record);
            var freshRec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
            var cardBox = (freshRec && typeof freshRec.box === 'number') ? freshRec.box : (it.box || v.box || 1);
            var isIntroFace = !!((ctx && ctx.isIntroCard) || (entry && entry.isNewWord) || it.isIntro || it.reviewCount === 0 || (freshRec && (freshRec.reviewCount || 0) === 0));
            var metaParts = [];
            if (v.pos) metaParts.push(v.pos);
            if (v.ipa) metaParts.push(v.ipa);
            var detailMetaLine = metaParts.join(' · ');

            var head = '<div class="srs-card-head">' +
              '<span class="meta-text">Ngày ' + pad2(v.day) + ' · Trình độ ' + esc(v.cefr) + (isIntroFace ? ' · Làm quen mới' : (' · Hộp ' + cardBox)) + '</span>' +
              renderMemoryStrengthHtml(isIntroFace ? 0 : cardBox) +
            '</div>';

            if (isIntroFace) {
              var vidIntro = vidOf(v);
              return head +
                '<div class="srs-card-front is-split-face">' +
                  renderVocabMediaHtml(v, { eager: true }) +
                  '<div class="swipe-face-copy">' +
                    '<p class="srs-word">' + esc(v.en) + '</p>' +
                    (detailMetaLine ? '<p class="meta-line">' + esc(detailMetaLine) + '</p>' : '') +
                    (v.vi ? '<p class="srs-vi">' + esc(v.vi) + '</p>' : '') +
                    (v.example ? '<p class="vocab-example">"' + esc(v.example) + '"</p>' : '') +
                    '<div class="swipe-face-actions">' +
                      '<button class="text-action" type="button" data-speak="' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe phát âm</span></button>' +
                      (vidIntro ? '<button class="text-action" type="button" data-change-media="' + esc(vidIntro) + '">' + icon('image', 'icon-sm') + '<span>Đổi ảnh</span></button>' : '') +
                    '</div>' +
                  '</div>' +
                '</div>';
            }

            if (reviewMode === 'word') {
              return head +
                '<div class="srs-card-front">' +
                  '<p class="srs-word">' + esc(v.en) + '</p>' +
                  (detailMetaLine ? '<p class="meta-line">' + esc(detailMetaLine) + '</p>' : '') +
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
            var metaParts = [];
            if (v.pos) metaParts.push(v.pos);
            if (v.ipa) metaParts.push(v.ipa);
            var detailMetaLine = metaParts.join(' · ');

            if (reviewMode === 'word') {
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
              (detailMetaLine ? '<p class="meta-line">' + esc(detailMetaLine) + '</p>' : '') +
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
            if (decision && decision.park) {
              showToast('Đã tạm cất từ này cho ngày mai.');
            }
          },
          onCommit: function (it, decision) {
            if (decision && decision.rating != null) {
              suppressSrsRerender = true;
              try {
                var v = enrichVocabRecord(it.record);
                DB.reviewVocabCard(v, decision.rating, {
                  skipCardLog: !decision.shouldLogCard
                });
              } finally {
                suppressSrsRerender = false;
              }
              renderTopbarMeta();
              renderMemoryVault();
            }
          },
          onComplete: function (summary) {
            srsSwipeCtrl = null;
            srsSession.completed += (summary && summary.doneCount) || 0;
            srsSession.parked = (srsSession.parked || 0) + ((summary && summary.parkedCount) || 0);
            srsSession.index = runEnd;
            srsSession.revealed = false;
            srsSession.recallFeedback = null;
            srsSession.typingFeedback = null;
            srsSession.pendingDecision = null;
            if (srsSession.index >= srsSession.queue.length) {
              setSyncSessionBusy(false);
              if (srsSession.completed > 0 && !srsSession.streakBumped) {
                srsSession.streakBumped = true;
                DB.bumpStreak('srs');
              }
              var syncApi = getSync();
              if (syncApi && typeof syncApi.syncSoon === 'function') {
                try { syncApi.syncSoon(); } catch (e) {}
              }
            }
            renderTopbarMeta();
            renderMemoryVault();
            renderSrsCard();
            renderMistakeBankList();
          },
          isActive: function () {
            if (activeTab !== 'review' || activeReviewSubtab !== 'srs') return false;
            if (document.querySelector('.modal:not([hidden])') || isMediaDialogOpen() || isAuthDialogOpen()) return false;
            return true;
          }
        });
        return;
      }
    }

    if (item.kind === 'vocab') {
      // Typing mode ("Nghe -> Gõ từ"): auto-graded via vocabMatches -> single "Tiếp tục" button
      var v = enrichVocabRecord(item.record);
      var freshRec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
      var cardBox = (freshRec && typeof freshRec.box === 'number') ? freshRec.box : (item.box || v.box || 1);
      var metaParts = [];
      if (v.pos) metaParts.push(v.pos);
      if (v.ipa) metaParts.push(v.ipa);
      var detailMetaLine = metaParts.join(' · ');
      var typingVisualBack = renderVocabMediaHtml(v, { eager: true });
      var clueLine = [v.vi, v.pos].filter(Boolean).join(' · ');

      var frontHtml =
        '<button class="btn btn-ghost btn-sm" type="button" data-speak="' + esc(v.en) + '">' +
          icon('speaker', 'icon-sm') + '<span>Nghe phát âm</span>' +
        '</button>' +
        (clueLine ? '<p class="srs-vi">' + esc(clueLine) + '</p>' : '') +
        (!srsSession.revealed ? (
          '<div class="srs-typing-wrap">' +
            '<input type="text" class="srs-typing-input" id="srs-typing-input" value="' + esc(srsSession.typingValue || '') + '" placeholder="Nghe và gõ từ tiếng Anh..." autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Gõ từ tiếng Anh bạn nghe được">' +
            '<button type="button" class="btn btn-primary btn-sm" data-srs-check-typing>Kiểm tra</button>' +
            '<button type="button" class="text-action" data-srs-reveal>Xem đáp án</button>' +
          '</div>'
        ) : '');

      var backHtml =
        (srsSession.typingFeedback ? '<p class="srs-recall-fb ' + (srsSession.typingFeedback.ok ? 'is-ok' : 'is-bad') + '">' + esc(srsSession.typingFeedback.text) + '</p>' : '') +
        (srsSession.typingFeedback && srsSession.typingFeedback.diffHtml ? srsSession.typingFeedback.diffHtml : '') +
        typingVisualBack +
        '<p class="srs-word">' + esc(v.en) + '</p>' +
        (detailMetaLine ? '<p class="meta-line">' + esc(detailMetaLine) + '</p>' : '') +
        (v.example ? '<p class="vocab-example">"' + esc(v.example) + '"</p>' : '') +
        '<div class="q-action-row">' +
          '<button type="button" class="btn btn-primary btn-sm" data-srs-continue>Tiếp tục</button>' +
        '</div>';

      stage.innerHTML =
        '<div class="srs-progress-row">' +
          '<span>Đã xong ' + srsSession.completed + ' / ' + totalTarget + ' thẻ · Nghe → Gõ từ</span>' +
          '<progress class="meter-bar meter-compact" value="' + pct + '" max="100"></progress>' +
        '</div>' +
        '<article class="srs-card">' +
          '<div class="srs-card-head">' +
            '<span class="meta-text">Ngày ' + pad2(v.day) + ' · Trình độ ' + esc(v.cefr) + ' · Hộp ' + cardBox + '</span>' +
            renderMemoryStrengthHtml(cardBox) +
          '</div>' +
          '<div class="srs-card-front">' + frontHtml + '</div>' +
          (srsSession.revealed ? '<div class="srs-card-back">' + backHtml + '</div>' : '') +
        '</article>' +
        '<p class="kbd-hint"><span><kbd>Enter</kbd> kiểm tra hoặc tiếp tục</span><span><kbd>R</kbd> nghe phát âm</span></p>';

      if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
        VISUAL.attachImageFallbackHandler(stage);
      }
      if (!srsSession.revealed) {
        var typingEl = $('srs-typing-input');
        if (typingEl && typingEl.focus) {
          try { typingEl.focus({ preventScroll: true }); } catch (e) {}
        }
      }
      return;
    }

    // Mistake Card inside Unified SRS Queue: strictly non-swipeable, check -> wordDiff -> single "Tiếp tục" button
    var m = item.record;
    var mBox = m.box || 1;
    var isMc = m.part === 'mc' && Array.isArray(m.options) && m.options.length > 0;
    var qObjForDisplay = { sentence: m.prompt, answer: m.answer, options: m.options };
    var expectedStd = isMc ? resolveExpectedMcText(qObjForDisplay) : DB.displayAnswer(qObjForDisplay);
    var answerArea = isMc
      ? '<div class="mistake-options" role="radiogroup" aria-label="Chọn đáp án">' +
          m.options.map(function (opt) {
            return '<label class="opt"><input type="radio" name="srs-mk-opt" value="' + esc(opt) + '"><span>' + esc(opt) + '</span></label>';
          }).join('') +
        '</div>'
      : '<input type="text" class="input" id="srs-mk-input" placeholder="Nhập lại câu trả lời đúng..." autocomplete="off" autocapitalize="off" spellcheck="false">';

    stage.innerHTML =
      '<div class="srs-progress-row">' +
        '<span>Đã xong ' + srsSession.completed + ' / ' + totalTarget + ' thẻ · Câu sai cần ôn</span>' +
        '<progress class="meter-bar meter-compact" value="' + pct + '" max="100"></progress>' +
      '</div>' +
      '<article class="srs-card srs-card--mistake" data-card-kind="mistake">' +
        '<div class="srs-card-head">' +
          '<span class="meta-text">Ngày ' + pad2(m.day) + ' · ' + esc(m.cefr) + ' · ' + esc(PART_LABELS[m.part] || m.part) + ' · Hộp ' + mBox + '</span>' +
          renderMemoryStrengthHtml(mBox) +
          '<a class="text-link" href="' + esc(lessonHref(m.day, 'practice')) + '">Mở ngày ' + pad2(m.day) + ' →</a>' +
        '</div>' +
        '<p class="mistake-prompt">' + esc(m.prompt) + '</p>' +
        (!srsSession.revealed ? (
          '<div class="mistake-form">' +
            answerArea +
            '<div class="q-action-row">' +
              '<button type="button" class="btn btn-primary btn-sm" data-srs-check-mistake>Kiểm tra đáp án</button>' +
              '<button type="button" class="text-action" data-srs-reveal>Xem đáp án</button>' +
            '</div>' +
          '</div>'
        ) : (
          '<div class="srs-card-back">' +
            (srsSession.recallFeedback ? '<p class="srs-recall-fb ' + (srsSession.recallFeedback.ok ? 'is-ok' : 'is-bad') + '">' + esc(srsSession.recallFeedback.text) + '</p>' : '') +
            (srsSession.recallFeedback && srsSession.recallFeedback.diffHtml ? srsSession.recallFeedback.diffHtml : '') +
            '<p class="mistake-sub">Đáp án chuẩn: <strong>' + esc(expectedStd) + '</strong></p>' +
            (m.hint ? '<p class="mistake-note">Gợi ý: ' + esc(m.hint) + '</p>' : '') +
            '<div class="q-action-row">' +
              '<button type="button" class="btn btn-primary btn-sm" data-srs-continue>Tiếp tục</button>' +
            '</div>' +
          '</div>'
        )) +
      '</article>' +
      '<p class="kbd-hint"><span><kbd>Enter</kbd> kiểm tra hoặc tiếp tục</span></p>';
  }

  function gradeAndRecordSrsNonSwipeItem(item, ok) {
    if (!item._swipeMeta) {
      item._swipeMeta = { lapsedThisSession: false, leftCountThisSession: 0, requeuedCount: 0, cardLogged: false };
    }
    var meta = item._swipeMeta;
    var decision = mapSrsSwipeFallback({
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
      suppressSrsRerender = true;
      try {
        if (item.kind === 'vocab') {
          var v = enrichVocabRecord(item.record);
          var resV = DB.reviewVocabCard(v, decision.rating, { skipCardLog: skipLog });
          if (resV && resV.card) {
            item.box = resV.card.box;
            item.record = Object.assign({}, item.record, resV.card);
          }
        } else {
          var resM = DB.reviewMistakeCard(item.id, decision.rating, { asRating: true, skipCardLog: skipLog });
          if (resM && resM.mistake) {
            item.box = resM.mistake.box;
            item.record = resM.mistake;
          }
        }
      } finally {
        suppressSrsRerender = false;
      }
      renderTopbarMeta();
      renderMemoryVault();
      renderMistakeBankList();
    }
    return decision;
  }

  function advanceSrsNonSwipeCard() {
    var item = srsSession.queue[srsSession.index];
    if (!item) return;
    var decision = srsSession.pendingDecision || { rating: 3, requeue: false, park: false };
    var maxLen = (srsSession.initialTotal || 10) + 25;

    if (decision.park) {
      srsSession.parked = (srsSession.parked || 0) + 1;
      showToast('Đã tạm cất thẻ này cho ngày mai.');
    } else if (decision.requeue && srsSession.queue.length < maxLen) {
      var remAfter = srsSession.queue.length - (srsSession.index + 1);
      var offset = Math.min(remAfter, 3 + (((item._swipeMeta && item._swipeMeta.leftCountThisSession) || 1) % 3));
      srsSession.queue.splice(srsSession.index + 1 + offset, 0, item);
    } else {
      srsSession.completed++;
    }
    srsSession.index++;
    srsSession.revealed = false;
    srsSession.recallFeedback = null;
    srsSession.typingFeedback = null;
    srsSession.typingValue = '';
    srsSession.pendingDecision = null;

    var finished = srsSession.index >= srsSession.queue.length;
    if (finished) {
      setSyncSessionBusy(false);
      if (srsSession.completed > 0 && !srsSession.streakBumped) {
        srsSession.streakBumped = true;
        DB.bumpStreak('srs');
      }
      var syncApi = getSync();
      if (syncApi && typeof syncApi.syncSoon === 'function') {
        try { syncApi.syncSoon(); } catch (e) {}
      }
    }
    renderTopbarMeta();
    renderMemoryVault();
    renderSrsCard();
    renderMistakeBankList();

    if (!finished && reviewMode === 'typing') {
      var nextItem = srsSession.queue[srsSession.index];
      if (nextItem && nextItem.kind === 'vocab') {
        var nextV = enrichVocabRecord(nextItem.record);
        if (nextV && nextV.en) speakText(nextV.en);
      }
    }
  }

  function checkSrsTypingCard(forceRevealMiss) {
    var vItem = srsSession.queue[srsSession.index];
    if (!vItem || vItem.kind !== 'vocab' || srsSession.revealed) return;
    var v = enrichVocabRecord(vItem.record);
    var inp = $('srs-typing-input');
    var val = forceRevealMiss ? '' : (inp ? (inp.value || '').trim() : '');
    srsSession.typingValue = val;
    if (!forceRevealMiss && !val) {
      if (inp) inp.focus();
      showToast('Vui lòng gõ từ bạn nghe được hoặc bấm Xem đáp án.');
      return;
    }
    var matchRes = forceRevealMiss
      ? { ok: false, exact: false, distance: 99 }
      : ((DB && typeof DB.vocabMatches === 'function')
        ? DB.vocabMatches(val, v.en)
        : { ok: DB.normalizeAnswer(val) === DB.normalizeAnswer(v.en), exact: DB.normalizeAnswer(val) === DB.normalizeAnswer(v.en), distance: 0 });

    var fbText = '';
    var diffHtml = '';
    if (matchRes.ok && matchRes.exact) {
      fbText = 'Chính xác. Đã nâng cấp ghi nhớ.';
    } else if (matchRes.ok) {
      fbText = 'Gần chính xác (lệch 1 ký tự chính tả). Đã ghi nhận nhớ.';
      diffHtml = renderWordDiffHtml(val, [v.en]);
    } else if (forceRevealMiss) {
      fbText = 'Xem lại đáp án bên dưới, thẻ sẽ được hỏi lại.';
    } else {
      fbText = 'Chưa chính xác. Xem so sánh bên dưới, thẻ sẽ được hỏi lại.';
      diffHtml = renderWordDiffHtml(val, [v.en]);
    }

    var decision = gradeAndRecordSrsNonSwipeItem(vItem, !!matchRes.ok);
    srsSession.revealed = true;
    srsSession.pendingDecision = decision;
    srsSession.typingFeedback = {
      ok: !!matchRes.ok,
      exact: !!matchRes.exact,
      text: fbText,
      diffHtml: diffHtml
    };
    renderSrsCard();
    var contBtn = $('srs-session-stage') && $('srs-session-stage').querySelector('[data-srs-continue]');
    if (contBtn && typeof contBtn.focus === 'function') {
      try { contBtn.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function checkSrsMistakeCard(forceRevealMiss) {
    var stage = $('srs-session-stage');
    var mItem = srsSession.queue[srsSession.index];
    if (!stage || !mItem || mItem.kind !== 'mistake' || srsSession.revealed) return;
    var m = mItem.record;
    var val = '';
    if (!forceRevealMiss) {
      var tInp = $('srs-mk-input');
      if (tInp) val = tInp.value || '';
      else {
        var rad = stage.querySelector('input[name="srs-mk-opt"]:checked');
        val = rad ? rad.value : '';
      }
    }
    var qObj = { sentence: m.prompt, answer: m.answer, options: m.options };
    var expectedMc = m.part === 'mc' ? resolveExpectedMcText(qObj) : '';
    var isOk = !forceRevealMiss && (m.part === 'mc'
      ? (val !== '' && (val === expectedMc || DB.normalizeAnswer(val) === DB.normalizeAnswer(expectedMc)))
      : DB.textMatches(val, qObj));

    var decision = gradeAndRecordSrsNonSwipeItem(mItem, isOk);
    srsSession.revealed = true;
    srsSession.pendingDecision = decision;
    srsSession.recallFeedback = {
      ok: isOk,
      text: isOk
        ? 'Chính xác. Đã nâng cấp ghi nhớ.'
        : (forceRevealMiss ? 'Xem lại đáp án chuẩn bên dưới.' : 'Chưa đúng. Xem đối chiếu bên dưới.'),
      diffHtml: (!isOk && m.part !== 'mc' && val.trim()) ? renderWordDiffHtml(val, DB.acceptedAnswers(qObj)) : ''
    };
    renderSrsCard();
    var contBtn = stage.querySelector('[data-srs-continue]');
    if (contBtn && typeof contBtn.focus === 'function') {
      try { contBtn.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function initSrsEvents() {
    var subtabs = $('review-subtabs');
    if (subtabs) {
      subtabs.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-subtab]');
        if (!b) return;
        var nextSub = b.getAttribute('data-subtab');
        if (VALID_REVIEW_SUBTABS.indexOf(nextSub) === -1) nextSub = 'srs';
        var targetHash = '#/review/' + nextSub;
        if (location.hash !== targetHash) {
          location.hash = targetHash;
        } else {
          activateReviewSubtab(nextSub);
        }
      });
    }

    var modeSeg = $('srs-review-mode-seg');
    if (modeSeg) {
      modeSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-review-mode]');
        if (!b) return;
        var nextMode = b.getAttribute('data-review-mode');
        syncAndDestroySrsSwipe(true);
        saveReviewMode(nextMode);
        DB.setSetting('flashcardVisualClue', nextMode === 'visual');
        srsSession.revealed = false;
        srsSession.typingFeedback = null;
        srsSession.typingValue = '';
        srsSession.pendingDecision = null;
        renderSrsCard();
        if (nextMode === 'typing' && srsSession.queue.length > 0 && srsSession.index < srsSession.queue.length) {
          var cur = srsSession.queue[srsSession.index];
          if (cur && cur.kind === 'vocab') {
            var cv = enrichVocabRecord(cur.record);
            if (cv && cv.en) speakText(cv.en);
          }
        }
      });
    }

    var vaultCard = $('srs-memory-vault');
    if (vaultCard) {
      vaultCard.addEventListener('click', function (ev) {
        var boxBtn = closest(ev.target, '[data-vault-box]');
        if (boxBtn) {
          var bn = parseInt(boxBtn.getAttribute('data-vault-box'), 10) || 0;
          selectedVaultBox = (selectedVaultBox === bn) ? 0 : bn;
          renderMemoryVault();
          return;
        }
        if (closest(ev.target, '[data-vault-close]')) {
          selectedVaultBox = 0;
          renderMemoryVault();
          return;
        }
        var spk = closest(ev.target, '[data-speak]');
        if (spk) {
          speakText(spk.getAttribute('data-speak') || '');
        }
      });
    }

    var warmupSkipBtn = $('srs-warmup-skip');
    if (warmupSkipBtn) {
      warmupSkipBtn.addEventListener('click', function () {
        if (typeof DB.markWarmupDone === 'function') DB.markWarmupDone();
      });
    }

    var refreshBtn = $('srs-refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        if (warmupContext.active) {
          startSrsSession({ warmup: true, nextDay: warmupContext.nextDay });
        } else {
          startSrsSession();
        }
        renderMemoryVault();
      });
    }

    var stage = $('srs-session-stage');
    if (stage) {
      stage.addEventListener('click', function (ev) {
        var sp = closest(ev.target, '[data-speak]');
        if (sp) { speakText(sp.getAttribute('data-speak')); return; }

        var cm = closest(ev.target, '[data-change-media]');
        if (cm) {
          var cmVid = cm.getAttribute('data-change-media');
          ensureVocabLoaded().then(function () {
            var vObj = (cmVid && VOCAB_BY_VID[cmVid]) || (cmVid && VOCAB_BY_WORD[cmVid]);
            if (vObj) openMediaDialogForVocab(vObj, cm);
          });
          return;
        }

        if (closest(ev.target, '[data-warmup-cancel]')) {
          clearWarmupHandoffTimer();
          warmupContext.cancelled = true;
          warmupContext.active = false;
          srsSession.isWarmup = false;
          syncWarmupBannerUI();
          if (location.hash.indexOf('warmup=1') !== -1) {
            try { history.replaceState(null, '', '#/review/srs'); } catch (e) {}
          }
          renderSrsCard();
          return;
        }

        if (closest(ev.target, '[data-srs-practice-sample]')) { startSampleVisualDeck(); return; }
        if (closest(ev.target, '[data-srs-restart]')) { startSrsSession(); renderMemoryVault(); return; }

        if (closest(ev.target, '[data-srs-check-typing]')) {
          checkSrsTypingCard(false);
          return;
        }

        if (closest(ev.target, '[data-srs-reveal]')) {
          var curItem = srsSession.queue[srsSession.index];
          if (curItem && curItem.kind === 'mistake') {
            checkSrsMistakeCard(true);
          } else if (curItem && curItem.kind === 'vocab') {
            checkSrsTypingCard(true);
          }
          return;
        }

        if (closest(ev.target, '[data-srs-check-mistake]')) {
          checkSrsMistakeCard(false);
          return;
        }

        if (closest(ev.target, '[data-srs-continue]')) {
          advanceSrsNonSwipeCard();
        }
      });

      stage.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && ev.target && ev.target.id === 'srs-mk-input') {
          ev.preventDefault();
          checkSrsMistakeCard(false);
          return;
        }
        if (ev.key === 'Enter' && ev.target && ev.target.id === 'srs-typing-input') {
          ev.preventDefault();
          checkSrsTypingCard(false);
        }
      });
    }

    // Non-swipe SRS keyboard shortcuts (mistake cards & typing mode only; swipe vocab cards are handled by EngSwipeDeck)
    // Arrow keys are strictly disabled on mistake cards and typing inputs.
    document.addEventListener('keydown', function (ev) {
      if (activeTab !== 'review' || activeReviewSubtab !== 'srs') return;
      if (srsSwipeCtrl) return;
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if (document.querySelector('.modal:not([hidden])') || isMediaDialogOpen() || isAuthDialogOpen()) return;
      if (!srsSession.queue.length || srsSession.index >= srsSession.queue.length) return;

      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
      var isField = tag === 'input' || tag === 'textarea' || tag === 'select' || (ev.target && ev.target.isContentEditable);
      if (isField) return;

      var cur = srsSession.queue[srsSession.index];
      if (!cur) return;

      if ((ev.key === 'r' || ev.key === 'R') && cur.kind === 'vocab') {
        ev.preventDefault();
        var cv = enrichVocabRecord(cur.record);
        if (cv && cv.en) speakText(cv.en);
        return;
      }

      if (ev.key === 'Enter' && srsSession.revealed && tag !== 'button' && tag !== 'a') {
        ev.preventDefault();
        advanceSrsNonSwipeCard();
      }
    });
  }

  /* ---------- Detailed Mistake Bank List (P0-4 Persistent Inline Feedback) ---------- */
  function renderMistakeBankList() {
    var list = $('mistake-list');
    var all = DB.getMistakes();
    setText('mistake-summary-count', String(all.length));
    if (!list) return;

    var now = Date.now();
    var todayStr = DB.dateKey();
    var q = norm(mistakeState.q).trim();
    var items = all.filter(function (m) {
      var f = mistakeState.filter;
      var inlineEntry = mistakeInlineState.get(m.id);
      var keepResolvedBriefly = !!(inlineEntry && inlineEntry.ok && inlineEntry.keepUntil > now);
      if (f === 'unresolved' && m.resolved && !keepResolvedBriefly) return false;
      if (f === 'due' && !keepResolvedBriefly && (m.resolved || (m.dueDate || '9999-99-99') > todayStr)) return false;
      if (f === 'resolved' && !m.resolved) return false;
      if (q) {
        var hay = norm([m.prompt, m.answer, m.hint, m.cefr, 'day ' + m.day].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    if (!items.length) {
      list.innerHTML = '<li class="empty">' + (all.length ? 'Không có câu sai nào khớp bộ lọc.' : 'Chưa có câu sai nào. Các lỗi ở lần thử đầu sẽ tự động lưu tại đây.') + '</li>';
      return;
    }

    list.innerHTML = items.slice(0, 80).map(function (m) {
      var inline = mistakeInlineState.get(m.id) || null;
      var savedVal = inline && typeof inline.value === 'string' ? inline.value : '';
      var isInlineOk = !!(inline && inline.ok);
      var isMc = m.part === 'mc' && Array.isArray(m.options) && m.options.length > 0;
      var widget = isMc
        ? '<div class="mistake-options" role="radiogroup">' +
            m.options.map(function (opt) {
              var checked = savedVal === opt ? ' checked' : '';
              return '<label class="opt"><input type="radio" name="mk-' + esc(m.id) + '" value="' + esc(opt) + '"' + checked + (isInlineOk ? ' disabled' : '') + '><span>' + esc(opt) + '</span></label>';
            }).join('') +
          '</div>' +
          '<div class="mistake-input-row"><button type="button" class="btn btn-primary btn-sm" data-check-mistake="' + esc(m.id) + '"' + (isInlineOk ? ' disabled' : '') + '>Kiểm tra</button></div>'
        : '<div class="mistake-input-row">' +
            '<input type="text" class="input" data-mistake-input="' + esc(m.id) + '" value="' + esc(savedVal) + '" placeholder="Nhập lại câu trả lời đúng..." autocomplete="off" spellcheck="false"' + (isInlineOk ? ' disabled' : '') + '>' +
            '<button type="button" class="btn btn-primary btn-sm" data-check-mistake="' + esc(m.id) + '"' + (isInlineOk ? ' disabled' : '') + '>Kiểm tra</button>' +
          '</div>';

      var fbCls = 'mistake-feedback' + (inline ? (inline.ok ? ' is-ok' : ' is-bad') : '');
      var fbBody = inline ? esc(inline.message) : '';
      var diffHtml = (inline && !inline.ok && inline.diffHtml) ? inline.diffHtml : '';
      var hintHtml = (inline && !inline.ok && m.hint) ? '<p class="mistake-note">Gợi ý: ' + esc(m.hint) + '</p>' : '';

      return '<li class="mistake-card' + ((m.resolved || isInlineOk) ? ' is-resolved' : '') + '" data-mistake-card="' + esc(m.id) + '">' +
        '<div class="mistake-meta">' +
          '<span class="meta-text">Ngày ' + pad2(m.day) + ' · ' + esc(m.cefr) + ' · ' + esc(PART_LABELS[m.part] || m.part) + ' · ' +
            (m.resolved ? 'Đã khắc phục (Hộp ' + (m.box || 2) + ')' : 'Sai ' + (m.wrongCount || 1) + ' lần (Hộp ' + (m.box || 1) + ')') +
          '</span>' +
          '<a class="text-link" href="' + esc(lessonHref(m.day, 'practice')) + '">Mở ngày ' + pad2(m.day) + ' →</a>' +
        '</div>' +
        '<p class="mistake-prompt">' + esc(m.prompt) + '</p>' +
        (m.userAnswer ? '<p class="mistake-sub">Lần sai gần nhất: <s>' + esc(m.userAnswer) + '</s></p>' : '') +
        widget +
        '<p class="' + fbCls + '" data-mistake-fb="' + esc(m.id) + '" aria-live="polite">' + fbBody + '</p>' +
        diffHtml +
        hintHtml +
      '</li>';
    }).join('');
  }

  function initMistakeBankEvents() {
    var ms = $('mistake-search');
    if (ms) ms.addEventListener('input', debounce(function () { mistakeState.q = ms.value || ''; renderMistakeBankList(); }, 150));
    var mf = $('mistake-filter');
    if (mf) mf.addEventListener('change', function () { mistakeState.filter = mf.value || 'unresolved'; renderMistakeBankList(); });

    var list = $('mistake-list');
    if (list) {
      function handleCheckMistakeCard(card, id) {
        var inp = card.querySelector('[data-mistake-input]');
        var val = inp ? inp.value : ((card.querySelector('input[type="radio"]:checked') || {}).value || '');
        if (!val.trim()) {
          mistakeInlineState.set(id, {
            ok: false,
            value: val,
            message: 'Vui lòng nhập hoặc chọn câu trả lời.',
            diffHtml: '',
            keepUntil: 0
          });
          renderMistakeBankList();
          return;
        }
        var allMistakes = DB.getMistakes();
        var curRec = allMistakes.find(function (x) { return x && x.id === id; }) || null;
        var res = DB.submitMistakeReview(id, val);
        if (!res || res.notFound) return;

        if (res.ok) {
          mistakeInlineState.set(id, {
            ok: true,
            value: val,
            message: 'Chính xác. Đã nâng lên SRS hộp ' + res.mistake.box + '.',
            diffHtml: '',
            keepUntil: Date.now() + 1500
          });
          renderMistakeBankList();
          renderTopbarMeta();
          setTimeout(function () {
            var cur = mistakeInlineState.get(id);
            if (cur && cur.ok && Date.now() >= cur.keepUntil - 50) {
              mistakeInlineState.delete(id);
              renderMistakeBankList();
            }
          }, 1550);
        } else {
          var qObj = curRec ? { sentence: curRec.prompt, answer: curRec.answer, options: curRec.options } : { answer: res.expected };
          var diffHtml = (curRec && curRec.part !== 'mc' && val.trim())
            ? renderWordDiffHtml(val, DB.acceptedAnswers(qObj))
            : '';
          mistakeInlineState.set(id, {
            ok: false,
            value: val,
            message: 'Chưa đúng. Đáp án chuẩn: "' + res.expected + '".',
            diffHtml: diffHtml,
            keepUntil: 0
          });
          renderMistakeBankList();
          renderTopbarMeta();
        }
      }

      list.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-check-mistake]');
        if (!btn) return;
        var id = btn.getAttribute('data-check-mistake');
        var card = closest(btn, '[data-mistake-card]');
        if (!card || !id) return;
        handleCheckMistakeCard(card, id);
      });

      list.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && ev.target && ev.target.hasAttribute('data-mistake-input')) {
          ev.preventDefault();
          var card = closest(ev.target, '[data-mistake-card]');
          var id = ev.target.getAttribute('data-mistake-input');
          if (card && id) handleCheckMistakeCard(card, id);
        }
      });
    }
  }

  /* ---------- Sub-tab 3.2: Core 1,142 Vocabulary Bank ---------- */
  function renderVocabBank() {
    var list = $('vocab-bank-list');
    if (!list || !VOCAB_LIST) return;

    var showImages = !!DB.getSetting('showVocabImages');
    list.classList.toggle('hide-vocab-images', !showImages);
    var imgToggle = $('vocab-show-images-toggle');
    if (imgToggle) imgToggle.checked = showImages;

    var masteredSet = new Set(DB.getMasteredVocab());
    var bookmarkSet = new Set(
      DB.getAnnotations({ kind: 'vocab', bookmarkedOnly: true }).map(function (a) { return String(a.refId); })
    );
    var q = norm(vocabState.q).trim();
    var f = vocabState.filter;

    var filtered = VOCAB_LIST.filter(function (v) {
      var wk = vocabKey(v.en);
      if (f === 'mastered') { if (!masteredSet.has(wk)) return false; }
      else if (f === 'unmastered') { if (masteredSet.has(wk)) return false; }
      else if (f === 'bookmarked') { if (!bookmarkSet.has(String(v.vid || wk))) return false; }
      else if (f !== 'all' && v.cefr !== f) return false;

      if (q) {
        var hay = norm([v.en, v.vi, v.ipa, v.pos, v.example, 'day ' + v.day].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var limit = vocabState.page * VOCAB_PAGE_SIZE;
    var slice = filtered.slice(0, limit);
    setText('vocab-count', 'Hiển thị ' + slice.length + ' / ' + filtered.length + ' từ khớp (Tổng ' + VOCAB_LIST.length + ' từ lõi · Đã thuộc ' + masteredSet.size + ')');

    var loadMoreWrap = $('vocab-load-more-wrap');
    var loadMoreBtn = $('vocab-load-more-btn');
    if (loadMoreWrap && loadMoreBtn) {
      var remaining = filtered.length - slice.length;
      loadMoreWrap.hidden = remaining <= 0;
      loadMoreBtn.textContent = 'Xem thêm ' + Math.min(VOCAB_PAGE_SIZE, remaining) + ' từ (còn ' + remaining + ')';
    }

    if (!slice.length) {
      list.innerHTML = '<li class="empty">Không tìm thấy từ vựng lõi nào khớp bộ lọc.</li>';
      return;
    }

    list.innerHTML = slice.map(function (v) {
      var wk = vocabKey(v.en);
      var vid = v.vid || wk;
      var isM = masteredSet.has(wk);
      var isBm = bookmarkSet.has(String(vid));
      var mediaHtml = showImages ? renderVocabMediaHtml(v, { compact: true }) : '';
      var metaLine = [v.pos, v.ipa, v.cefr].filter(Boolean).join(' · ');

      return '<li class="vocab-bank-card' + (isM ? ' is-mastered' : '') + '" data-vid="' + esc(vid) + '">' +
        mediaHtml +
        '<div class="vocab-bank-top">' +
          '<div>' +
            '<p class="vocab-bank-word">' + esc(v.en) + '</p>' +
            (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
          '</div>' +
          '<a class="text-link" href="' + esc(lessonHref(v.day, 'vocab')) + '">Ngày ' + pad2(v.day) + '</a>' +
        '</div>' +
        '<p class="vocab-vi">' + esc(v.vi || '') + '</p>' +
        (v.example ? '<p class="vocab-example">"' + esc(v.example) + '"</p>' : '') +
        '<div class="vocab-bank-foot">' +
          '<div class="vocab-bank-actions">' +
            '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(v.en) + '" aria-label="Phát âm ' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '</button>' +
            '<button type="button" class="icon-btn icon-btn-sm' + (isBm ? ' is-active' : '') + '" data-bm-vocab="' + esc(vid) + '" aria-pressed="' + (isBm ? 'true' : 'false') + '" aria-label="Đánh dấu từ ' + esc(v.en) + '">' + icon(isBm ? 'bookmark-fill' : 'bookmark', 'icon-sm') + '</button>' +
            '<button type="button" class="text-action" data-change-media="' + esc(vid) + '">Đổi ảnh</button>' +
          '</div>' +
          '<button type="button" class="vcard-master' + (isM ? ' is-on' : '') + '" data-master="' + esc(v.en) + '" data-vid="' + esc(vid) + '" data-day="' + v.day + '" data-cefr="' + esc(v.cefr) + '" aria-pressed="' + (isM ? 'true' : 'false') + '">' +
            (isM ? 'Đã thuộc' : 'Đánh dấu thuộc') +
          '</button>' +
        '</div>' +
      '</li>';
    }).join('');

    if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
      VISUAL.attachImageFallbackHandler(list);
    }
  }

  function initVocabBankEvents() {
    var vs = $('vocab-search');
    if (vs) {
      vs.addEventListener('input', debounce(function () {
        vocabState.q = vs.value || '';
        vocabState.page = 1;
        renderVocabBank();
      }, 150));
    }
    var vf = $('vocab-cefr-filter');
    if (vf) {
      vf.addEventListener('change', function () {
        vocabState.filter = vf.value || 'all';
        vocabState.page = 1;
        renderVocabBank();
      });
    }
    var imgT = $('vocab-show-images-toggle');
    if (imgT) {
      imgT.addEventListener('change', function () {
        DB.setSetting('showVocabImages', !!imgT.checked);
        renderVocabBank();
      });
    }
    var moreBtn = $('vocab-load-more-btn');
    if (moreBtn) {
      moreBtn.addEventListener('click', function () {
        vocabState.page++;
        renderVocabBank();
      });
    }

    var list = $('vocab-bank-list');
    if (list) {
      list.addEventListener('click', function (ev) {
        var sp = closest(ev.target, '[data-speak]');
        if (sp) { speakText(sp.getAttribute('data-speak')); return; }

        var cm = closest(ev.target, '[data-change-media]');
        if (cm) {
          var cmVid = cm.getAttribute('data-change-media');
          var vObj = (cmVid && VOCAB_BY_VID[cmVid]) || (cmVid && VOCAB_BY_WORD[cmVid]);
          if (vObj) openMediaDialogForVocab(vObj, cm);
          return;
        }

        var bm = closest(ev.target, '[data-bm-vocab]');
        if (bm) {
          var vid = bm.getAttribute('data-bm-vocab');
          suppressNextVocabBankRebuild = true;
          var on = DB.toggleBookmark('vocab', vid);
          bm.classList.toggle('is-active', on);
          bm.setAttribute('aria-pressed', on ? 'true' : 'false');
          bm.innerHTML = icon(on ? 'bookmark-fill' : 'bookmark', 'icon-sm');
          return;
        }

        var mb = closest(ev.target, '[data-master]');
        if (mb) {
          var word = mb.getAttribute('data-master');
          suppressNextVocabBankRebuild = true;
          var isOn = DB.toggleVocabMastered(word, {
            vid: mb.getAttribute('data-vid'),
            day: parseInt(mb.getAttribute('data-day'), 10) || 1,
            cefr: mb.getAttribute('data-cefr') || 'A1'
          });
          mb.classList.toggle('is-on', isOn);
          mb.setAttribute('aria-pressed', isOn ? 'true' : 'false');
          mb.textContent = isOn ? 'Đã thuộc' : 'Đánh dấu thuộc';
          var card = closest(mb, '.vocab-bank-card');
          if (card) card.classList.toggle('is-mastered', isOn);
          var countEl = $('vocab-count');
          if (countEl && countEl.textContent) {
            countEl.textContent = countEl.textContent.replace(/Đã thuộc \d+/, 'Đã thuộc ' + DB.getMasteredVocab().length);
          }
          renderTopbarMeta();
        }
      });
    }
  }

  /* ---------- Sub-tab 3.3: Study4-Style Custom Quick Drill ---------- */
  function shuffleCopy(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function shuffleBuildWordsNotSolved(words, q) {
    var objs = words.map(function (w, idx) { return { id: idx, w: String(w) }; });
    if (objs.length < 2) return objs;
    var originalJoined = DB.normalizeAnswer(words.join(' '));
    var hasDistinct = objs.some(function (o) { return DB.normalizeAnswer(o.w) !== DB.normalizeAnswer(objs[0].w); });
    if (!hasDistinct) return objs;
    for (var attempt = 0; attempt < 8; attempt++) {
      var cand = shuffleCopy(objs);
      var candJoined = DB.normalizeAnswer(cand.map(function (o) { return o.w; }).join(' '));
      if (candJoined !== originalJoined && !DB.textMatches(cand.map(function (o) { return o.w; }).join(' '), q)) {
        return cand;
      }
    }
    var forced = objs.slice();
    var swapIdx = forced.findIndex(function (o, i) { return i > 0 && DB.normalizeAnswer(o.w) !== DB.normalizeAnswer(forced[0].w); });
    if (swapIdx > 0) {
      var tmp = forced[0]; forced[0] = forced[swapIdx]; forced[swapIdx] = tmp;
    }
    return forced;
  }

  function resolveWeakestDrillPart() {
    var acc = (DB && typeof DB.getAccuracyByPart === 'function') ? DB.getAccuracyByPart() : null;
    var best = null;
    ['mc', 'fill', 'build', 'trans', 'review'].forEach(function (pk) {
      var row = acc && acc[pk];
      if (row && row.total > 0) {
        if (!best || row.pct < best.pct) best = { key: pk, pct: row.pct };
      }
    });
    return best ? best.key : 'all';
  }

  function startCustomDrill(presetOpt) {
    var preset = typeof presetOpt === 'string' ? presetOpt : '';
    var stageEl = $('drill-stage-area');
    if (!stageEl) return;

    var countSel = $('drill-count');
    var stageSel = $('drill-stage-select');
    var typeSel = $('drill-type');

    var hardVocabDays = [];
    if (preset === 'quick10' || preset === 'quick5') {
      if (countSel) countSel.value = '10';
      if (stageSel) stageSel.value = 'learned';
      if (typeSel) typeSel.value = 'all';
    } else if (preset === 'hardbox' || preset === 'weakest') {
      if (countSel) countSel.value = '10';
      if (stageSel) stageSel.value = 'learned';
      var weakPart = resolveWeakestDrillPart();
      if (typeSel) typeSel.value = weakPart;
      if (DB && typeof DB.getVocabByBox === 'function') {
        var b12 = DB.getVocabByBox(1).concat(DB.getVocabByBox(2));
        b12.forEach(function (v) {
          if (v && v.day && hardVocabDays.indexOf(v.day) === -1) hardVocabDays.push(v.day);
        });
      }
    } else if (preset === 'spelling') {
      if (countSel) countSel.value = '10';
      if (stageSel) stageSel.value = 'learned';
      if (typeSel) typeSel.value = 'fill';
    } else if (preset === 'build10') {
      if (countSel) countSel.value = '10';
      if (stageSel) stageSel.value = 'learned';
      if (typeSel) typeSel.value = 'build';
    }

    var presetGrid = $('drill-presets-grid');
    if (presetGrid) {
      each(presetGrid.querySelectorAll('[data-drill-preset]'), function (card) {
        card.classList.toggle('is-active', preset !== '' && card.getAttribute('data-drill-preset') === preset);
      });
    }

    var count = parseInt((countSel && countSel.value) || '10', 10) || 10;
    var stagePick = (stageSel && stageSel.value) || 'learned';
    var typePick = (typeSel && typeSel.value) || 'all';

    var primaryDays = [];
    if (hardVocabDays.length) {
      primaryDays = hardVocabDays.slice();
    } else if (stagePick === 'learned') {
      var done = DB.getCompletedDays();
      var last = DB.getLastDay() || 1;
      var maxOpen = Math.max(last, done.length ? Math.max.apply(null, done) : 1, 10);
      primaryDays = DAYS.filter(function (d) { return d.day <= maxOpen; }).map(function (d) { return d.day; });
    } else {
      var stNo = parseInt(stagePick, 10) || 1;
      primaryDays = DAYS.filter(function (d) { return d.stage === stNo; }).map(function (d) { return d.day; });
    }

    var primarySet = new Set(primaryDays);
    var fallbackDays = DAYS.filter(function (d) { return !primarySet.has(d.day); }).map(function (d) { return d.day; });
    var orderedQueue = shuffleCopy(primaryDays).concat(shuffleCopy(fallbackDays));

    stageEl.innerHTML = '<p class="notice">Đang rút ngẫu nhiên ' + count + ' câu luyện tập...</p>';

    var typeMap = [
      { key: 'mc', field: 'multipleChoice' },
      { key: 'fill', field: 'fillBlank' },
      { key: 'build', field: 'sentenceBuild' },
      { key: 'trans', field: 'transformation' },
      { key: 'review', field: 'review' }
    ];
    var pool = [];
    var seenQids = {};
    var cursor = 0;
    var batchSize = typePick === 'all' ? 12 : 20;

    function collectFromBatch() {
      if (pool.length >= count || cursor >= orderedQueue.length) {
        return Promise.resolve();
      }
      var batch = orderedQueue.slice(cursor, cursor + batchSize);
      cursor += batch.length;
      return Promise.all(batch.map(function (dNum) {
        return DATA.getDay(dNum).catch(function () { return null; });
      })).then(function (dayObjs) {
        dayObjs.forEach(function (d) {
          if (!d || !d.exercises) return;
          typeMap.forEach(function (tm) {
            if (typePick !== 'all' && typePick !== tm.key) return;
            var list = d.exercises[tm.field] || [];
            list.forEach(function (q, qIdx) {
              var key = (q && q.qid) || ('d' + d.day + '-' + tm.key + '-' + qIdx);
              if (seenQids[key]) return;
              seenQids[key] = true;
              pool.push({ day: d.day, cefr: d.cefr, part: tm.key, index: qIdx, q: q });
            });
          });
        });
        if (pool.length < count && cursor < orderedQueue.length) {
          return collectFromBatch();
        }
      });
    }

    collectFromBatch().then(function () {
      var chosen = shuffleCopy(pool).slice(0, count);
      drillSession = {
        items: chosen,
        buildState: chosen.map(function (it) {
          if (it.part !== 'build') return null;
          var words = Array.isArray(it.q.words) && it.q.words.length
            ? it.q.words
            : String(DB.displayAnswer(it.q)).split(/\s+/).filter(Boolean);
          return {
            words: shuffleBuildWordsNotSolved(words, it.q),
            chosen: []
          };
        }),
        results: {},
        checked: {},
        submitted: false,
        startedAt: Date.now(),
        loggedCompletion: false,
        focusMode: true,
        focusIndex: 0,
        combo: 0,
        maxCombo: 0,
        preset: preset
      };
      renderCustomDrill();
    });
  }

  function syncDrillFocusVisibility() {
    var stageEl = $('drill-stage-area');
    if (!stageEl || !drillSession.items.length) return;
    var isFocus = !!drillSession.focusMode && !drillSession.submitted;
    var curIdx = Math.max(0, Math.min(drillSession.items.length - 1, drillSession.focusIndex || 0));
    drillSession.focusIndex = curIdx;

    each(stageEl.querySelectorAll('.q-item[data-drill-idx]'), function (el) {
      var idx = parseInt(el.getAttribute('data-drill-idx'), 10);
      var active = !isFocus || idx === curIdx;
      el.classList.toggle('is-active', active);
      el.hidden = !active;
      el.inert = !active;
      if (!active) el.setAttribute('inert', '');
      else el.removeAttribute('inert');
    });

    var progEl = $('drill-focus-progress');
    if (progEl) {
      var curIt = drillSession.items[curIdx];
      progEl.textContent = isFocus
        ? ('Câu ' + (curIdx + 1) + ' trên ' + drillSession.items.length + (curIt ? (' · ' + (PART_LABELS[curIt.part] || curIt.part)) : ''))
        : ('Tất cả ' + drillSession.items.length + ' câu luyện tập');
    }

    var comboEl = $('drill-combo-pill');
    if (comboEl) {
      comboEl.hidden = !(drillSession.combo >= 2);
      comboEl.classList.toggle('is-hot', drillSession.combo >= 5);
      comboEl.innerHTML = icon('flame', 'icon-sm') + '<span class="tabular-num">Combo x' + drillSession.combo + '</span>';
    }

    var dock = $('drill-focus-dock');
    if (dock) {
      dock.hidden = !isFocus;
      var isCurChecked = !!drillSession.checked[curIdx];
      var checkBtn = $('drill-focus-check-btn');
      var nextBtn = $('drill-focus-next-btn');
      var prevBtn = $('drill-focus-prev-btn');
      if (checkBtn) checkBtn.hidden = isCurChecked;
      if (nextBtn) {
        nextBtn.hidden = !isCurChecked;
        nextBtn.textContent = (curIdx + 1 >= drillSession.items.length) ? 'Hoàn thành bài luyện' : 'Câu tiếp theo';
      }
      if (prevBtn) prevBtn.disabled = curIdx === 0;
    }

    var viewBtn = $('drill-view-toggle-btn');
    if (viewBtn) {
      viewBtn.textContent = isFocus ? 'Xem cả đề' : 'Chế độ từng câu';
    }
  }

  function focusActiveDrillControl() {
    var stageEl = $('drill-stage-area');
    if (!stageEl || !drillSession.focusMode || drillSession.submitted) return;
    var card = $('drill-q-' + drillSession.focusIndex);
    if (!card || card.hidden) return;
    var inp = card.querySelector('[data-drill-input]');
    if (inp && typeof inp.focus === 'function') {
      try { inp.focus({ preventScroll: true }); } catch (e) {}
      return;
    }
    var chip = card.querySelector('.build-pool .word-chip:not([disabled])');
    if (chip && typeof chip.focus === 'function') {
      try { chip.focus({ preventScroll: true }); } catch (e) {}
      return;
    }
    var rad = card.querySelector('input[type="radio"]');
    if (rad && typeof rad.focus === 'function') {
      try { rad.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function renderCustomDrill() {
    var stageEl = $('drill-stage-area');
    if (!stageEl) return;
    if (!drillSession.items.length) {
      stageEl.innerHTML = '<p class="empty">Không tìm đủ câu hỏi cho bộ lọc này. Hãy chọn phạm vi rộng hơn.</p>';
      return;
    }

    var topBarHtml = '<div class="subpanel-head" id="drill-focus-topbar">' +
      '<p class="sub-heading tabular-num" id="drill-focus-progress" aria-live="polite"></p>' +
      '<div class="panel-tools">' +
        '<span class="practice-combo-bar" id="drill-combo-pill" hidden></span>' +
        '<button type="button" class="text-action" id="drill-view-toggle-btn">Xem cả đề</button>' +
      '</div>' +
    '</div>';

    var html = topBarHtml + '<div class="ex-body">' + drillSession.items.map(function (it, idx) {
      var q = it.q;
      var prompt = q.sentence || q.q || q.question || q.prompt || q.vi || 'Ghép câu hoàn chỉnh';
      var viCue = (it.part === 'build' && q.vi && q.vi !== prompt) ? '<p class="field-hint">' + esc(q.vi) + '</p>' : '';
      var body = '';
      if (it.part === 'mc') {
        var opts = q.options || q.choices || [];
        body = '<div class="q-options" role="radiogroup" aria-label="Chọn đáp án">' + opts.map(function (o, j) {
          return '<label class="opt opt-tile"><input type="radio" class="sr-only" name="drill-mc-' + idx + '" value="' + j + '">' +
            '<span class="opt-keycap tabular-num" aria-hidden="true">' + (j + 1) + '</span>' +
            '<span>' + esc(o) + '</span></label>';
        }).join('') + '</div>';
      } else if (it.part === 'build') {
        body = viCue +
               '<div class="build-answer" data-drill-slots="' + idx + '"></div>' +
               '<div class="build-pool" data-drill-pool="' + idx + '"></div>';
      } else {
        body = '<input type="text" class="input" data-drill-input="' + idx + '" placeholder="Nhập câu trả lời rồi nhấn Enter..." autocomplete="off" spellcheck="false">';
      }

      return '<div class="q-item" data-drill-idx="' + idx + '" id="drill-q-' + idx + '">' +
        '<div class="q-head">' +
          '<p class="q-text"><span class="q-num">' + (idx + 1) + '.</span> ' + esc(prompt) + '</p>' +
          '<span class="meta-text">Ngày ' + pad2(it.day) + ' · ' + esc(PART_LABELS[it.part] || it.part) + '</span>' +
        '</div>' +
        body +
        '<div class="q-action-row">' +
          '<button type="button" class="text-action" data-drill-check="' + idx + '">Kiểm tra câu này</button>' +
          (it.part === 'build' ? '<button type="button" class="text-action" data-drill-reset-build="' + idx + '">Đặt lại câu</button>' : '') +
        '</div>' +
        '<div class="q-feedback" data-drill-fb="' + idx + '" role="status" aria-live="polite"></div>' +
      '</div>';
    }).join('') + '</div>' +
    '<div class="q-action-row" id="drill-focus-dock">' +
      '<button type="button" class="btn btn-ghost btn-sm" id="drill-focus-prev-btn">Câu trước</button>' +
      '<button type="button" class="btn btn-primary" id="drill-focus-check-btn">Kiểm tra</button>' +
      '<button type="button" class="btn btn-primary" id="drill-focus-next-btn" hidden>Câu tiếp theo</button>' +
    '</div>' +
    '<div class="panel-foot">' +
      '<p class="submit-result" id="drill-summary" aria-live="polite"></p>' +
      '<button type="button" class="btn btn-primary" id="drill-submit-all-btn">Nộp toàn bộ bài</button>' +
    '</div>';

    stageEl.innerHTML = html;
    drillSession.items.forEach(function (it, idx) {
      if (it.part === 'build') renderDrillBuild(idx);
    });
    syncDrillFocusVisibility();
    focusActiveDrillControl();
  }

  function isDrillBuildLocked(idx) {
    return !!(drillSession.submitted || drillSession.results[idx] === true);
  }

  function renderDrillBuild(idx) {
    var st = drillSession.buildState[idx];
    if (!st) return;
    var locked = isDrillBuildLocked(idx);
    var byId = {};
    st.words.forEach(function (o) { byId[o.id] = o; });
    var slots = document.querySelector('[data-drill-slots="' + idx + '"]');
    var pool = document.querySelector('[data-drill-pool="' + idx + '"]');
    if (!slots || !pool) return;
    slots.innerHTML = st.chosen.length
      ? st.chosen.map(function (id) {
        return '<button type="button" class="word-chip" data-drill-rem="' + idx + ':' + id + '"' + (locked ? ' disabled' : '') + '>' + esc(byId[id].w) + '</button>';
      }).join('')
      : '<span class="build-placeholder">Bấm từ bên dưới để ghép câu</span>';
    pool.innerHTML = st.words.filter(function (o) { return st.chosen.indexOf(o.id) === -1; }).map(function (o) {
      return '<button type="button" class="word-chip" data-drill-add="' + idx + ':' + o.id + '"' + (locked ? ' disabled' : '') + '>' + esc(o.w) + '</button>';
    }).join('');
    var resetBtn = document.querySelector('[data-drill-reset-build="' + idx + '"]');
    if (resetBtn) resetBtn.disabled = locked;
  }

  function finalizeDrillCompletionIfReady(forceFinish) {
    var total = drillSession.items.length;
    if (!total) return;
    var keys = Object.keys(drillSession.results);
    var right = keys.filter(function (k) { return drillSession.results[k]; }).length;
    var pct = Math.round((right / Math.max(1, keys.length)) * 100);

    if ((forceFinish || keys.length >= total) && !drillSession.loggedCompletion) {
      drillSession.loggedCompletion = true;
      drillSession.submitted = true;
      var elapsedMin = Math.max(1, Math.min(25, Math.round((Date.now() - (drillSession.startedAt || Date.now())) / 60000)));
      if (typeof DB.logStudyMinutes === 'function') {
        DB.logStudyMinutes(elapsedMin, { sessionComplete: true });
      }
      if (typeof DB.bumpStreak === 'function') {
        DB.bumpStreak('drill');
      }
      var subBtn = $('drill-submit-all-btn');
      if (subBtn) {
        subBtn.disabled = true;
        subBtn.textContent = 'Đã nộp bài';
      }
      drillSession.items.forEach(function (it, idx) {
        if (it.part === 'build') renderDrillBuild(idx);
      });
      renderTopbarMeta();
    }

    var sumEl = $('drill-summary');
    if (sumEl) {
      sumEl.classList.remove('is-pass', 'is-fail');
      if (drillSession.submitted) {
        sumEl.classList.add(pct >= 70 ? 'is-pass' : 'is-fail');
        sumEl.textContent = 'Hoàn thành luyện tập: đúng ' + right + '/' + total + ' câu (' + pct + '%). Câu sai đã lưu vào Sổ tay câu sai.';
      } else {
        sumEl.textContent = 'Đã kiểm tra ' + keys.length + '/' + total + ' câu · Đúng lần đầu: ' + right + '/' + keys.length + ' (' + pct + '%)';
      }
    }
  }

  function checkDrillItem(idx, opts) {
    var it = drillSession.items[idx];
    var card = $('drill-q-' + idx);
    if (!it || !card) return;
    var q = it.q;
    var ok = false, given = '', expected = DB.displayAnswer(q);

    if (it.part === 'mc') {
      var optsList = q.options || q.choices || [];
      var chk = card.querySelector('input[type="radio"]:checked');
      var sel = chk ? parseInt(chk.value, 10) : -1;
      given = sel >= 0 ? String(optsList[sel] || '') : '';
      var expectedOpt = typeof q.answer === 'number'
        ? (optsList[q.answer] != null ? String(optsList[q.answer]) : '')
        : resolveExpectedMcText({ answer: q.answer, options: optsList, answerIndex: q.answerIndex });
      ok = given !== '' && (given === expectedOpt || DB.normalizeAnswer(given) === DB.normalizeAnswer(expectedOpt));
      expected = expectedOpt || expected;
    } else if (it.part === 'build') {
      var st = drillSession.buildState[idx];
      var byId = {};
      st.words.forEach(function (o) { byId[o.id] = o; });
      given = st.chosen.map(function (id) { return byId[id].w; }).join(' ');
      ok = st.chosen.length > 0 && DB.textMatches(given, q);
    } else {
      var inp = card.querySelector('[data-drill-input]');
      given = inp ? inp.value.trim() : '';
      ok = DB.textMatches(given, q);
    }

    var isFirstCheck = drillSession.results[idx] === undefined;
    if (isFirstCheck && !(opts && opts.batch)) {
      if (ok) {
        drillSession.combo = (drillSession.combo || 0) + 1;
        if (drillSession.combo > (drillSession.maxCombo || 0)) drillSession.maxCombo = drillSession.combo;
      } else {
        drillSession.combo = 0;
      }
    }
    if (isFirstCheck) {
      drillSession.results[idx] = ok;
      var qid = q.qid || (typeof DB.mistakeId === 'function' ? DB.mistakeId(it.day, it.part, it.index || idx) : ('d' + it.day + '-' + it.part + '-' + idx));
      var promptText = q.sentence || q.q || q.question || q.prompt || q.vi || 'Ghép câu hoàn chỉnh';
      if (typeof DB.recordPracticeAttempt === 'function') {
        var mistakePayload = ok ? null : {
          qid: qid,
          day: it.day,
          cefr: it.cefr || 'A1',
          part: it.part,
          prompt: promptText,
          userAnswer: given,
          answer: expected,
          options: (it.part === 'mc' && Array.isArray(q.options || q.choices)) ? (q.options || q.choices) : undefined,
          hint: q.explanation || ''
        };
        DB.recordPracticeAttempt(it.day, it.part, qid, true, ok, mistakePayload);
      } else if (!ok && typeof DB.recordMistake === 'function') {
        DB.recordMistake({
          qid: qid,
          day: it.day,
          cefr: it.cefr || 'A1',
          part: it.part,
          prompt: promptText,
          userAnswer: given,
          answer: expected,
          options: (it.part === 'mc' && Array.isArray(q.options || q.choices)) ? (q.options || q.choices) : undefined,
          hint: q.explanation || ''
        });
      }
    }
    drillSession.checked[idx] = true;

    card.classList.remove('is-correct', 'is-wrong');
    card.classList.add(ok ? 'is-correct' : 'is-wrong');

    if (it.part === 'build' && ok) {
      renderDrillBuild(idx);
    }

    var fb = card.querySelector('[data-drill-fb]');
    if (fb) {
      fb.className = 'q-feedback ' + (ok ? 'fb-ok' : 'fb-bad');
      var diffHtml = (!ok && (it.part === 'build' || it.part === 'trans' || it.part === 'fill' || it.part === 'review') && given)
        ? renderWordDiffHtml(given, DB.acceptedAnswers(q))
        : '';
      fb.innerHTML = ok
        ? '<span class="fb-mark">Chính xác.</span>' + (q.explanation ? ' <span class="fb-note">' + esc(q.explanation) + '</span>' : '')
        : '<span class="fb-mark">Chưa đúng.</span> Đáp án: <strong>' + esc(expected) + '</strong>' + diffHtml +
          (q.explanation ? '<span class="fb-note">' + esc(q.explanation) + '</span>' : '');
    }

    if (!(opts && opts.batch)) {
      var inpLock = card.querySelector('[data-drill-input]');
      if (inpLock) inpLock.readOnly = true;
      syncDrillFocusVisibility();
      finalizeDrillCompletionIfReady(false);
      if (drillSession.focusMode && !drillSession.submitted) {
        var nextFocusBtn = $('drill-focus-next-btn');
        if (nextFocusBtn && !nextFocusBtn.hidden && typeof nextFocusBtn.focus === 'function') {
          try { nextFocusBtn.focus({ preventScroll: true }); } catch (e) {}
        }
      }
    }
  }

  function submitAllDrill() {
    if (!drillSession.items.length || drillSession.submitted) return;
    for (var i = 0; i < drillSession.items.length; i++) {
      if (drillSession.results[i] === undefined) {
        checkDrillItem(i, { batch: true });
      }
    }
    drillSession.focusMode = false;
    finalizeDrillCompletionIfReady(true);
    syncDrillFocusVisibility();
    showToast('Đã nộp toàn bộ bài luyện tập.');
  }

  function advanceDrillFocus(stepDelta) {
    if (!drillSession.items.length) return;
    var nextIdx = (drillSession.focusIndex || 0) + stepDelta;
    if (nextIdx >= drillSession.items.length) {
      var uncheckedIdx = -1;
      for (var i = 0; i < drillSession.items.length; i++) {
        if (!drillSession.checked[i]) { uncheckedIdx = i; break; }
      }
      if (uncheckedIdx !== -1) {
        drillSession.focusIndex = uncheckedIdx;
        syncDrillFocusVisibility();
        focusActiveDrillControl();
        return;
      }
      submitAllDrill();
      return;
    }
    drillSession.focusIndex = Math.max(0, nextIdx);
    syncDrillFocusVisibility();
    focusActiveDrillControl();
  }

  function initDrillEvents() {
    var startBtn = $('drill-start-btn');
    if (startBtn) startBtn.addEventListener('click', function () { startCustomDrill(''); });

    var presetGrid = $('drill-presets-grid');
    if (presetGrid) {
      presetGrid.addEventListener('click', function (ev) {
        var card = closest(ev.target, '[data-drill-preset]');
        if (!card) return;
        var preset = card.getAttribute('data-drill-preset') || 'quick10';
        startCustomDrill(preset);
      });
    }

    var stageEl = $('drill-stage-area');
    if (stageEl) {
      stageEl.addEventListener('click', function (ev) {
        if (closest(ev.target, '#drill-view-toggle-btn')) {
          drillSession.focusMode = !drillSession.focusMode;
          syncDrillFocusVisibility();
          return;
        }
        if (closest(ev.target, '#drill-focus-check-btn')) {
          checkDrillItem(drillSession.focusIndex || 0);
          return;
        }
        if (closest(ev.target, '#drill-focus-next-btn')) {
          advanceDrillFocus(1);
          return;
        }
        if (closest(ev.target, '#drill-focus-prev-btn')) {
          advanceDrillFocus(-1);
          return;
        }
        if (closest(ev.target, '#drill-submit-all-btn')) {
          submitAllDrill();
          return;
        }
        var chk = closest(ev.target, '[data-drill-check]');
        if (chk) { checkDrillItem(parseInt(chk.getAttribute('data-drill-check'), 10)); return; }

        var rst = closest(ev.target, '[data-drill-reset-build]');
        if (rst) {
          var rIdx = parseInt(rst.getAttribute('data-drill-reset-build'), 10);
          if (!isDrillBuildLocked(rIdx) && drillSession.buildState[rIdx]) {
            drillSession.buildState[rIdx].chosen = [];
            renderDrillBuild(rIdx);
          }
          return;
        }

        var add = closest(ev.target, '[data-drill-add]');
        if (add) {
          var p1 = add.getAttribute('data-drill-add').split(':');
          var i1 = parseInt(p1[0], 10), id1 = parseInt(p1[1], 10);
          if (isDrillBuildLocked(i1) || !drillSession.buildState[i1]) return;
          if (drillSession.buildState[i1].chosen.indexOf(id1) === -1) {
            drillSession.buildState[i1].chosen.push(id1);
            renderDrillBuild(i1);
            if (drillSession.focusMode && drillSession.buildState[i1].chosen.length === drillSession.buildState[i1].words.length) {
              var fChk = $('drill-focus-check-btn');
              if (fChk && !fChk.hidden && typeof fChk.focus === 'function') {
                try { fChk.focus({ preventScroll: true }); } catch (e) {}
              }
            }
          }
          return;
        }
        var rem = closest(ev.target, '[data-drill-rem]');
        if (rem) {
          var p2 = rem.getAttribute('data-drill-rem').split(':');
          var i2 = parseInt(p2[0], 10), id2 = parseInt(p2[1], 10);
          if (isDrillBuildLocked(i2) || !drillSession.buildState[i2]) return;
          var arr = drillSession.buildState[i2].chosen;
          var pos = arr.indexOf(id2);
          if (pos !== -1) arr.splice(pos, 1);
          renderDrillBuild(i2);
        }
      });

      stageEl.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && ev.target && ev.target.hasAttribute('data-drill-input')) {
          if (closest(ev.target, 'button, a, summary')) return;
          ev.preventDefault();
          var idx = parseInt(ev.target.getAttribute('data-drill-input'), 10);
          if (!Number.isNaN(idx)) {
            if (drillSession.checked[idx] && drillSession.focusMode) advanceDrillFocus(1);
            else checkDrillItem(idx);
          }
        }
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (activeTab !== 'review' || activeReviewSubtab !== 'drill') return;
      if (!drillSession.items.length || !drillSession.focusMode || drillSession.submitted) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.defaultPrevented) return;
      if (document.querySelector('.modal:not([hidden])') || isMediaDialogOpen() || isAuthDialogOpen()) return;
      if (closest(ev.target, 'button, a, summary')) return;

      var t = ev.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      var isEditable = (tag === 'input' && String(t.type || '').toLowerCase() !== 'radio') || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable);
      var curIdx = drillSession.focusIndex || 0;
      var curIt = drillSession.items[curIdx];
      if (!curIt) return;

      if (!isEditable && curIt.part === 'mc' && !drillSession.checked[curIdx] && /^[1-4]$/.test(ev.key || '')) {
        var optIdx = parseInt(ev.key, 10) - 1;
        var card = $('drill-q-' + curIdx);
        var rad = card && card.querySelector('input[type="radio"][value="' + optIdx + '"]');
        if (rad) {
          ev.preventDefault();
          rad.checked = true;
          rad.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }

      if (!isEditable && ev.key === 'Enter') {
        ev.preventDefault();
        if (drillSession.checked[curIdx]) advanceDrillFocus(1);
        else checkDrillItem(curIdx);
      }
    });
  }

  /* ---------- TAB 4: HỒ SƠ (#/profile) ---------- */
  function renderAccentSelector() {
    var field = $('pref-accent-field');
    var sel = $('pref-tts-accent');
    if (!field || !sel || !AUDIO) return;
    var accents = AUDIO.getAvailableAccents();
    if (!accents || accents.length <= 1) {
      field.hidden = true;
      return;
    }
    field.hidden = false;
    var cur = AUDIO.getAccent();
    sel.innerHTML = accents.map(function (a) {
      return '<option value="' + esc(a.code) + '"' + (a.code === cur ? ' selected' : '') + '>' + esc(a.label) + (a.hasLocal ? ' (Offline)' : '') + '</option>';
    }).join('');
  }

  function activateProfileTab(tabKey) {
    var valid = ['prefs', 'sync', 'notes'];
    if (valid.indexOf(tabKey) === -1) tabKey = 'prefs';
    activeProfileTab = tabKey;
    var bar = $('profile-utility-tabs');
    if (bar) {
      each(bar.querySelectorAll('[data-profile-tab]'), function (btn) {
        var on = btn.getAttribute('data-profile-tab') === tabKey;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    valid.forEach(function (k) {
      var pane = $('profile-pane-' + k);
      if (pane) pane.hidden = (k !== tabKey);
    });
  }

  function renderProfile() {
    var prof = DB.getProfile();
    var settings = DB.getSettings();
    var stats = DB.getStats();
    var streakInfo = DB.getStreakInfo();
    var acc = DB.getAccuracyByPart();
    var doneSet = new Set(DB.getCompletedDays());
    var skipped = DB.getSkippedStages();

    renderProfileCloudSection();
    activateProfileTab(activeProfileTab);

    var curDayObj = pickTodayDay();
    var curStageNum = (curDayObj && curDayObj.stage) || 1;
    var greetingName = (prof.name || '').trim();
    setText('profile-learner-summary',
      (greetingName ? ('Xin chào, ' + greetingName + ' · ') : '') +
      (STAGE_NAMES[curStageNum] || ('Giai đoạn ' + curStageNum)) +
      ' · Lưu trữ ' + (stats.storageMode || 'IndexedDB')
    );

    // Mount / update Terrarium Showcase on Profile tab
    var profTerrEl = $('profile-terrarium');
    var terrApi = getTerrarium();
    if (profTerrEl && terrApi) {
      var cumDays = (typeof DB.getCumulativeStudyDays === 'function') ? DB.getCumulativeStudyDays() : 0;
      var terrPayload = {
        cumulativeDays: cumDays,
        streak: streakInfo.count || 0,
        freezes: streakInfo.freezes || 0,
        lapsedDays: 0,
        protectedByFreeze: !!streakInfo.protectedByFreeze,
        skipWeatherFetch: true
      };
      if (typeof terrApi.update === 'function') terrApi.update(profTerrEl, terrPayload);
      else if (typeof terrApi.mount === 'function') terrApi.mount(profTerrEl, terrPayload);
    }

    var nameInp = $('acc-name-input');
    if (nameInp && document.activeElement !== nameInp) nameInp.value = prof.name || '';
    var urlInp = $('acc-sync-url-input');
    if (urlInp && document.activeElement !== urlInp) urlInp.value = prof.syncUrl || '';

    applyFontSize(settings.fontSize);

    var goalGrp = $('pref-daily-goal');
    if (goalGrp) {
      each(goalGrp.querySelectorAll('[data-goal-min]'), function (b) {
        var on = parseInt(b.getAttribute('data-goal-min'), 10) === (settings.dailyGoalMinutes || 20);
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    var rateGrp = $('pref-tts-rate');
    if (rateGrp) {
      var curRate = settings.ttsRate <= 0.82 ? 0.75 : 1;
      each(rateGrp.querySelectorAll('[data-tts-rate]'), function (b) {
        var on = Number(b.getAttribute('data-tts-rate')) === curRate;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    renderAccentSelector();

    var showImg = $('pref-show-images');
    if (showImg) showImg.checked = !!settings.showVocabImages;
    var visClue = $('pref-visual-clue');
    if (visClue) visClue.checked = reviewMode === 'visual';

    var effectiveCompleted = DAYS.length
      ? DAYS.filter(function (d) { return isDayCleared(d, doneSet, skipped); }).length
      : stats.completedDays;
    setText('stat-days-done', effectiveCompleted + '/' + TOTAL_DAYS);
    setText('stat-first-acc', acc.overall.total > 0 ? (acc.overall.pct + '% (' + acc.overall.right + '/' + acc.overall.total + ')') : 'Chưa có');
    var coreTotal = (INDEX && INDEX.meta && INDEX.meta.coreVocabCount) || 1142;
    setText('stat-vocab-mastered', stats.masteredVocab + '/' + coreTotal);
    setText('stat-streak-freeze', streakInfo.count + ' ngày · ' + streakInfo.freezes + ' khiên');
    setText('db-storage-mode', stats.storageMode || 'IndexedDB');

    var hm = $('activity-heatmap');
    var hmMonths = $('activity-heatmap-months');
    if (hm) {
      var cells = DB.getHeatmapData(12);
      if (hmMonths) {
        var weekCount = Math.ceil(cells.length / 7);
        var lastMonth = -1;
        var monthCols = [];
        for (var w = 0; w < weekCount; w++) {
          var headCell = cells[w * 7];
          var mLabel = '';
          if (headCell && headCell.date) {
            var mNum = parseInt(headCell.date.slice(5, 7), 10);
            if (!Number.isNaN(mNum) && mNum !== lastMonth) {
              mLabel = 'Th' + mNum;
              lastMonth = mNum;
            }
          }
          monthCols.push('<span>' + esc(mLabel) + '</span>');
        }
        hmMonths.innerHTML = monthCols.join('');
      }
      hm.innerHTML = cells.map(function (c) {
        var tip = c.date + ': ' + c.minutes + ' phút học, ' + c.reviewedCards + ' thẻ SRS, ' + c.sessions + ' phiên';
        return '<span class="hm-cell hm-' + c.level + '" tabindex="0" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></span>';
      }).join('');
    }

    var stBox = $('stage-stats-list');
    if (stBox) {
      stBox.innerHTML = [1, 2, 3, 4, 5, 6].map(function (st) {
        var sDays = DAYS.filter(function (d) { return d.stage === st; });
        var doneC = sDays.filter(function (d) { return doneSet.has(d.day); }).length;
        var isSkip = !!(skipped[st] && skipped[st].passed);
        var pct = isSkip ? 100 : (sDays.length ? Math.round((doneC / sDays.length) * 100) : 0);
        var valText = isSkip
          ? ('Đã vượt (' + skipped[st].pct + '% · học ' + doneC + '/' + sDays.length + ')')
          : (doneC + '/' + sDays.length + ' (' + pct + '%)');
        return '<div class="stat-bar-row">' +
          '<div class="stat-bar-head">' +
            '<span class="stat-bar-name">' + esc(STAGE_NAMES[st]) + '</span>' +
            '<span class="stat-bar-val">' + esc(valText) + '</span>' +
          '</div>' +
          '<progress class="meter-bar" value="' + pct + '" max="100"></progress>' +
        '</div>';
      }).join('');
    }

    var partBox = $('part-accuracy-list');
    if (partBox) {
      var order = ['mc', 'fill', 'build', 'trans', 'review'];
      partBox.innerHTML = order.map(function (p) {
        var row = acc[p] || { right: 0, total: 0, pct: 0 };
        return '<div class="stat-bar-row">' +
          '<div class="stat-bar-head">' +
            '<span class="stat-bar-name">' + esc(PART_LABELS[p]) + '</span>' +
            '<span class="stat-bar-val">' + (row.total > 0 ? (row.pct + '% (' + row.right + '/' + row.total + ')') : 'Chưa có dữ liệu') + '</span>' +
          '</div>' +
          '<progress class="meter-bar meter-correct" value="' + (row.total > 0 ? row.pct : 0) + '" max="100"></progress>' +
        '</div>';
      }).join('');
    }

    renderAnnotationsList();
  }

  function renderAnnotationsList() {
    var box = $('profile-annotations-list');
    if (!box) return;
    var filterObj = {};
    if (annotationFilter === 'bookmarked') filterObj.bookmarkedOnly = true;
    else if (annotationFilter === 'notes') filterObj.withNotesOnly = true;

    var items = DB.getAnnotations(filterObj);
    if (!items.length) {
      box.innerHTML = '<p class="empty">Chưa có ghi chú hoặc đánh dấu nào. Bạn có thể đánh dấu bài học, từ vựng hoặc viết ghi chú ở bước 2 mỗi bài.</p>';
      return;
    }

    var needsVocab = !VOCAB_LIST && items.some(function (a) { return a && a.kind !== 'day'; });
    if (needsVocab) {
      box.innerHTML = '<p class="field-hint">Đang tải thông tin từ vựng đã đánh dấu...</p>';
      ensureVocabLoaded().then(function () {
        if (activeTab === 'profile') renderAnnotationsList();
      }).catch(function () {});
      return;
    }

    box.innerHTML = items.slice(0, 60).map(function (a) {
      var isDay = a.kind === 'day';
      var dayObj = isDay ? DAYS.find(function (d) { return String(d.day) === String(a.refId); }) : null;
      var vocObj = !isDay ? (VOCAB_BY_VID[a.refId] || VOCAB_BY_WORD[vocabKey(a.refId)]) : null;
      var label = isDay
        ? ('Ngày ' + pad2(parseInt(a.refId, 10) || 1) + (dayObj ? ': ' + dayObj.title : ''))
        : (vocObj ? (vocObj.en + ' (' + vocObj.vi + ') · Ngày ' + pad2(vocObj.day)) : ('Từ vựng: ' + a.refId));
      var href = isDay
        ? lessonHref(parseInt(a.refId, 10) || 1, 'grammar')
        : (vocObj ? lessonHref(vocObj.day, 'vocab') : '#/review/vocab');

      return '<div class="annotation-item">' +
        '<div class="annotation-body">' +
          '<a class="annotation-title" href="' + esc(href) + '">' + (a.bookmarked ? 'Đã đánh dấu · ' : '') + esc(label) + '</a>' +
          (a.note ? '<p class="annotation-note">' + esc(a.note) + '</p>' : '') +
        '</div>' +
        '<button type="button" class="text-action" data-del-ann="' + esc(a.kind) + '|' + esc(a.refId) + '">Xóa</button>' +
      '</div>';
    }).join('');
  }

  function setStatus(id, msg, kind) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.remove('is-ok', 'is-error');
    if (kind === 'ok') el.classList.add('is-ok');
    else if (kind === 'error') el.classList.add('is-error');
  }

  function readFileAsText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.addEventListener('load', function () { resolve(String(r.result || '')); });
      r.addEventListener('error', function () { reject(new Error('Read error')); });
      r.readAsText(file, 'utf-8');
    });
  }

  function initProfileEvents() {
    var profTabBar = $('profile-utility-tabs');
    if (profTabBar) {
      profTabBar.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-profile-tab]');
        if (!btn) return;
        activateProfileTab(btn.getAttribute('data-profile-tab') || 'prefs');
      });
      profTabBar.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        var tabs = Array.prototype.slice.call(profTabBar.querySelectorAll('[data-profile-tab]'));
        var idx = tabs.indexOf(ev.target);
        if (idx === -1) return;
        ev.preventDefault();
        var next = tabs[(idx + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        if (next) {
          activateProfileTab(next.getAttribute('data-profile-tab') || 'prefs');
          next.focus();
        }
      });
    }

    // Cloud Sync controls in Profile tab
    var openAuthBtn = $('cloud-open-auth-btn');
    if (openAuthBtn) {
      openAuthBtn.addEventListener('click', function () {
        openAuthDialog('forms', 'login', openAuthBtn);
      });
    }
    var reauthBtn = $('cloud-reauth-btn');
    if (reauthBtn) {
      reauthBtn.addEventListener('click', function () {
        openAuthDialog('forms', 'login', reauthBtn);
      });
    }
    var cloudSyncNowBtn = $('cloud-sync-now-btn');
    if (cloudSyncNowBtn) {
      cloudSyncNowBtn.addEventListener('click', function () {
        var syncApi = getSync();
        if (!syncApi || typeof syncApi.syncNow !== 'function') return;
        setText('cloud-sync-status-text', 'Đang đồng bộ dữ liệu...');
        syncApi.syncNow({ force: true }).then(function (res) {
          renderProfileCloudSection();
          renderTopbarAccountBtn();
          if (res && res.ok) {
            showToast('Đã đồng bộ tiến độ với đám mây.');
          } else if (res && res.error) {
            showToast(res.error, 'error');
          }
        });
      });
    }
    var chPwBtn = $('cloud-change-pw-btn');
    if (chPwBtn) {
      chPwBtn.addEventListener('click', function () {
        openAuthDialog('password', 'login', chPwBtn);
      });
    }
    var cloudLogoutBtn = $('cloud-logout-btn');
    if (cloudLogoutBtn) {
      cloudLogoutBtn.addEventListener('click', function () {
        openAuthDialog('logout', 'login', cloudLogoutBtn);
      });
    }
    var cloudDelBtn = $('cloud-delete-account-btn');
    if (cloudDelBtn) {
      cloudDelBtn.addEventListener('click', function () {
        openAuthDialog('delete', 'login', cloudDelBtn);
      });
    }

    var fsGrp = $('pref-font-size');
    if (fsGrp) {
      fsGrp.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-font-size]');
        if (!b) return;
        var fs = b.getAttribute('data-font-size');
        DB.setSetting('fontSize', fs);
        applyFontSize(fs);
      });
    }

    var goalGrp = $('pref-daily-goal');
    if (goalGrp) {
      goalGrp.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-goal-min]');
        if (!b) return;
        var mins = parseInt(b.getAttribute('data-goal-min'), 10) || 20;
        DB.setSetting('dailyGoalMinutes', mins);
      });
    }

    var rateGrp = $('pref-tts-rate');
    if (rateGrp) {
      rateGrp.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-tts-rate]');
        if (!b) return;
        var r = Number(b.getAttribute('data-tts-rate')) || 1;
        if (AUDIO) AUDIO.setRate(r);
        else DB.setSetting('ttsRate', r);
      });
    }

    var accSel = $('pref-tts-accent');
    if (accSel) {
      accSel.addEventListener('change', function () {
        if (AUDIO) AUDIO.setAccent(accSel.value);
      });
    }

    var showImg = $('pref-show-images');
    if (showImg) {
      showImg.addEventListener('change', function () {
        DB.setSetting('showVocabImages', !!showImg.checked);
      });
    }

    var visClue = $('pref-visual-clue');
    if (visClue) {
      visClue.addEventListener('change', function () {
        var mode = visClue.checked ? 'visual' : 'word';
        saveReviewMode(mode);
        DB.setSetting('flashcardVisualClue', !!visClue.checked);
      });
    }

    var saveBtn = $('save-profile-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', function () {
        var nameInp = $('acc-name-input');
        var nextName = nameInp ? nameInp.value.trim() : '';
        DB.updateProfile({ name: nextName });
        setStatus('prefs-status', 'Đã lưu thiết lập học viên.', 'ok');
        showToast('Đã lưu tên học viên.');
        renderTopbarMeta();
      });
    }

    var annFilter = $('annotations-filter');
    if (annFilter) {
      annFilter.addEventListener('change', function () {
        annotationFilter = annFilter.value || 'all';
        renderAnnotationsList();
      });
    }

    var annList = $('profile-annotations-list');
    if (annList) {
      annList.addEventListener('click', function (ev) {
        var del = closest(ev.target, '[data-del-ann]');
        if (!del) return;
        if (!window.confirm('Xóa đánh dấu và ghi chú này?')) return;
        var parts = del.getAttribute('data-del-ann').split('|');
        DB.setAnnotation(parts[0], parts[1], { bookmarked: false, note: '' });
        renderAnnotationsList();
        showToast('Đã xóa ghi chú và đánh dấu.');
      });
    }

    var importModeSeg = $('backup-import-mode-seg');
    if (importModeSeg) {
      importModeSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-import-mode]');
        if (!b) return;
        backupImportMode = b.getAttribute('data-import-mode') === 'replace' ? 'replace' : 'merge';
        each(importModeSeg.querySelectorAll('[data-import-mode]'), function (btn) {
          var on = btn.getAttribute('data-import-mode') === backupImportMode;
          btn.classList.toggle('is-active', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });
    }

    var expBtn = $('export-backup-btn');
    if (expBtn) {
      expBtn.addEventListener('click', function () {
        var incMedia = !!($('export-include-media-check') && $('export-include-media-check').checked);
        if (DB.exportBackupToFile({ includeMedia: incMedia })) {
          DB.markBackupPrompted();
          refreshBackupReminder();
          setStatus('backup-status', incMedia
            ? 'Đã xuất tệp sao lưu .json kèm ảnh cá nhân thành công.'
            : 'Đã xuất tệp sao lưu .json gọn nhẹ thành công.', 'ok');
        }
      });
    }

    var impBtn = $('import-backup-btn');
    var fileInp = $('import-backup-input');
    if (impBtn && fileInp) {
      impBtn.addEventListener('click', function () {
        fileInp.value = '';
        fileInp.click();
      });
      fileInp.addEventListener('change', function () {
        var f = fileInp.files && fileInp.files[0];
        if (!f) return;
        if (f.size > DB.MAX_BACKUP_BYTES) {
          setStatus('backup-status', 'Tệp vượt quá giới hạn an toàn cho phép.', 'error');
          return;
        }
        setStatus('backup-status', 'Đang kiểm tra tính toàn vẹn tệp sao lưu...', '');
        readFileAsText(f).then(function (text) {
          var check = DB.validateBackupJson(text);
          if (!check.ok) {
            setStatus('backup-status', check.error, 'error');
            return;
          }
          var isReplace = backupImportMode === 'replace';
          if (isReplace && !window.confirm('Chế độ Thay thế mọi thiết bị sẽ ghi đè toàn bộ tiến độ hiện tại và đồng bộ lên mọi thiết bị khác. Tiếp tục?')) {
            setStatus('backup-status', 'Đã hủy nhập sao lưu.', '');
            return;
          }
          var keepExt = true;
          if (check.schemaVersion === 1 && isReplace) {
            keepExt = window.confirm('Đây là tệp sao lưu bản v1. Bấm OK để giữ lại các ghi chú, nháp và nhật ký hiện có, hoặc Cancel để xóa sạch chúng.');
          }
          var importOpts = {
            mode: isReplace ? 'replace' : 'merge',
            bumpResetEpoch: isReplace,
            keepExtendedOnV1Import: keepExt
          };
          return DB.importBackupFromText(text, importOpts).then(function (res) {
            if (!res || !res.ok) {
              setStatus('backup-status', (res && res.error) || 'Không thể nhập sao lưu.', 'error');
              return;
            }
            reloadLocalCachesAndRefresh().then(function () {
              var syncApi = getSync();
              if (syncApi && typeof syncApi.syncNow === 'function') {
                var st = getCloudStatusSafe();
                if (st && st.authenticated) syncApi.syncNow({ force: true });
              }
            });
            setStatus('backup-status', 'Đã nhập sao lưu thành công (' + (isReplace ? 'thay thế mọi thiết bị' : 'gộp tiến độ') + ', v' + res.schemaVersion + ': ' + res.stats.completedDays + ' bài, ' + res.stats.masteredVocab + ' từ lõi, ' + res.stats.unresolvedMistakes + ' câu sai).', 'ok');
          });
        }).catch(function () {
          setStatus('backup-status', 'Không thể đọc tệp đã chọn.', 'error');
        });
      });
    }

    var clearBtn = $('clear-data-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        var st = getCloudStatusSafe();
        var confirmMsg = (st && st.authenticated)
          ? 'Xóa dữ liệu cục bộ trên máy này? Khi đồng bộ lại, dữ liệu từ tài khoản đám mây sẽ được tải về lại (muốn đặt lại mọi thiết bị hãy dùng nút Đặt lại tiến độ trên mọi thiết bị).'
          : 'Xóa toàn bộ tiến độ, SRS, nháp, ghi chú và thống kê trên thiết bị này? Hãy xuất bản sao lưu (.json) trước nếu cần giữ lại.';
        if (!window.confirm(confirmMsg)) return;
        DB.clearAllData().then(function (res) {
          if (res && res.ok === false) {
            setStatus('backup-status', res.error || 'Không thể xóa dữ liệu trên thiết bị.', 'error');
            return;
          }
          customMediaMap = {};
          mediaPrefs = {};
          refreshAll();
          setStatus('backup-status', 'Đã xóa dữ liệu học tập trên thiết bị này.', 'ok');
          showToast('Đã xóa dữ liệu trên máy này.');
        });
      });
    }

    var resetEverywhereBtn = $('reset-everywhere-btn');
    if (resetEverywhereBtn) {
      resetEverywhereBtn.addEventListener('click', function () {
        if (!window.confirm('Đặt lại toàn bộ tiến độ học tập về 0 trên máy này và MỌI thiết bị đang đồng bộ cùng tài khoản? Hãy xuất sao lưu (.json) trước nếu cần giữ lại.')) return;
        var resetP = (typeof DB.resetProgressEverywhere === 'function')
          ? DB.resetProgressEverywhere()
          : DB.clearAllData();
        Promise.resolve(resetP).then(function (res) {
          if (res && res.ok === false) {
            setStatus('backup-status', res.error || 'Không thể đặt lại tiến độ.', 'error');
            return;
          }
          mistakeInlineState.clear();
          syncAndDestroySrsSwipe(false);
          srsSession.meta = null;
          refreshAll();
          var syncApi = getSync();
          if (syncApi && typeof syncApi.syncNow === 'function') {
            var st = getCloudStatusSafe();
            if (st && st.authenticated) syncApi.syncNow({ force: true });
          }
          setStatus('backup-status', 'Đã đặt lại tiến độ trên mọi thiết bị.', 'ok');
          showToast('Đã đặt lại tiến độ trên mọi thiết bị.');
        });
      });
    }

    var manualSyncBtn = $('manual-sync-btn');
    if (manualSyncBtn) {
      manualSyncBtn.addEventListener('click', function () {
        var urlInp = $('acc-sync-url-input');
        var check = DB.validateSyncUrl(urlInp ? urlInp.value.trim() : '');
        if (!check.ok) { setStatus('sync-status', check.message, 'error'); return; }
        DB.updateProfile({ syncUrl: check.url });
        if (!check.url) {
          setStatus('sync-status', 'Chưa nhập địa chỉ Apps Script. Ứng dụng đang lưu 100% offline.', '');
          return;
        }
        setStatus('sync-status', 'Đang đồng bộ lên Google Sheets...', '');
        DB.syncNow(TOTAL_DAYS).then(function (res) {
          setStatus('sync-status', res.message, res.ok ? 'ok' : 'error');
        });
      });
    }

    if (AUDIO && typeof AUDIO.onVoicesChanged === 'function') {
      AUDIO.onVoicesChanged(renderAccentSelector);
    }
  }

  /* ---------- Stage Skip Modal Events ---------- */
  function initStageSkipEvents() {
    var modal = $('stage-skip-modal');
    var openBtn = $('open-stage-skip-btn');
    if (openBtn && modal) {
      openBtn.addEventListener('click', function () {
        renderStageSkipModal();
        openModal(modal, openBtn);
      });
    }
    ['close-stage-skip-btn', 'done-stage-skip-btn'].forEach(function (id) {
      var b = $(id);
      if (b && modal) b.addEventListener('click', function () { closeModal(modal); });
    });
    if (modal) {
      each(modal.querySelectorAll('[data-close-modal]'), function (el) {
        el.addEventListener('click', function () { closeModal(modal); });
      });
    }
  }

  /* ---------- Refresh & Bootstrap ---------- */
  function refreshAll() {
    renderTopbarMeta();
    refreshBackupReminder();
    if (activeTab === 'today') renderToday();
    else if (activeTab === 'roadmap') renderRoadmap();
    else if (activeTab === 'review') {
      if (activeReviewSubtab === 'vocab' && VOCAB_LIST) {
        if (suppressNextVocabBankRebuild) {
          suppressNextVocabBankRebuild = false;
        } else {
          renderVocabBank();
        }
      } else if (activeReviewSubtab === 'srs') {
        renderMemoryVault();
        if (!suppressSrsRerender && !srsSwipeCtrl) {
          renderSrsCard();
        }
        renderMistakeBankList();
      }
    } else if (activeTab === 'profile') renderProfile();
    suppressNextVocabBankRebuild = false;
  }

  function init() {
    initScrolledHeader();
    initTheme();
    initServiceWorker();
    initDbStatusBanner();
    initBackupReminder();
    initMigrationReceiver();
    initRouter();
    initTodayEvents();
    initRoadmap();
    initSrsEvents();
    initMistakeBankEvents();
    initVocabBankEvents();
    initDrillEvents();
    initProfileEvents();
    initStageSkipEvents();
    initMediaDialogEvents();
    initAuthDialogEvents();

    var heroSpeakBtn = $('hero-vocab-speak');
    if (heroSpeakBtn) {
      heroSpeakBtn.addEventListener('click', function () {
        var w = heroSpeakBtn.getAttribute('data-speak');
        if (w) speakText(w);
      });
    }
    var clueSpeakBtn = $('recall-clue-speak');
    if (clueSpeakBtn) {
      clueSpeakBtn.addEventListener('click', function () {
        var w = clueSpeakBtn.getAttribute('data-speak');
        if (w) speakText(w);
      });
    }

    var heroAnchorBtn = $('hero-vocab-anchor-btn');
    if (heroAnchorBtn) {
      heroAnchorBtn.addEventListener('click', function () {
        var vid = heroAnchorBtn.getAttribute('data-change-media');
        ensureVocabLoaded().then(function () {
          var vObj = (vid && VOCAB_BY_VID[vid]) || (vid && VOCAB_BY_WORD[vid]);
          if (vObj) openMediaDialogForVocab(vObj, heroAnchorBtn);
        });
      });
    }

    Promise.all([DATA.getIndex(), DB.ready]).then(function (pair) {
      INDEX = pair[0];
      DAYS = Array.isArray(INDEX && INDEX.days) ? INDEX.days : [];
      TOTAL_DAYS = DAYS.length || 180;

      if (INDEX && INDEX.qidRevisions && typeof DB.reconcileQidRevisions === 'function') {
        DB.reconcileQidRevisions(INDEX.qidRevisions);
      }

      var loading = $('app-loading');
      if (loading) loading.hidden = true;

      syncMediaPrefsFromDb();
      applyTheme(DB.getTheme());
      applyFontSize(DB.getSetting('fontSize'));
      syncReviewModeUI();

      DATA.getLegacyIdMap().then(function (map) {
        if (map && Object.keys(map).length) {
          DB.migrateLegacyMistakes(map);
        }
      }).catch(function () {});

      var syncApi = getSync();
      if (syncApi && typeof syncApi.onStatusChange === 'function') {
        syncApi.onStatusChange(function () {
          renderTopbarAccountBtn();
          if (activeTab === 'profile') renderProfileCloudSection();
          if (isAuthDialogOpen() && authDialogView === 'account') renderAuthAccountView();
        });
      }

      return loadCustomMediaMap().then(function () {
        var route = parseHashRoute();
        renderTopbarMeta();
        refreshBackupReminder();
        activateTab(route.tab, route.sub, false, route.params);
        if (syncApi && typeof syncApi.pullOnStartup === 'function') {
          syncApi.pullOnStartup();
        }
      });
    }).then(function () {
      DB.subscribe(function () {
        syncMediaPrefsFromDb();
        applyTheme(DB.getTheme());
        applyFontSize(DB.getSetting('fontSize'));
        refreshAll();
      });
    }).catch(function (err) {
      var loading = $('app-loading');
      if (loading) {
        loading.classList.add('notice-error');
        loading.textContent = 'Không thể tải dữ liệu giáo trình: ' + ((err && err.message) || 'Lỗi mạng hoặc cache.');
      }
    });

    window.addEventListener('pageshow', function (e) {
      if (e.persisted && DB.reload) DB.reload();
    });
    window.addEventListener('pagehide', function () {
      syncAndDestroySrsSwipe(true);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        if (srsSwipeCtrl && typeof srsSwipeCtrl.flush === 'function') srsSwipeCtrl.flush();
        DB.syncOnHidden(TOTAL_DAYS);
      }
    });
  }

  window.EngApp = {
    buildPayload: function () { return DB.buildSyncPayload(TOTAL_DAYS); },
    syncNow: function () { return DB.syncNow(TOTAL_DAYS); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
