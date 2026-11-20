/* English Learning App: Roadmap, Study Desk, Mistake Bank SRS & Offline DB Backup Controller (index.html)
 * Backed by window.EngDB (Dexie IndexedDB + write-through localStorage + strict .json backup).
 */
(function () {
  'use strict';

  var CUR = window.ENGLISH_CURRICULUM || { days: [], stages: [], meta: {} };
  var DAYS = CUR.days || [];
  var TOTAL_DAYS = DAYS.length || 180;
  var DB = window.EngDB;

  var STAGE_NAMES = {
    1: 'Chặng 1 · Nền tảng A1 (A1 Foundation)',
    2: 'Chặng 2 · Xây dựng câu A2 (A2 Building Blocks)',
    3: 'Chặng 3 · Cầu nối Trung cấp A2+ (A2+ Bridge)',
    4: 'Chặng 4 · Làm chủ B1 (B1 Mastery)',
    5: 'Chặng 5 · Bứt phá Trung cấp B1+ (B1+ Upper-Intermediate)',
    6: 'Chặng 6 · Tinh thông Học thuật B2 (B2 Academic Mastery)'
  };

  var PART_LABELS = {
    mc: 'Trắc nghiệm',
    fill: 'Điền từ',
    build: 'Ghép câu',
    trans: 'Viết lại câu',
    review: 'Ôn tập'
  };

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
  function stripHtml(s) { return String(s == null ? '' : s).replace(/<[^>]*>/g, ' '); }
  function setText(id, v) { var el = $(id); if (el) el.textContent = v; }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function closest(el, sel) { return el && el.closest ? el.closest(sel) : null; }
  function icon(name) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  function vocabKey(en) { return String(en || '').trim().toLowerCase(); }

  /* ---------- derived data ---------- */
  var EX_FIELDS = ['multipleChoice', 'fillBlank', 'sentenceBuild', 'transformation', 'review'];
  function dayVocabCount(d) { return (d.vocab || []).length; }
  function dayQuestionCount(d) {
    var e = d.exercises || {};
    return EX_FIELDS.reduce(function (n, k) { return n + ((e[k] || []).length); }, 0);
  }
  function hasDialogue(d) { return !!(d.dialogue && d.dialogue.lines && d.dialogue.lines.length); }
  function scoreText(day) {
    var sc = DB.getDayScoresMap()[day];
    if (!sc) return '';
    return sc.score + '/' + sc.total;
  }
  function dayHaystack(d) {
    var parts = [d.title, d.titleEn, d.dailyGoal, d.cefr, 'day ' + d.day, 'ngay ' + d.day];
    if (d.grammar) parts.push(d.grammar.point);
    (d.vocab || []).forEach(function (v) { parts.push(v.en, v.vi); });
    return norm(stripHtml(parts.join(' | ')));
  }
  var HAY = {};
  DAYS.forEach(function (d) { HAY[d.day] = dayHaystack(d); });

  /* ---------- theme ---------- */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var btn = $('theme-toggle');
    if (btn) btn.setAttribute('aria-pressed', t === 'dark' ? 'true' : 'false');
  }
  function initTheme() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t !== 'dark' && t !== 'light') t = DB.getTheme();
    applyTheme(t);
    var btn = $('theme-toggle');
    if (btn) btn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      DB.setTheme(next);
      applyTheme(next);
    });
  }

  /* ---------- speech ---------- */
  var speakTimer = null;
  function pickVoice() {
    try {
      var vs = window.speechSynthesis.getVoices() || [], pick = null, k;
      for (k = 0; k < vs.length && !pick; k++) if (/^en[-_]US$/i.test(vs[k].lang || '')) pick = vs[k];
      for (k = 0; k < vs.length && !pick; k++) if (/^en/i.test(vs[k].lang || '')) pick = vs[k];
      return pick;
    } catch (e) { return null; }
  }
  function speak(text) {
    if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance === 'undefined' || !text) return;
    clearTimeout(speakTimer);
    try { window.speechSynthesis.cancel(); } catch (e) {}
    speakTimer = setTimeout(function () {
      try {
        var u = new SpeechSynthesisUtterance(String(text));
        u.lang = 'en-US';
        u.rate = 0.9;
        var v = pickVoice();
        if (v) u.voice = v;
        if (window.speechSynthesis.paused && window.speechSynthesis.resume) window.speechSynthesis.resume();
        window.speechSynthesis.speak(u);
      } catch (e) {}
    }, 60);
  }

  /* ---------- modals ---------- */
  var lastOpener = null;
  function openModal(el, opener) {
    if (!el) return;
    lastOpener = opener || document.activeElement;
    el.hidden = false;
    document.body.classList.add('modal-open');
    var first = el.querySelector('input:not([hidden]), select, button:not([data-close-modal])');
    if (first && first.focus) setTimeout(function () { first.focus(); }, 0);
  }
  function closeModal(el) {
    if (!el || el.hidden) return;
    el.hidden = true;
    if (!document.querySelector('.modal:not([hidden])')) document.body.classList.remove('modal-open');
    if (lastOpener && lastOpener.focus) { try { lastOpener.focus(); } catch (e) {} }
  }
  function wireModal(el, openBtnId, closeIds, onOpen) {
    if (!el) return;
    var openBtn = $(openBtnId);
    if (openBtn) openBtn.addEventListener('click', function () {
      if (onOpen) onOpen();
      openModal(el, openBtn);
    });
    closeIds.forEach(function (id) {
      var b = $(id);
      if (b) b.addEventListener('click', function () { closeModal(el); });
    });
    each(el.querySelectorAll('[data-close-modal]'), function (b) {
      b.addEventListener('click', function () { closeModal(el); });
    });
  }
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    each(document.querySelectorAll('.modal:not([hidden])'), closeModal);
  });

  /* ---------- header stats & mistake badge ---------- */
  function renderStats() {
    setText('streak-count', String(DB.getStreak()));
    setText('completed-count', DB.getCompletedDays().length + '/' + TOTAL_DAYS);
    var nm = (DB.getProfile().name || '').trim();
    setText('student-name-label', nm || 'Học viên');

    var unresolved = DB.getUnresolvedMistakeCount();
    var pill = $('mistake-badge-count');
    if (pill) {
      pill.hidden = unresolved === 0;
      pill.textContent = String(unresolved);
    }
    var todayMistakeBtn = $('today-mistake-btn');
    if (todayMistakeBtn) {
      todayMistakeBtn.hidden = unresolved === 0;
      setText('today-mistake-label', 'Ôn ' + unresolved + ' câu sai');
    }
  }

  /* ---------- today card ---------- */
  function pickToday() {
    var done = DB.getCompletedDays();
    var last = DB.getLastDay();
    if (last && done.indexOf(last) === -1) return last;
    for (var i = (last || 0) + 1; i <= TOTAL_DAYS; i++) if (done.indexOf(i) === -1) return i;
    for (var j = 1; j <= TOTAL_DAYS; j++) if (done.indexOf(j) === -1) return j;
    return last || 1;
  }

  function renderToday() {
    var n = pickToday();
    var d = DAYS[n - 1];
    if (!d) return;
    var done = DB.getCompletedDays().indexOf(d.day) !== -1;
    var last = DB.getLastDay();
    setText('today-day-badge', pad2(d.day));
    var todayLabel = done ? 'Ôn lại bài đã xong' : (last === d.day ? 'Tiếp tục bài đang học' : 'Bài học hôm nay');
    if (d.isPractice) {
      todayLabel = 'Ngày bài tập ôn luyện (Ôn Ngày ' + pad2(d.reviewOfDay || (d.day - 1)) + ')';
    }
    setText('today-label-text', todayLabel);
    var cefr = $('today-cefr');
    if (cefr) { cefr.textContent = d.cefr; cefr.setAttribute('data-cefr', d.cefr); }
    setText('today-title', d.title + (d.titleEn ? ' / ' + d.titleEn : ''));
    setText('today-goal', d.dailyGoal || '');
    setText('today-vocab-count', dayVocabCount(d) + ' từ mới');
    setText('today-grammar-note', 'Công thức & cấu trúc');
    setText('today-dialogue-note', hasDialogue(d) ? (d.dialogue.lines.length + ' câu hội thoại') : 'bài thi, không có hội thoại');
    setText('today-practice-count', dayQuestionCount(d) + ' câu hỏi');
    setText('today-minutes', 'Khoảng ' + (d.estimatedMinutes || 20) + ' phút');
    var btn = $('today-start-btn');
    if (btn) {
      btn.setAttribute('href', 'lesson.html?day=' + d.day);
      var label = btn.querySelector('.btn-label');
      var txt = done ? 'Ôn lại Day ' + pad2(d.day) : (last === d.day ? 'Tiếp tục Day ' + pad2(d.day) : 'Bắt đầu Day ' + pad2(d.day));
      if (label) label.textContent = txt; else btn.textContent = txt;
    }
    var card = $('today-card');
    if (card) card.setAttribute('data-day', String(d.day));
    return n;
  }

  /* ---------- roadmap ---------- */
  var filterState = { stage: 'all', q: '' };

  function dayVisible(d, doneList) {
    var done = doneList.indexOf(d.day) !== -1;
    var st = filterState.stage;
    if (st === 'practice' && !d.isPractice) return false;
    if (st === 'exam' && !d.isExam) return false;
    if (st === 'completed' && !done) return false;
    if (/^[1-6]$/.test(st) && String(d.stage) !== st) return false;
    if (filterState.q) {
      var q = norm(filterState.q).trim();
      if (q && HAY[d.day].indexOf(q) === -1) return false;
    }
    return true;
  }

  function dayCardHtml(d, todayNo, doneList) {
    var done = doneList.indexOf(d.day) !== -1;
    var sc = scoreText(d.day);
    var status = '';
    var reviewDayStr = pad2(d.reviewOfDay || (d.day - 1));
    if (done) status = '<span class="day-status">' + icon('check') + 'Hoàn thành</span>';
    else if (d.isExam) status = '<span class="day-status">Bài thi Cột mốc</span>';
    else if (d.isPractice) status = '<span class="day-status">Bài tập ôn luyện · Ngày ' + reviewDayStr + '</span>';
    else if (d.day === todayNo) status = '<span class="day-status">Bài học hôm nay</span>';
    else status = '<span class="day-status">' + dayVocabCount(d) + ' từ · ' + dayQuestionCount(d) + ' câu hỏi</span>';
    var cls = 'day-card' + (done ? ' is-done' : '') + (d.isPractice ? ' is-practice' : '') + (d.isExam ? ' is-exam' : '') + (d.day === todayNo ? ' is-today' : '');
    var extraDoneBadge = '';
    if (done && d.isExam) extraDoneBadge = '<span class="day-status">Bài thi Cột mốc</span>';
    else if (done && d.isPractice) extraDoneBadge = '<span class="day-status">Bài tập ôn luyện · Ngày ' + reviewDayStr + '</span>';
    return '<li><a class="' + cls + '" href="lesson.html?day=' + d.day + '" data-day="' + d.day + '"' + (d.day === todayNo ? ' aria-current="step"' : '') + '>' +
      '<span class="day-num">Day ' + pad2(d.day) + '</span>' +
      '<span class="cefr-tag">' + esc(d.cefr) + '</span>' +
      '<span class="day-title">' + esc(d.title) + '</span>' +
      '<span class="day-title-en">' + esc(d.titleEn || '') + '</span>' +
      '<span class="day-goal">' + esc(d.dailyGoal || '') + '</span>' +
      '<span class="day-meta">' + status + extraDoneBadge +
        (sc ? '<span class="day-score" title="Điểm cao nhất">' + esc(sc) + '</span>' : '') + '</span>' +
    '</a></li>';
  }

  function renderRoadmap() {
    var box = $('roadmap-container');
    if (!box) return;
    var todayNo = pickToday();
    var html = '';
    var shown = 0;
    var doneList = DB.getCompletedDays();
    [1, 2, 3, 4, 5, 6].forEach(function (stageNo) {
      var all = DAYS.filter(function (d) { return d.stage === stageNo; });
      var days = all.filter(function (d) { return dayVisible(d, doneList); });
      if (!days.length) return;
      shown += days.length;
      var doneCount = all.filter(function (d) { return doneList.indexOf(d.day) !== -1; }).length;
      var first = all[0], last = all[all.length - 1];
      html += '<section class="stage" data-stage="' + stageNo + '" aria-labelledby="stage-h-' + stageNo + '">' +
        '<header class="stage-head">' +
          '<h3 class="stage-title" id="stage-h-' + stageNo + '">' + esc(STAGE_NAMES[stageNo] || ('Stage ' + stageNo)) + '</h3>' +
          '<p class="stage-range">Ngày ' + (first ? first.day : '') + ' đến ' + (last ? last.day : '') + ', xong ' + doneCount + ' trên ' + all.length + '</p>' +
        '</header>' +
        '<ol class="day-list">' + days.map(function (d) { return dayCardHtml(d, todayNo, doneList); }).join('') + '</ol>' +
      '</section>';
    });
    box.innerHTML = html;
    var empty = $('roadmap-empty');
    if (empty) empty.hidden = shown > 0;

    var allChip = document.querySelector('#stage-filters [data-stage="all"]');
    if (allChip) allChip.textContent = 'Tất cả (' + TOTAL_DAYS + ')';
    var n = doneList.length;
    setText('roadmap-progress-text', n + ' trên ' + TOTAL_DAYS + ' ngày');
    var bar = $('roadmap-progress-bar');
    if (bar) bar.style.width = Math.round(n / TOTAL_DAYS * 100) + '%';
  }

  function initFilters() {
    var bar = $('stage-filters');
    if (bar) {
      bar.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-stage]');
        if (!btn || !bar.contains(btn)) return;
        filterState.stage = btn.getAttribute('data-stage');
        each(bar.querySelectorAll('[data-stage]'), function (b) {
          var on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderRoadmap();
      });
    }
    var search = $('lesson-search');
    if (search) search.addEventListener('input', function () {
      filterState.q = search.value || '';
      renderRoadmap();
    });
  }

  /* ---------- vocabulary bank ---------- */
  var ALL_VOCAB = [];
  var SEEN_VOCAB = {};
  DAYS.forEach(function (d) {
    (d.vocab || []).forEach(function (v) {
      if (!v || !v.en) return;
      var key = vocabKey(v.en);
      if (SEEN_VOCAB[key]) return;
      SEEN_VOCAB[key] = true;
      ALL_VOCAB.push({ day: d.day, cefr: d.cefr, en: v.en, pos: v.pos, ipa: v.ipa, vi: v.vi, example: v.example });
    });
  });
  var vocabState = { q: '', cefr: 'all' };

  function renderVocab() {
    var list = $('vocab-list');
    if (!list) return;
    var mastered = DB.getMasteredVocab();
    var q = norm(vocabState.q).trim();
    var items = ALL_VOCAB.filter(function (v) {
      var f = vocabState.cefr;
      if (f === 'mastered') { if (mastered.indexOf(vocabKey(v.en)) === -1) return false; }
      else if (f === 'unmastered') { if (mastered.indexOf(vocabKey(v.en)) !== -1) return false; }
      else if (f !== 'all' && v.cefr !== f) return false;
      if (q && norm([v.en, v.vi, v.example, v.pos].join(' ')).indexOf(q) === -1) return false;
      return true;
    });
    setText('vocab-count', items.length + ' trên ' + ALL_VOCAB.length + ' từ, đã thuộc ' + mastered.length);
    if (!items.length) {
      list.innerHTML = '<li class="empty">Không có từ vựng nào khớp.</li>';
      return;
    }
    list.innerHTML = items.map(function (v) {
      var isM = mastered.indexOf(vocabKey(v.en)) !== -1;
      return '<li class="vocab-item' + (isM ? ' is-mastered' : '') + '">' +
        '<div class="vocab-main">' +
          '<span class="vocab-word">' + esc(v.en) + '</span>' +
          '<span class="vocab-pos">' + esc(v.pos || '') + '</span>' +
          '<span class="vocab-ipa">' + esc(v.ipa || '') + '</span>' +
          '<span class="cefr-tag">' + esc(v.cefr) + '</span>' +
          '<span class="cefr-tag vocab-day" title="Từ này thuộc bài Day ' + pad2(v.day) + '">Day ' + pad2(v.day) + '</span>' +
        '</div>' +
        '<p class="vocab-vi">' + esc(v.vi || '') + '</p>' +
        (v.example ? '<p class="vocab-example">' + esc(v.example) + '</p>' : '') +
        '<div class="vocab-actions">' +
          '<button type="button" class="btn btn-icon btn-sm" data-speak="' + esc(v.en) + '" aria-label="Phát âm ' + esc(v.en) + '">' + icon('speaker') + '</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-master="' + esc(v.en) + '" data-day="' + v.day + '" data-cefr="' + esc(v.cefr) + '" aria-pressed="' + (isM ? 'true' : 'false') + '">Đã thuộc</button>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  function initVocab() {
    var modal = $('vocab-modal');
    wireModal(modal, 'open-vocab-bank', ['close-vocab-btn'], renderVocab);

    var search = $('vocab-search');
    if (search) search.addEventListener('input', function () { vocabState.q = search.value; renderVocab(); });
    var sel = $('vocab-cefr-filter');
    if (sel) sel.addEventListener('change', function () { vocabState.cefr = sel.value || 'all'; renderVocab(); });

    var list = $('vocab-list');
    if (list) list.addEventListener('click', function (ev) {
      var sp = closest(ev.target, '[data-speak]');
      if (sp) { speak(sp.getAttribute('data-speak')); return; }
      var mb = closest(ev.target, '[data-master]');
      if (mb) {
        var word = mb.getAttribute('data-master');
        var dayNo = parseInt(mb.getAttribute('data-day'), 10) || 1;
        var cefr = mb.getAttribute('data-cefr') || 'A1';
        var on = DB.toggleVocabMastered(word, { day: dayNo, cefr: cefr });
        mb.setAttribute('aria-pressed', on ? 'true' : 'false');
        var row = closest(mb, '.vocab-item');
        if (row) row.classList.toggle('is-mastered', on);
        setText('vocab-count', document.querySelectorAll('#vocab-list .vocab-item').length + ' trên ' + ALL_VOCAB.length + ' từ, đã thuộc ' + DB.getMasteredVocab().length);
        scheduleSync();
      }
    });
  }

  /* ---------- Mistake Bank & SRS Review Modal (#mistake-modal) ---------- */
  var mistakeState = { q: '', filter: 'unresolved' };

  function renderMistakes() {
    var list = $('mistake-list');
    if (!list) return;
    var all = DB.getMistakes();
    var now = Date.now();
    var q = norm(mistakeState.q).trim();

    var unresolvedTotal = all.filter(function (m) { return !m.resolved; }).length;
    var resolvedTotal = all.length - unresolvedTotal;

    var items = all.filter(function (m) {
      var f = mistakeState.filter;
      var dueTs = Date.parse(m.nextReviewAt || '') || 0;
      if (f === 'unresolved' && m.resolved) return false;
      if (f === 'due' && m.resolved && dueTs > now) return false;
      if (f === 'resolved' && !m.resolved) return false;
      if (q) {
        var hay = norm([m.prompt, m.answer, m.hint, m.cefr, 'day ' + m.day, 'ngay ' + m.day].join(' '));
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    setText('mistake-count', 'Hiện ' + items.length + ' câu · Cần khắc phục: ' + unresolvedTotal + ' · Đã khắc phục: ' + resolvedTotal);

    if (!all.length) {
      list.innerHTML = '<li class="empty">Chưa có câu sai nào được lưu. Khi bạn nộp bài ở Bước 4 (Bài tập), các câu trả lời chưa đúng sẽ tự động lưu vào Sổ tay SRS này để bạn ôn lại.</li>';
      return;
    }
    if (!items.length) {
      list.innerHTML = '<li class="empty">' + (mistakeState.filter === 'unresolved' && unresolvedTotal === 0
        ? 'Tuyệt vời! Bạn đã khắc phục hết các câu sai cần ôn. Chọn "Đã khắc phục" hoặc "Tất cả" ở trên để xem lại lịch sử SRS.'
        : 'Không có câu hỏi nào khớp với bộ lọc hiện tại.') + '</li>';
      return;
    }

    list.innerHTML = items.map(function (m) {
      var partName = PART_LABELS[m.part] || m.part;
      var isMc = m.part === 'mc' && Array.isArray(m.options) && m.options.length > 0;
      var answerWidget = '';
      if (isMc) {
        answerWidget =
          '<div class="mistake-options" role="radiogroup" aria-label="Chọn lại đáp án">' +
            m.options.map(function (opt, idx) {
              return '<label class="opt"><input type="radio" name="mk-opt-' + esc(m.id) + '" value="' + esc(opt) + '">' +
                '<span>' + esc(opt) + '</span></label>';
            }).join('') +
          '</div>' +
          '<div class="mistake-input-row">' +
            '<button type="button" class="btn btn-primary btn-sm" data-check-mistake="' + esc(m.id) + '">Kiểm tra &amp; cập nhật SRS</button>' +
          '</div>';
      } else {
        answerWidget =
          '<div class="mistake-input-row">' +
            '<input type="text" class="input" data-mistake-input="' + esc(m.id) + '" placeholder="Nhập lại câu trả lời đúng..." autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">' +
            '<button type="button" class="btn btn-primary btn-sm" data-check-mistake="' + esc(m.id) + '">Kiểm tra</button>' +
          '</div>';
      }

      return '<li class="mistake-card' + (m.resolved ? ' is-resolved' : '') + '" data-mistake-card="' + esc(m.id) + '">' +
        '<div class="mistake-meta">' +
          '<span class="cefr-tag">Day ' + pad2(m.day) + '</span>' +
          '<span class="cefr-tag">' + esc(m.cefr) + '</span>' +
          '<span class="cefr-tag vocab-day">' + esc(partName) + '</span>' +
          '<span class="cefr-tag srs-tag" data-srs-badge="' + esc(m.id) + '">' +
            (m.resolved ? 'Đã khắc phục · SRS Hộp ' + (m.box || 2) : 'Cần ôn · Sai ' + (m.wrongCount || 1) + ' lần · Hộp ' + (m.box || 1)) +
          '</span>' +
          '<a class="mistake-day-link" href="lesson.html?day=' + m.day + '#practice">Mở bài Day ' + pad2(m.day) + ' →</a>' +
        '</div>' +
        '<p class="mistake-prompt">' + esc(m.prompt) + '</p>' +
        (m.hint ? '<p class="mistake-sub"><strong>Gợi ý:</strong> ' + esc(m.hint) + '</p>' : '') +
        (m.userAnswer ? '<p class="mistake-sub">Lần sai gần nhất bạn trả lời: <s>' + esc(m.userAnswer) + '</s></p>' : '') +
        '<div class="mistake-form">' + answerWidget + '</div>' +
        '<p class="mistake-feedback" data-mistake-fb="' + esc(m.id) + '" aria-live="polite"></p>' +
      '</li>';
    }).join('');
  }

  function handleCheckMistake(id, card) {
    if (!id || !card) return;
    var val = '';
    var txtInput = card.querySelector('[data-mistake-input]');
    if (txtInput) {
      val = txtInput.value || '';
    } else {
      var checked = card.querySelector('input[type="radio"]:checked');
      val = checked ? checked.value : '';
    }
    var fb = card.querySelector('[data-mistake-fb]');
    if (!val.trim()) {
      if (fb) {
        fb.className = 'mistake-feedback is-bad';
        fb.textContent = 'Vui lòng nhập hoặc chọn câu trả lời trước khi kiểm tra.';
      }
      return;
    }

    var res = DB.submitMistakeReview(id, val);
    if (res.notFound) return;

    var badge = card.querySelector('[data-srs-badge]');
    if (res.ok) {
      card.classList.add('is-resolved');
      if (badge) badge.textContent = 'Đã khắc phục · SRS Hộp ' + res.mistake.box;
      if (fb) {
        fb.className = 'mistake-feedback is-ok';
        fb.textContent = 'Chính xác! Đã nâng lên SRS Hộp ' + res.mistake.box + ' và đánh dấu Đã khắc phục.';
      }
      each(card.querySelectorAll('input'), function (inp) { inp.disabled = true; });
      var chkBtn = card.querySelector('[data-check-mistake]');
      if (chkBtn) {
        chkBtn.disabled = true;
        chkBtn.textContent = 'Đã hoàn thành ôn tập';
      }
    } else {
      card.classList.remove('is-resolved');
      if (badge) badge.textContent = 'Cần ôn · Sai ' + res.mistake.wrongCount + ' lần · Hộp 1';
      if (fb) {
        fb.className = 'mistake-feedback is-bad';
        fb.textContent = 'Chưa đúng. Đáp án chuẩn: "' + res.expected + '". Câu hỏi được giữ ở SRS Hộp 1 để bạn luyện tiếp.';
      }
    }
    renderStats();
    var all = DB.getMistakes();
    var unres = all.filter(function (m) { return !m.resolved; }).length;
    var shownCards = document.querySelectorAll('#mistake-list [data-mistake-card]').length;
    setText('mistake-count', 'Hiện ' + shownCards + ' câu · Cần khắc phục: ' + unres + ' · Đã khắc phục: ' + (all.length - unres));
    scheduleSync();
  }

  function initMistakes() {
    var modal = $('mistake-modal');
    wireModal(modal, 'open-mistake-bank', ['close-mistake-btn'], function () {
      if (DB.getUnresolvedMistakeCount() === 0 && DB.getMistakes().length > 0 && mistakeState.filter === 'unresolved') {
        var selEl = $('mistake-filter');
        if (selEl) { selEl.value = 'all'; mistakeState.filter = 'all'; }
      }
      renderMistakes();
    });

    var todayMistakeBtn = $('today-mistake-btn');
    if (todayMistakeBtn) {
      todayMistakeBtn.addEventListener('click', function () {
        var selEl = $('mistake-filter');
        if (selEl) { selEl.value = 'unresolved'; mistakeState.filter = 'unresolved'; }
        renderMistakes();
        openModal(modal, todayMistakeBtn);
      });
    }

    var search = $('mistake-search');
    if (search) search.addEventListener('input', function () {
      mistakeState.q = search.value || '';
      renderMistakes();
    });

    var sel = $('mistake-filter');
    if (sel) sel.addEventListener('change', function () {
      mistakeState.filter = sel.value || 'unresolved';
      renderMistakes();
    });

    var list = $('mistake-list');
    if (list) {
      list.addEventListener('click', function (ev) {
        var btn = closest(ev.target, '[data-check-mistake]');
        if (!btn) return;
        var id = btn.getAttribute('data-check-mistake');
        var card = closest(btn, '[data-mistake-card]');
        handleCheckMistake(id, card);
      });
      list.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        var inp = closest(ev.target, '[data-mistake-input]');
        if (!inp) return;
        ev.preventDefault();
        var id = inp.getAttribute('data-mistake-input');
        var card = closest(inp, '[data-mistake-card]');
        handleCheckMistake(id, card);
      });
    }
  }

  /* ---------- Profile, Local IndexedDB Backup & Hardened Sync ---------- */
  var syncTimer = null;

  function setStatus(id, msg, kind) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.remove('is-error', 'is-ok');
    if (kind === 'error') el.classList.add('is-error');
    else if (kind === 'ok') el.classList.add('is-ok');
  }

  function renderDbStatsInModal() {
    var st = DB.getStats();
    setText('db-stat-days', st.completedDays + '/' + TOTAL_DAYS);
    setText('db-stat-vocab', String(st.masteredVocab));
    setText('db-stat-mistakes', String(st.unresolvedMistakes));
    setText('db-storage-mode', st.storageMode);
  }

  function syncNow() {
    var url = DB.getSyncUrl();
    if (!url) {
      setStatus('sync-status', 'Chưa cấu hình Google Sheets — tiến độ đang lưu an toàn 100% offline trên thiết bị.', '');
      return Promise.resolve(false);
    }
    setStatus('sync-status', 'Đang đồng bộ lên Google Sheets...', '');
    return DB.syncNow(TOTAL_DAYS).then(function (res) {
      setStatus('sync-status', res.message, res.ok ? 'ok' : 'error');
      return !!res.ok;
    });
  }

  function scheduleSync() {
    if (!DB.getSyncUrl()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 1500);
  }

  function readFileAsText(file) {
    if (file && typeof file.text === 'function') {
      return file.text();
    }
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('Read error')); };
      reader.readAsText(file, 'utf-8');
    });
  }

  function initAccount() {
    var modal = $('account-modal');
    var nameInput = $('acc-name-input');
    var urlInput = $('acc-sync-url-input');
    var fileInput = $('import-backup-input');

    function fillModal() {
      var p = DB.getProfile();
      if (nameInput) nameInput.value = p.name || '';
      if (urlInput) urlInput.value = p.syncUrl || '';
      renderDbStatsInModal();
      setStatus('backup-status', '', '');
      setStatus('sync-status', '', '');
    }

    function validateAndSaveInputs() {
      var rawName = nameInput ? nameInput.value.trim() : '';
      var rawUrl = urlInput ? urlInput.value.trim() : '';
      var urlCheck = DB.validateSyncUrl(rawUrl);
      if (!urlCheck.ok) {
        var details = modal && modal.querySelector('.sync-details');
        if (details) details.open = true;
        setStatus('sync-status', urlCheck.message, 'error');
        if (urlInput && urlInput.focus) urlInput.focus();
        return false;
      }
      var res = DB.updateProfile({ name: rawName, syncUrl: urlCheck.url });
      if (!res.ok) {
        setStatus('sync-status', res.error, 'error');
        return false;
      }
      renderStats();
      return true;
    }

    wireModal(modal, 'open-account-modal', ['close-account-btn', 'close-account-x-btn'], fillModal);

    var saveBtn = $('save-account-btn');
    if (saveBtn) saveBtn.addEventListener('click', function () {
      if (!validateAndSaveInputs()) return;
      if (DB.getSyncUrl()) {
        syncNow().then(function () { closeModal(modal); });
      } else {
        closeModal(modal);
      }
    });

    var manualBtn = $('manual-sync-btn');
    if (manualBtn) manualBtn.addEventListener('click', function () {
      if (!validateAndSaveInputs()) return;
      syncNow();
    });

    var exportBtn = $('export-backup-btn');
    if (exportBtn) exportBtn.addEventListener('click', function () {
      validateAndSaveInputs();
      var ok = DB.exportBackupToFile();
      if (ok) {
        setStatus('backup-status', 'Đã xuất tệp sao lưu .json về máy thành công.', 'ok');
      }
    });

    var importBtn = $('import-backup-btn');
    if (importBtn && fileInput) {
      importBtn.addEventListener('click', function () {
        fileInput.value = '';
        fileInput.click();
      });
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        if (f.size > DB.MAX_BACKUP_BYTES) {
          setStatus('backup-status', 'Tệp vượt quá giới hạn an toàn 5 MB. Đã từ chối nhập.', 'error');
          fileInput.value = '';
          return;
        }
        setStatus('backup-status', 'Đang kiểm tra cấu trúc và nhập dữ liệu...', '');
        readFileAsText(f)
          .then(function (text) { return DB.importBackupFromText(text); })
          .then(function (res) {
            fileInput.value = '';
            if (!res.ok) {
              setStatus('backup-status', res.error, 'error');
              return;
            }
            applyTheme(DB.getTheme());
            fillModal();
            refreshAll();
            setStatus('backup-status', 'Đã khôi phục dữ liệu thành công (' + res.stats.completedDays + ' bài hoàn thành, ' + res.stats.masteredVocab + ' từ vựng, ' + res.stats.unresolvedMistakes + ' câu sai cần ôn).', 'ok');
          })
          .catch(function () {
            fileInput.value = '';
            setStatus('backup-status', 'Không thể đọc tệp sao lưu đã chọn.', 'error');
          });
      });
    }

    var clearBtn = $('clear-data-btn');
    if (clearBtn) clearBtn.addEventListener('click', function () {
      var ok = window.confirm('Bạn có chắc chắn muốn xoá toàn bộ tiến độ, điểm số, từ vựng SRS và sổ tay câu sai trên thiết bị này? Hãy xuất bản sao lưu (.json) trước nếu muốn giữ lại.');
      if (!ok) return;
      DB.clearAllData().then(function () {
        fillModal();
        refreshAll();
        setStatus('backup-status', 'Đã xoá toàn bộ dữ liệu học tập trên thiết bị này.', 'ok');
      });
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        DB.syncOnHidden(TOTAL_DAYS);
      }
    });
  }

  /* ---------- init ---------- */
  function refreshAll() {
    renderStats();
    renderToday();
    renderRoadmap();
    var accModal = $('account-modal');
    if (accModal && !accModal.hidden) renderDbStatsInModal();
  }

  function init() {
    initTheme();
    initFilters();
    initVocab();
    initMistakes();
    initAccount();
    refreshAll();

    DB.subscribe(function () {
      applyTheme(DB.getTheme());
      refreshAll();
    });

    window.addEventListener('storage', function (e) {
      if (!e.key || e.key.indexOf('eng:') === 0) {
        DB.reload();
      }
    });
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) DB.reload();
    });

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').then(function (r) { if (r && r.update) r.update(); }).catch(function () {});
    }
  }

  window.EngApp = {
    buildPayload: function () { return DB.buildSyncPayload(TOTAL_DAYS); },
    syncNow: syncNow
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
