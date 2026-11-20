/* English Learning App — Local IndexedDB Layer (Dexie.js), SRS Mistake Bank,
 * .json Backup Validator/Exporter, Strict HTML Sanitizer & Hardened Sync Engine.
 * Works both in the browser (window.EngDB) and in Node.js test suites (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root || globalThis);
  } else {
    root.EngDB = factory(root);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var MAX_BACKUP_BYTES = 5 * 1024 * 1024; // 5 MB strict limit
  var TOTAL_DAYS_MAX = 180;
  var VALID_CEFR = ['A1', 'A2', 'A2+', 'B1', 'B1+', 'B2'];
  var VALID_PARTS = ['mc', 'fill', 'build', 'trans', 'review'];
  var SYNC_URL_REGEX = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  var KEYS = {
    streak: 'eng:streak',
    completed: 'eng:completed-days',
    scores: 'eng:day-scores',
    mastered: 'eng:mastered-vocab',
    vocabSrs: 'eng:vocab-srs',
    mistakes: 'eng:mistakes',
    lastDay: 'eng:last-day',
    name: 'eng:student-name',
    theme: 'eng:theme',
    syncUrl: 'eng:sync-url',
    migrated: 'eng:idb-migrated-v1'
  };

  // Leitner SRS review intervals in days by box number (0..5)
  var SRS_DAYS = [0, 0, 1, 3, 7, 14];

  /* ==========================================================================
   * 1. Strict Allowlist HTML Sanitizer (innerHTML Hardening)
   * ========================================================================== */
  var ALLOWED_TAGS = {
    b: true, strong: true, i: true, em: true, u: true, s: true, code: true,
    br: true, p: true, ul: true, ol: true, li: true, span: true, div: true,
    table: true, thead: true, tbody: true, tr: true, th: true, td: true,
    sup: true, sub: true
  };
  var VOID_TAGS = { br: true };
  var DROP_CONTENT_TAGS = [
    'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math',
    'template', 'noscript', 'textarea', 'title', 'xmp', 'applet'
  ];
  var SAFE_CLASS_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

  function escapeTextChunk(txt) {
    // Preserve valid HTML character entities while escaping raw < and > and bare &
    return String(txt)
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function extractSafeClassAttr(attrStr) {
    if (!attrStr) return '';
    // Tokenize HTML attributes so class=... inside another quoted attribute value is ignored
    var attrRe = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    var m;
    var classRaw = '';
    while ((m = attrRe.exec(attrStr)) !== null) {
      if (m[1].toLowerCase() === 'class') {
        classRaw = m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] || ''));
        break;
      }
    }
    if (!classRaw) return '';
    var tokens = classRaw.split(/\s+/).filter(function (tok) {
      return tok && SAFE_CLASS_TOKEN.test(tok);
    });
    return tokens.length ? ' class="' + tokens.join(' ') + '"' : '';
  }

  function sanitizeCurriculumHtml(input) {
    if (input == null) return '';
    var html = String(input);
    if (!html) return '';

    // 1 & 2. Fixed-point removal of HTML comments and dangerous container blocks
    // (prevents both single-tag and cross-tag nested reassembly like <scr<style></style>ipt>)
    var outerPrev;
    var prev;
    do {
      outerPrev = html;
      do {
        prev = html;
        html = html.replace(/<!--[\s\S]*?-->/g, '');
      } while (html !== prev);
      html = html.replace(/<!--[\s\S]*$/g, '');

      for (var d = 0; d < DROP_CONTENT_TAGS.length; d++) {
        var bad = DROP_CONTENT_TAGS[d];
        var pairedRe = new RegExp('<' + bad + '\\b[^>]*>[\\s\\S]*?<\\/' + bad + '\\s*>', 'gi');
        do {
          prev = html;
          html = html.replace(pairedRe, '');
        } while (html !== prev);
        var unclosedRe = new RegExp('<' + bad + '\\b[\\s\\S]*$', 'gi');
        html = html.replace(unclosedRe, '');
      }
    } while (html !== outerPrev);

    // 3. Tokenize tags vs text and rebuild strictly from allowlist + balanced tag stack
    var out = '';
    var stack = [];
    var tagRe = /<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
    var lastIdx = 0;
    var match;

    while ((match = tagRe.exec(html)) !== null) {
      if (match.index > lastIdx) {
        out += escapeTextChunk(html.slice(lastIdx, match.index));
      }
      lastIdx = tagRe.lastIndex;

      var isClosing = match[1] === '/';
      var tag = match[2].toLowerCase();
      var rest = match[3] || '';

      if (!Object.prototype.hasOwnProperty.call(ALLOWED_TAGS, tag)) {
        // Strip forbidden/unknown tag completely (e.g. <img>, <a>, <form>, <input>, <meta>)
        continue;
      }

      if (VOID_TAGS[tag]) {
        if (!isClosing) {
          var selfClose = /\/\s*$/.test(rest);
          out += selfClose ? '<' + tag + '/>' : '<' + tag + '>';
        }
        continue;
      }

      if (isClosing) {
        var pos = stack.lastIndexOf(tag);
        if (pos !== -1) {
          while (stack.length > pos) {
            out += '</' + stack.pop() + '>';
          }
        }
      } else {
        var cleanAttrs = extractSafeClassAttr(rest.replace(/\/\s*$/, ''));
        out += '<' + tag + cleanAttrs + '>';
        stack.push(tag);
      }
    }

    if (lastIdx < html.length) {
      out += escapeTextChunk(html.slice(lastIdx));
    }

    while (stack.length > 0) {
      out += '</' + stack.pop() + '>';
    }

    return out;
  }

  /* ==========================================================================
   * 2. Hardened Google Apps Script Sync URL Validator
   * ========================================================================== */
  function validateSyncUrl(raw) {
    var trimmed = String(raw == null ? '' : raw).trim();
    if (trimmed === '') {
      return { ok: true, url: '', message: '' };
    }
    if (trimmed.length > 512) {
      return {
        ok: false,
        url: '',
        message: 'Địa chỉ đồng bộ quá dài (tối đa 512 ký tự).'
      };
    }
    var parsed = null;
    try {
      parsed = new URL(trimmed);
    } catch (e) {
      parsed = null;
    }
    if (
      !parsed ||
      parsed.protocol !== 'https:' ||
      parsed.hostname !== 'script.google.com' ||
      parsed.port !== '' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      !SYNC_URL_REGEX.test(trimmed)
    ) {
      return {
        ok: false,
        url: '',
        message: 'Địa chỉ không hợp lệ. Chỉ chấp nhận URL HTTPS chính thức của Google Apps Script dạng https://script.google.com/macros/s/.../exec (hoặc để trống để chỉ lưu offline trên máy).'
      };
    }
    return { ok: true, url: trimmed, message: '' };
  }

  /* ==========================================================================
   * 3. Contraction-Aware Answer Normalization & Grading Helpers
   * ========================================================================== */
  var IRREGULAR = [
    [/\bwon['’]t\b/g, 'will not'],
    [/\bcan['’]t\b/g, 'can not'],
    [/\bcannot\b/g, 'can not'],
    [/\bshan['’]t\b/g, 'shall not'],
    [/\bain['’]t\b/g, 'is not'],
    [/\blet['’]s\b/g, 'let us']
  ];
  var V3 = /^(been|got|gotten|gone|done|seen|taken|given|eaten|made|known|written|spoken|broken|chosen|driven|begun|come|become|run|met|heard|read|said|told|found|lost|left|lived|bought|brought|thought|taught|caught|built|sent|spent|paid|won|had|put|set|let|cut|hit|worn|drunk|sung|swum|flown|grown|shown|thrown|drawn|ridden|forgotten|fallen|hidden|stolen|woken|sold|kept|felt|held|stood|slept|sat|lent|meant|led|fed|dug)$/;
  var HAS_ADV = /^(never|already|just|ever|always|recently|lately|yet|still|not|really|finally)$/;
  var BLANK_G = /_{2,}/g;

  function nextWord(str, from) {
    var m = /^\s*([a-z]+)/.exec(str.slice(from));
    return m ? m[1] : '';
  }
  function looksPerfect(w) {
    return V3.test(w) || HAS_ADV.test(w) || /ed$/.test(w);
  }
  function normalizeMode(s, mode) {
    var t = String(s == null ? '' : s).replace(/\*\*/g, '').replace(/<[^>]*>/g, ' ');
    t = t.toLowerCase().replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'");
    IRREGULAR.forEach(function (r) { t = t.replace(r[0], r[1]); });
    t = t.replace(/\b([a-z]+)n't\b/g, '$1 not');
    t = t.replace(/\bi'm\b/g, 'i am');
    t = t.replace(/\b([a-z]+)'re\b/g, '$1 are');
    t = t.replace(/\b([a-z]+)'ve\b/g, '$1 have');
    t = t.replace(/\b([a-z]+)'ll\b/g, '$1 will');
    t = t.replace(/\b(he|she|it|that|there|here|what|who|where|how|when|why)'s\b/g, function (m, w, off, str) {
      var has = mode === 2 || (mode === 0 && looksPerfect(nextWord(str, off + m.length)));
      return w + (has ? ' has' : ' is');
    });
    t = t.replace(/\b([a-z]+)'d\b/g, function (m, w, off, str) {
      var nx = nextWord(str, off + m.length);
      var had = mode === 2 || (mode === 0 && (nx === 'better' || looksPerfect(nx)));
      return w + (had ? ' had' : ' would');
    });
    t = t.replace(/[^a-z0-9'\s\-\u00c0-\u1ef9]/g, ' ');
    t = t.replace(/(^|\s)'+|'+(\s|$)/g, ' ');
    return t.replace(/\s+/g, ' ').trim();
  }
  function normalizeAnswer(s) { return normalizeMode(s, 0); }
  function normalizeVariants(s) {
    var out = [];
    [0, 1, 2].forEach(function (m) {
      var v = normalizeMode(s, m);
      if (out.indexOf(v) === -1) out.push(v);
    });
    return out;
  }
  function splitAlternatives(a) {
    if (a == null) return [];
    if (Array.isArray(a)) {
      return a.reduce(function (acc, x) { return acc.concat(splitAlternatives(x)); }, []);
    }
    return String(a).split(/\s+\|\s+|\s+\/\s+/).filter(function (x) { return x.trim(); });
  }
  function promptOf(q) {
    return (q && (q.sentence || q.q || q.question || q.prompt || q.text)) || '';
  }
  function answerList(q) {
    var out = splitAlternatives(q && q.answer);
    ['answers', 'alt', 'alternatives', 'acceptable'].forEach(function (k) {
      if (q && q[k] != null) out = out.concat(splitAlternatives(q[k]));
    });
    return out;
  }
  function middleWords(q) {
    var s = String(promptOf(q));
    var parts = s.split(BLANK_G);
    if (parts.length !== 3) return '';
    var mid = parts[1].replace(/\s+/g, ' ').trim();
    if (!/^[A-Za-z' ]{1,40}$/.test(mid) || mid.split(' ').length > 3) return '';
    return mid;
  }
  function withMiddle(ans, mid) {
    var w = String(ans).trim().split(/\s+/);
    if (w.length < 2) return null;
    return [w[0], mid].concat(w.slice(1)).join(' ');
  }
  function acceptedAnswers(q) {
    var list = answerList(q);
    var mid = middleWords(q);
    if (mid) {
      list.slice().forEach(function (a) {
        var f = withMiddle(a, mid);
        if (f) list.push(f);
      });
    }
    return list;
  }
  function textMatches(user, q) {
    var uv = normalizeVariants(user);
    if (!uv[0]) return false;
    return acceptedAnswers(q).some(function (a) {
      var av = normalizeVariants(a);
      return av.some(function (x) { return uv.indexOf(x) !== -1; });
    });
  }
  function displayAnswer(q) {
    var l = splitAlternatives(q && q.answer);
    return l.length ? l[0].replace(/\*\*/g, '') : '';
  }

  /* ==========================================================================
   * 4. Strict .json Backup Validator (<= 5 MB, Anti-Prototype-Pollution)
   * ========================================================================== */
  var FORBIDDEN_KEYS = { '__proto__': true, 'constructor': true, 'prototype': true };
  var CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

  function utf8ByteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.byteLength(str, 'utf8');
    }
    return str.length * 3;
  }

  function isPlainSafeObject(val) {
    if (val === null || typeof val !== 'object' || Array.isArray(val)) return false;
    var proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) return false;
    var own = Object.getOwnPropertyNames(val);
    for (var i = 0; i < own.length; i++) {
      if (Object.prototype.hasOwnProperty.call(FORBIDDEN_KEYS, own[i])) return false;
    }
    return true;
  }

  function hasForbiddenKeysDeep(val, depth) {
    if (depth > 12) return true;
    if (val === null || typeof val !== 'object') return false;
    if (Array.isArray(val)) {
      for (var i = 0; i < val.length; i++) {
        if (hasForbiddenKeysDeep(val[i], depth + 1)) return true;
      }
      return false;
    }
    if (!isPlainSafeObject(val)) return true;
    var own = Object.getOwnPropertyNames(val);
    for (var k = 0; k < own.length; k++) {
      var key = own[k];
      if (Object.prototype.hasOwnProperty.call(FORBIDDEN_KEYS, key)) return true;
      if (hasForbiddenKeysDeep(val[key], depth + 1)) return true;
    }
    return false;
  }

  function onlyAllowedKeys(obj, allowed) {
    var own = Object.getOwnPropertyNames(obj);
    for (var i = 0; i < own.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(allowed, own[i])) return false;
    }
    return true;
  }

  function isSafeString(val, minLen, maxLen) {
    if (typeof val !== 'string') return false;
    if (val.length < minLen || val.length > maxLen) return false;
    if (CONTROL_CHARS_RE.test(val)) return false;
    return true;
  }

  function isSafeMultilineString(val, minLen, maxLen) {
    if (typeof val !== 'string') return false;
    if (val.length < minLen || val.length > maxLen) return false;
    // Allow \n and \t, block control chars
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(val)) return false;
    return true;
  }

  function isIntInRange(val, min, max) {
    return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
  }

  function isValidIsoOrEmpty(val) {
    if (typeof val !== 'string' || val.length > 64 || CONTROL_CHARS_RE.test(val)) return false;
    if (val === '') return true;
    var t = Date.parse(val);
    return !Number.isNaN(t);
  }

  function validateBackupObject(rawObj) {
    if (!isPlainSafeObject(rawObj) || hasForbiddenKeysDeep(rawObj, 0)) {
      return { ok: false, error: 'Tệp sao lưu không hợp lệ hoặc chứa khoá bị cấm (prototype pollution).' };
    }
    if (!onlyAllowedKeys(rawObj, {
      app: true, schemaVersion: true, exportedAt: true,
      profile: true, dayScores: true, vocabSrs: true, mistakes: true
    })) {
      return { ok: false, error: 'Tệp sao lưu chứa trường dữ liệu lạ không thuộc cấu trúc của ứng dụng.' };
    }
    if (rawObj.app !== 'english-learning-app') {
      return { ok: false, error: 'Tệp sao lưu không phải của English Learning App.' };
    }
    if (rawObj.schemaVersion !== 1) {
      return { ok: false, error: 'Phiên bản tệp sao lưu không được hỗ trợ (yêu cầu schemaVersion = 1).' };
    }
    if (rawObj.exportedAt != null && !isValidIsoOrEmpty(rawObj.exportedAt)) {
      return { ok: false, error: 'Trường exportedAt không hợp lệ.' };
    }

    // Validate profile
    var p = rawObj.profile;
    if (!isPlainSafeObject(p) || !onlyAllowedKeys(p, {
      id: true, name: true, theme: true, streak: true, lastDay: true, syncUrl: true, updatedAt: true, migratedAt: true
    })) {
      return { ok: false, error: 'Mục hồ sơ học viên (profile) không đúng định dạng.' };
    }
    if (!isSafeString(p.name == null ? '' : p.name, 0, 120)) {
      return { ok: false, error: 'Tên học viên không hợp lệ (tối đa 120 ký tự).' };
    }
    var theme = p.theme === 'dark' ? 'dark' : (p.theme === 'light' ? 'light' : null);
    if (!theme) {
      return { ok: false, error: 'Giao diện (theme) phải là "light" hoặc "dark".' };
    }
    if (!isPlainSafeObject(p.streak) || !onlyAllowedKeys(p.streak, { count: true, last: true })) {
      return { ok: false, error: 'Dữ liệu chuỗi ngày học (streak) không hợp lệ.' };
    }
    if (!isIntInRange(p.streak.count, 0, 10000)) {
      return { ok: false, error: 'Số ngày streak vượt quá giới hạn hợp lệ.' };
    }
    if (p.streak.last !== null && !(typeof p.streak.last === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.streak.last))) {
      return { ok: false, error: 'Ngày streak gần nhất phải có dạng YYYY-MM-DD hoặc null.' };
    }
    if (!isIntInRange(p.lastDay, 0, TOTAL_DAYS_MAX)) {
      return { ok: false, error: 'Ngày học gần nhất (lastDay) phải nằm trong khoảng 0..180.' };
    }
    var syncCheck = validateSyncUrl(p.syncUrl == null ? '' : p.syncUrl);
    if (!syncCheck.ok || typeof (p.syncUrl == null ? '' : p.syncUrl) !== 'string') {
      return { ok: false, error: 'Địa chỉ syncUrl trong tệp sao lưu không hợp lệ.' };
    }

    // Validate dayScores
    if (!Array.isArray(rawObj.dayScores) || rawObj.dayScores.length > TOTAL_DAYS_MAX) {
      return { ok: false, error: 'Danh sách điểm ngày học (dayScores) không hợp lệ.' };
    }
    var seenDays = {};
    var cleanScores = [];
    for (var i = 0; i < rawObj.dayScores.length; i++) {
      var ds = rawObj.dayScores[i];
      if (!isPlainSafeObject(ds) || !onlyAllowedKeys(ds, {
        day: true, score: true, total: true, pct: true, completed: true, updatedAt: true
      })) {
        return { ok: false, error: 'Bản ghi dayScores[' + i + '] không đúng cấu trúc.' };
      }
      if (!isIntInRange(ds.day, 1, TOTAL_DAYS_MAX)) {
        return { ok: false, error: 'Ngày học trong dayScores[' + i + '] phải từ 1 đến 180.' };
      }
      if (seenDays[ds.day]) {
        return { ok: false, error: 'Trùng lặp ngày ' + ds.day + ' trong dayScores.' };
      }
      seenDays[ds.day] = true;
      if (!isIntInRange(ds.total, 1, 500) || !isIntInRange(ds.score, 0, ds.total)) {
        return { ok: false, error: 'Điểm số trong dayScores[' + i + '] vượt ngoài phạm vi hợp lệ.' };
      }
      if (typeof ds.pct !== 'number' || !Number.isFinite(ds.pct) || ds.pct < 0 || ds.pct > 100) {
        return { ok: false, error: 'Phần trăm điểm trong dayScores[' + i + '] phải từ 0 đến 100.' };
      }
      if (typeof ds.completed !== 'boolean') {
        return { ok: false, error: 'Trạng thái completed trong dayScores[' + i + '] phải là kiểu boolean.' };
      }
      if (!isValidIsoOrEmpty(ds.updatedAt)) {
        return { ok: false, error: 'Thời gian updatedAt trong dayScores[' + i + '] không hợp lệ.' };
      }
      cleanScores.push({
        day: ds.day,
        score: ds.score,
        total: ds.total,
        pct: Math.round(ds.pct),
        completed: ds.completed,
        updatedAt: ds.updatedAt || new Date().toISOString()
      });
    }

    // Validate vocabSrs
    if (!Array.isArray(rawObj.vocabSrs) || rawObj.vocabSrs.length > 5000) {
      return { ok: false, error: 'Danh sách từ vựng SRS (vocabSrs) không hợp lệ hoặc quá lớn.' };
    }
    var seenWords = {};
    var cleanVocab = [];
    for (var j = 0; j < rawObj.vocabSrs.length; j++) {
      var vs = rawObj.vocabSrs[j];
      if (!isPlainSafeObject(vs) || !onlyAllowedKeys(vs, {
        word: true, day: true, cefr: true, mastered: true, box: true, nextReviewAt: true, updatedAt: true
      })) {
        return { ok: false, error: 'Bản ghi vocabSrs[' + j + '] không đúng cấu trúc.' };
      }
      if (!isSafeString(vs.word, 1, 120)) {
        return { ok: false, error: 'Từ vựng tại vocabSrs[' + j + '] không hợp lệ.' };
      }
      var normWord = vs.word.trim().toLowerCase();
      if (!normWord || seenWords[normWord]) {
        return { ok: false, error: 'Từ vựng trống hoặc trùng lặp tại vocabSrs[' + j + '].' };
      }
      seenWords[normWord] = true;
      if (!isIntInRange(vs.day, 1, TOTAL_DAYS_MAX)) {
        return { ok: false, error: 'Ngày của từ vựng vocabSrs[' + j + '] phải từ 1 đến 180.' };
      }
      if (VALID_CEFR.indexOf(vs.cefr) === -1) {
        return { ok: false, error: 'Trình độ CEFR tại vocabSrs[' + j + '] không hợp lệ.' };
      }
      if (typeof vs.mastered !== 'boolean') {
        return { ok: false, error: 'Trường mastered tại vocabSrs[' + j + '] phải là boolean.' };
      }
      if (!isIntInRange(vs.box, 0, 10)) {
        return { ok: false, error: 'Hộp SRS (box) tại vocabSrs[' + j + '] phải từ 0 đến 10.' };
      }
      if (!isValidIsoOrEmpty(vs.nextReviewAt) || !isValidIsoOrEmpty(vs.updatedAt)) {
        return { ok: false, error: 'Thời gian ôn tập tại vocabSrs[' + j + '] không hợp lệ.' };
      }
      cleanVocab.push({
        word: normWord,
        day: vs.day,
        cefr: vs.cefr,
        mastered: vs.mastered,
        box: vs.box,
        nextReviewAt: vs.nextReviewAt || new Date().toISOString(),
        updatedAt: vs.updatedAt || new Date().toISOString()
      });
    }

    // Validate mistakes
    if (!Array.isArray(rawObj.mistakes) || rawObj.mistakes.length > 10000) {
      return { ok: false, error: 'Danh sách sổ tay câu sai (mistakes) không hợp lệ hoặc quá lớn.' };
    }
    var seenMistakes = {};
    var cleanMistakes = [];
    for (var mIdx = 0; mIdx < rawObj.mistakes.length; mIdx++) {
      var mk = rawObj.mistakes[mIdx];
      if (!isPlainSafeObject(mk) || !onlyAllowedKeys(mk, {
        id: true, day: true, cefr: true, part: true, prompt: true,
        userAnswer: true, answer: true, hint: true, options: true,
        wrongCount: true, box: true, nextReviewAt: true, resolved: true, updatedAt: true
      })) {
        return { ok: false, error: 'Bản ghi mistakes[' + mIdx + '] không đúng cấu trúc.' };
      }
      if (!isSafeString(mk.id, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(mk.id)) {
        return { ok: false, error: 'Mã định danh mistakes[' + mIdx + '].id không hợp lệ.' };
      }
      if (seenMistakes[mk.id]) {
        return { ok: false, error: 'Trùng lặp mã câu sai mistakes[' + mIdx + '].id.' };
      }
      seenMistakes[mk.id] = true;
      if (!isIntInRange(mk.day, 1, TOTAL_DAYS_MAX)) {
        return { ok: false, error: 'Ngày học tại mistakes[' + mIdx + '] phải từ 1 đến 180.' };
      }
      if (VALID_CEFR.indexOf(mk.cefr) === -1) {
        return { ok: false, error: 'Trình độ CEFR tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (VALID_PARTS.indexOf(mk.part) === -1) {
        return { ok: false, error: 'Loại bài tập tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (!isSafeMultilineString(mk.prompt, 1, 1000)) {
        return { ok: false, error: 'Nội dung câu hỏi tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (!isSafeMultilineString(mk.userAnswer, 0, 500)) {
        return { ok: false, error: 'Câu trả lời đã lưu tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (!isSafeMultilineString(mk.answer, 1, 500)) {
        return { ok: false, error: 'Đáp án đúng tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (!isSafeMultilineString(mk.hint == null ? '' : mk.hint, 0, 500)) {
        return { ok: false, error: 'Gợi ý tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (!isIntInRange(mk.wrongCount, 1, 10000)) {
        return { ok: false, error: 'Số lần sai tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      if (!isIntInRange(mk.box, 0, 10)) {
        return { ok: false, error: 'Hộp SRS tại mistakes[' + mIdx + '] phải từ 0 đến 10.' };
      }
      if (typeof mk.resolved !== 'boolean') {
        return { ok: false, error: 'Trạng thái resolved tại mistakes[' + mIdx + '] phải là boolean.' };
      }
      if (!isValidIsoOrEmpty(mk.nextReviewAt) || !isValidIsoOrEmpty(mk.updatedAt)) {
        return { ok: false, error: 'Thời gian ôn tập tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      var cleanOpts = undefined;
      if (mk.options !== undefined) {
        if (!Array.isArray(mk.options) || mk.options.length > 8) {
          return { ok: false, error: 'Danh sách lựa chọn options tại mistakes[' + mIdx + '] không hợp lệ.' };
        }
        cleanOpts = [];
        for (var oi = 0; oi < mk.options.length; oi++) {
          if (!isSafeString(mk.options[oi], 0, 300)) {
            return { ok: false, error: 'Lựa chọn options tại mistakes[' + mIdx + '] không hợp lệ.' };
          }
          cleanOpts.push(mk.options[oi]);
        }
      }
      var rec = {
        id: mk.id,
        day: mk.day,
        cefr: mk.cefr,
        part: mk.part,
        prompt: mk.prompt,
        userAnswer: mk.userAnswer,
        answer: mk.answer,
        hint: mk.hint == null ? '' : mk.hint,
        wrongCount: mk.wrongCount,
        box: mk.box,
        nextReviewAt: mk.nextReviewAt || new Date().toISOString(),
        resolved: mk.resolved,
        updatedAt: mk.updatedAt || new Date().toISOString()
      };
      if (cleanOpts) rec.options = cleanOpts;
      cleanMistakes.push(rec);
    }

    var nowIso = new Date().toISOString();
    return {
      ok: true,
      data: {
        profile: {
          id: 'main',
          name: (p.name || '').trim(),
          theme: theme,
          streak: { count: p.streak.count, last: p.streak.last },
          lastDay: p.lastDay,
          syncUrl: syncCheck.url,
          migratedAt: nowIso,
          updatedAt: nowIso
        },
        dayScores: cleanScores,
        vocabSrs: cleanVocab,
        mistakes: cleanMistakes
      }
    };
  }

  function validateBackupJson(rawText) {
    if (typeof rawText !== 'string') {
      return { ok: false, error: 'Dữ liệu đầu vào phải là chuỗi văn bản JSON.' };
    }
    var bytes = utf8ByteLength(rawText);
    if (bytes === 0) {
      return { ok: false, error: 'Tệp sao lưu trống.' };
    }
    if (bytes > MAX_BACKUP_BYTES) {
      return { ok: false, error: 'Tệp sao lưu vượt quá giới hạn an toàn 5 MB.' };
    }
    var cleanText = rawText.charCodeAt(0) === 0xFEFF ? rawText.slice(1) : rawText;
    if (!cleanText.trim()) {
      return { ok: false, error: 'Tệp sao lưu trống.' };
    }
    var forbiddenTriggered = false;
    var parsed;
    try {
      parsed = JSON.parse(cleanText, function (key, value) {
        if (Object.prototype.hasOwnProperty.call(FORBIDDEN_KEYS, key)) {
          forbiddenTriggered = true;
          throw new Error('Forbidden prototype key');
        }
        return value;
      });
    } catch (e) {
      if (forbiddenTriggered) {
        return { ok: false, error: 'Tệp sao lưu chứa khoá nguy hiểm (__proto__ / constructor / prototype) và đã bị chặn.' };
      }
      return { ok: false, error: 'Tệp không phải định dạng JSON hợp lệ.' };
    }
    return validateBackupObject(parsed);
  }

  /* ==========================================================================
   * 5. LocalStorage Helpers + Curriculum Lookup
   * ========================================================================== */
  var lsRef = null;
  var canReadLS = false;
  var canWriteLS = false;
  (function detectLocalStorage() {
    // Avoid triggering Node.js v22+ global localStorage ExperimentalWarning when no DOM exists
    var isNodeWithoutDom = (typeof process !== 'undefined' && process && process.versions && process.versions.node && (!root || !root.document));
    if (isNodeWithoutDom) return;
    try {
      var candidate = root && root.localStorage;
      if (candidate && typeof candidate.getItem === 'function') {
        lsRef = candidate;
        canReadLS = true;
        if (typeof candidate.setItem === 'function' && typeof candidate.removeItem === 'function') {
          var probeKey = 'eng:__ls_probe__';
          candidate.setItem(probeKey, '1');
          canWriteLS = candidate.getItem(probeKey) === '1';
          candidate.removeItem(probeKey);
        }
      }
    } catch (e) {
      canWriteLS = false;
    }
  })();

  function lsGetJson(key, fallback) {
    if (!canReadLS || !lsRef) return fallback;
    try {
      var raw = lsRef.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function lsSetJson(key, val) {
    if (!lsRef || typeof lsRef.setItem !== 'function') return false;
    try {
      lsRef.setItem(key, JSON.stringify(val));
      canWriteLS = true;
      return true;
    } catch (e) {
      canWriteLS = false;
      return false;
    }
  }
  function lsGetStr(key, fallback) {
    if (!canReadLS || !lsRef) return fallback;
    try {
      var v = lsRef.getItem(key);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function lsSetStr(key, val) {
    if (!lsRef || typeof lsRef.setItem !== 'function') return false;
    try {
      lsRef.setItem(key, String(val));
      canWriteLS = true;
      return true;
    } catch (e) {
      canWriteLS = false;
      return false;
    }
  }
  function lsRemove(key) {
    if (!lsRef || typeof lsRef.removeItem !== 'function') return;
    try { lsRef.removeItem(key); } catch (e) {}
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function dateKey(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function addDaysIso(days) {
    var d = new Date();
    if (days > 0) d.setDate(d.getDate() + days);
    return d.toISOString();
  }
  function vocabKey(en) { return String(en == null ? '' : en).trim().toLowerCase(); }

  var vocabLookupCache = null;
  function getVocabMeta(word) {
    var k = vocabKey(word);
    if (!vocabLookupCache) {
      vocabLookupCache = {};
      var cur = root && root.ENGLISH_CURRICULUM;
      var days = (cur && cur.days) || [];
      for (var i = 0; i < days.length; i++) {
        var d = days[i];
        var list = d.vocab || [];
        for (var j = 0; j < list.length; j++) {
          var v = list[j];
          if (v && v.en) {
            var vk = vocabKey(v.en);
            if (!vocabLookupCache[vk]) {
              vocabLookupCache[vk] = { day: d.day || 1, cefr: d.cefr || 'A1' };
            }
          }
        }
      }
    }
    return vocabLookupCache[k] || { day: 1, cefr: 'A1' };
  }

  /* ==========================================================================
   * 6. State Mirror + Dexie IndexedDB Engine (EnglishWorkbookDB)
   * ========================================================================== */
  var state = {
    profile: {
      id: 'main',
      name: '',
      theme: 'light',
      streak: { count: 0, last: null },
      lastDay: 0,
      syncUrl: '',
      migratedAt: null,
      updatedAt: new Date().toISOString()
    },
    dayScores: {},   // day -> { day, score, total, pct, completed, updatedAt }
    vocabSrs: {},    // word -> { word, day, cefr, mastered, box, nextReviewAt, updatedAt }
    mistakes: {},    // id -> mistake record
    storageMode: canWriteLS ? 'localStorage' : 'In-Memory'
  };

  var isReady = false;
  var dirtyBeforeReady = {
    replacedAll: false,
    profileFields: {},
    dayScores: {},
    vocabSrs: {},
    mistakes: {}
  };

  var listeners = [];
  function notify() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](state); } catch (e) {}
    }
  }
  function subscribe(fn) {
    if (typeof fn === 'function' && listeners.indexOf(fn) === -1) {
      listeners.push(fn);
    }
    return function unsubscribe() {
      var idx = listeners.indexOf(fn);
      if (idx !== -1) listeners.splice(idx, 1);
    };
  }

  var channel = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('eng-workbook-db');
      channel.onmessage = function () { reloadFromDexie(); };
      if (typeof channel.unref === 'function') channel.unref();
    }
  } catch (e) { channel = null; }

  function broadcastUpdate() {
    if (channel) {
      try { channel.postMessage({ at: Date.now() }); } catch (e) {}
    }
  }

  function hydrateFromLocalStorage() {
    var rawName = lsGetStr(KEYS.name, '').replace(CONTROL_CHARS_RE, '').trim().slice(0, 120);
    var rawTheme = lsGetStr(KEYS.theme, '').replace(/"/g, '').trim();
    if (rawTheme !== 'dark' && rawTheme !== 'light') {
      rawTheme = (root && root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    var rawStreak = lsGetJson(KEYS.streak, null);
    if (typeof rawStreak === 'number') rawStreak = { count: rawStreak, last: null };
    if (!rawStreak || typeof rawStreak !== 'object') rawStreak = { count: 0, last: null };

    var rawLastDay = parseInt(lsGetStr(KEYS.lastDay, '0'), 10);
    if (!(rawLastDay >= 1 && rawLastDay <= TOTAL_DAYS_MAX)) rawLastDay = 0;

    var syncValidation = validateSyncUrl(lsGetStr(KEYS.syncUrl, ''));

    state.profile = {
      id: 'main',
      name: rawName,
      theme: rawTheme,
      streak: {
        count: Math.min(10000, Math.max(0, parseInt(rawStreak.count, 10) || 0)),
        last: typeof rawStreak.last === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawStreak.last) ? rawStreak.last : null
      },
      lastDay: rawLastDay,
      syncUrl: syncValidation.ok ? syncValidation.url : '',
      migratedAt: lsGetStr(KEYS.migrated, '') || null,
      updatedAt: new Date().toISOString()
    };

    var completedArr = lsGetJson(KEYS.completed, []);
    if (!Array.isArray(completedArr)) completedArr = [];
    var completedSet = {};
    completedArr.forEach(function (d) {
      var n = Number(d);
      if (Number.isInteger(n) && n >= 1 && n <= TOTAL_DAYS_MAX) completedSet[n] = true;
    });

    var rawScores = lsGetJson(KEYS.scores, {});
    state.dayScores = {};
    if (rawScores && typeof rawScores === 'object' && !Array.isArray(rawScores)) {
      Object.keys(rawScores).forEach(function (k) {
        var dayNo = parseInt(k, 10);
        if (!(dayNo >= 1 && dayNo <= TOTAL_DAYS_MAX)) return;
        var sc = rawScores[k];
        var scoreVal = typeof sc === 'number' ? sc : (sc && (sc.score != null ? sc.score : sc.correct)) || 0;
        var totalVal = (sc && sc.total) || Math.max(scoreVal, 1);
        var pctVal = (sc && sc.pct != null) ? sc.pct : Math.round(scoreVal / totalVal * 100);
        state.dayScores[dayNo] = {
          day: dayNo,
          score: Math.max(0, Math.min(totalVal, parseInt(scoreVal, 10) || 0)),
          total: Math.max(1, parseInt(totalVal, 10) || 1),
          pct: Math.max(0, Math.min(100, Math.round(pctVal))),
          completed: !!completedSet[dayNo],
          updatedAt: (sc && sc.at) || new Date().toISOString()
        };
      });
    }
    Object.keys(completedSet).forEach(function (k) {
      var dayNo = parseInt(k, 10);
      if (!state.dayScores[dayNo]) {
        state.dayScores[dayNo] = {
          day: dayNo,
          score: 1,
          total: 1,
          pct: 100,
          completed: true,
          updatedAt: new Date().toISOString()
        };
      }
    });

    state.vocabSrs = {};
    var savedSrs = lsGetJson(KEYS.vocabSrs, null);
    if (Array.isArray(savedSrs)) {
      savedSrs.forEach(function (v) {
        if (v && v.word) state.vocabSrs[vocabKey(v.word)] = v;
      });
    }
    var masteredArr = lsGetJson(KEYS.mastered, []);
    if (Array.isArray(masteredArr)) {
      masteredArr.forEach(function (w) {
        var wk = vocabKey(w);
        if (!wk) return;
        if (!state.vocabSrs[wk]) {
          var meta = getVocabMeta(wk);
          state.vocabSrs[wk] = {
            word: wk,
            day: meta.day,
            cefr: meta.cefr,
            mastered: true,
            box: 3,
            nextReviewAt: addDaysIso(3),
            updatedAt: new Date().toISOString()
          };
        } else {
          state.vocabSrs[wk].mastered = true;
        }
      });
    }

    state.mistakes = {};
    var rawMistakes = lsGetJson(KEYS.mistakes, []);
    if (Array.isArray(rawMistakes)) {
      rawMistakes.forEach(function (m) {
        if (m && m.id) state.mistakes[m.id] = m;
      });
    }
  }

  function writeThroughLocalStorage() {
    if (!lsRef || typeof lsRef.setItem !== 'function') return;
    lsSetStr(KEYS.name, state.profile.name || '');
    lsSetStr(KEYS.theme, state.profile.theme || 'light');
    lsSetJson(KEYS.streak, state.profile.streak || { count: 0, last: null });
    lsSetStr(KEYS.lastDay, state.profile.lastDay ? String(state.profile.lastDay) : '');
    lsSetStr(KEYS.syncUrl, state.profile.syncUrl || '');

    var completedDays = [];
    var legacyScores = {};
    Object.keys(state.dayScores).forEach(function (k) {
      var rec = state.dayScores[k];
      if (!rec) return;
      if (rec.completed) completedDays.push(rec.day);
      legacyScores[rec.day] = {
        score: rec.score,
        total: rec.total,
        pct: rec.pct,
        at: rec.updatedAt
      };
    });
    completedDays.sort(function (a, b) { return a - b; });
    lsSetJson(KEYS.completed, completedDays);
    lsSetJson(KEYS.scores, legacyScores);

    var masteredWords = [];
    var srsList = [];
    Object.keys(state.vocabSrs).forEach(function (w) {
      var v = state.vocabSrs[w];
      if (!v) return;
      srsList.push(v);
      if (v.mastered) masteredWords.push(v.word);
    });
    lsSetJson(KEYS.mastered, masteredWords);
    lsSetJson(KEYS.vocabSrs, srsList);

    var mistakeList = Object.keys(state.mistakes).map(function (id) { return state.mistakes[id]; });
    lsSetJson(KEYS.mistakes, mistakeList);
    if (!db) {
      state.storageMode = canWriteLS ? 'localStorage' : 'In-Memory';
    }
  }

  var db = null;
  function openDexieInstance() {
    var DexieCtor = root && root.Dexie;
    if (!DexieCtor) return null;
    try {
      var inst = new DexieCtor('EnglishWorkbookDB');
      inst.version(1).stores({
        profile: 'id',
        dayScores: 'day, completed, updatedAt',
        vocabSrs: 'word, day, cefr, mastered, box, nextReviewAt, updatedAt',
        mistakes: 'id, day, cefr, part, resolved, nextReviewAt, updatedAt'
      });
      return inst;
    } catch (e) {
      return null;
    }
  }

  function requestPersistentStorage() {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
        navigator.storage.persist().catch(function () {});
      }
    } catch (e) {}
  }

  function hydrateStateFromTables(prof, scoresArr, vocabArr, mistakesArr) {
    if (prof) {
      var sv = validateSyncUrl(prof.syncUrl || '');
      state.profile = {
        id: 'main',
        name: String(prof.name || '').replace(CONTROL_CHARS_RE, '').slice(0, 120),
        theme: prof.theme === 'dark' ? 'dark' : 'light',
        streak: (prof.streak && typeof prof.streak === 'object')
          ? { count: Math.min(10000, Math.max(0, parseInt(prof.streak.count, 10) || 0)), last: prof.streak.last || null }
          : { count: 0, last: null },
        lastDay: (prof.lastDay >= 1 && prof.lastDay <= TOTAL_DAYS_MAX) ? prof.lastDay : 0,
        syncUrl: sv.ok ? sv.url : '',
        migratedAt: prof.migratedAt || new Date().toISOString(),
        updatedAt: prof.updatedAt || new Date().toISOString()
      };
    }
    state.dayScores = {};
    (scoresArr || []).forEach(function (r) {
      if (r && r.day >= 1 && r.day <= TOTAL_DAYS_MAX) state.dayScores[r.day] = r;
    });
    state.vocabSrs = {};
    (vocabArr || []).forEach(function (v) {
      if (v && v.word) state.vocabSrs[vocabKey(v.word)] = v;
    });
    state.mistakes = {};
    (mistakesArr || []).forEach(function (m) {
      if (m && m.id) state.mistakes[m.id] = m;
    });
  }

  function reloadFromDexie() {
    if (!db) {
      // Only re-hydrate from localStorage when localStorage is genuinely readable & writable;
      // otherwise preserve in-memory session state (e.g. strict private browsing / quota blocked).
      if (canReadLS && canWriteLS) {
        hydrateFromLocalStorage();
      }
      state.storageMode = canWriteLS ? 'localStorage' : 'In-Memory';
      notify();
      return Promise.resolve(state);
    }
    return Promise.all([
      db.profile.get('main'),
      db.dayScores.toArray(),
      db.vocabSrs.toArray(),
      db.mistakes.toArray()
    ]).then(function (res) {
      hydrateStateFromTables(res[0], res[1], res[2], res[3]);
      writeThroughLocalStorage();
      notify();
      return state;
    }).catch(function () {
      return state;
    });
  }

  // Initial synchronous hydration from localStorage so first render is instant
  hydrateFromLocalStorage();

  var readyPromise = (function initDexie() {
    requestPersistentStorage();
    var inst = openDexieInstance();
    if (!inst) {
      isReady = true;
      state.storageMode = canWriteLS ? 'localStorage' : 'In-Memory';
      return Promise.resolve(state);
    }
    return inst.open()
      .then(function () {
        db = inst;
        state.storageMode = 'IndexedDB (Dexie)';
        return Promise.all([
          db.profile.get('main'),
          db.dayScores.toArray(),
          db.vocabSrs.toArray(),
          db.mistakes.toArray()
        ]);
      })
      .then(function (res) {
        var existingProfile = res[0];
        var existingScores = res[1] || [];
        var existingVocab = res[2] || [];
        var existingMistakes = res[3] || [];

        var hasIdbData = !!(existingProfile && existingProfile.migratedAt) ||
          existingScores.length > 0 || existingVocab.length > 0 || existingMistakes.length > 0;

        if (!hasIdbData || dirtyBeforeReady.replacedAll) {
          // One-time migration from localStorage/memory -> IndexedDB (or flush full import/clear done before ready)
          var nowIso = new Date().toISOString();
          state.profile.migratedAt = state.profile.migratedAt || nowIso;
          state.profile.updatedAt = nowIso;
          var scoreRows = Object.keys(state.dayScores).map(function (k) { return state.dayScores[k]; });
          var vocabRows = Object.keys(state.vocabSrs).map(function (k) { return state.vocabSrs[k]; });
          var mistakeRows = Object.keys(state.mistakes).map(function (k) { return state.mistakes[k]; });
          return db.transaction('rw', db.profile, db.dayScores, db.vocabSrs, db.mistakes, function () {
            if (dirtyBeforeReady.replacedAll) {
              db.profile.clear();
              db.dayScores.clear();
              db.vocabSrs.clear();
              db.mistakes.clear();
            }
            db.profile.put(state.profile);
            if (scoreRows.length) db.dayScores.bulkPut(scoreRows);
            if (vocabRows.length) db.vocabSrs.bulkPut(vocabRows);
            if (mistakeRows.length) db.mistakes.bulkPut(mistakeRows);
          }).then(function () {
            isReady = true;
            lsSetStr(KEYS.migrated, state.profile.migratedAt);
            writeThroughLocalStorage();
            notify();
            return state;
          });
        }

        // Snapshot any synchronous mutations performed while Dexie was opening
        var preReadyProfile = Object.assign({}, state.profile, {
          streak: state.profile.streak ? Object.assign({}, state.profile.streak) : { count: 0, last: null }
        });
        var pFields = Object.keys(dirtyBeforeReady.profileFields);
        var dScoreKeys = Object.keys(dirtyBeforeReady.dayScores);
        var dVocabKeys = Object.keys(dirtyBeforeReady.vocabSrs);
        var dMistakeKeys = Object.keys(dirtyBeforeReady.mistakes);

        hydrateStateFromTables(existingProfile, existingScores, existingVocab, existingMistakes);

        // Overlay synchronous pre-ready mutations so user actions before ready are never lost
        if (pFields.length) {
          pFields.forEach(function (f) { state.profile[f] = preReadyProfile[f]; });
          state.profile.updatedAt = preReadyProfile.updatedAt;
        }
        var mergedScores = [];
        dScoreKeys.forEach(function (k) {
          var ds = dirtyBeforeReady.dayScores[k];
          var prev = state.dayScores[ds.day];
          if (prev) {
            var prevRatio = prev.total ? prev.score / prev.total : -1;
            var dsRatio = ds.total ? ds.score / ds.total : -1;
            var bestScore = dsRatio > prevRatio ? ds.score : prev.score;
            var bestTotal = dsRatio > prevRatio ? ds.total : prev.total;
            ds = {
              day: ds.day,
              score: bestScore,
              total: bestTotal,
              pct: Math.round(bestScore / bestTotal * 100),
              completed: !!(ds.completed || prev.completed),
              updatedAt: ds.updatedAt
            };
          }
          state.dayScores[ds.day] = ds;
          mergedScores.push(ds);
        });
        var mergedVocab = [];
        dVocabKeys.forEach(function (w) {
          state.vocabSrs[w] = dirtyBeforeReady.vocabSrs[w];
          mergedVocab.push(dirtyBeforeReady.vocabSrs[w]);
        });
        var mergedMistakes = [];
        dMistakeKeys.forEach(function (id) {
          state.mistakes[id] = dirtyBeforeReady.mistakes[id];
          mergedMistakes.push(dirtyBeforeReady.mistakes[id]);
        });

        isReady = true;
        writeThroughLocalStorage();
        lsSetStr(KEYS.migrated, state.profile.migratedAt || new Date().toISOString());

        var flushPromise = Promise.resolve();
        if (pFields.length || mergedScores.length || mergedVocab.length || mergedMistakes.length) {
          flushPromise = db.transaction('rw', db.profile, db.dayScores, db.vocabSrs, db.mistakes, function () {
            if (pFields.length) db.profile.put(state.profile);
            if (mergedScores.length) db.dayScores.bulkPut(mergedScores);
            if (mergedVocab.length) db.vocabSrs.bulkPut(mergedVocab);
            if (mergedMistakes.length) db.mistakes.bulkPut(mergedMistakes);
          }).catch(function () {});
        }
        return flushPromise.then(function () {
          notify();
          return state;
        });
      })
      .catch(function () {
        db = null;
        isReady = true;
        state.storageMode = canWriteLS ? 'localStorage' : 'In-Memory';
        return state;
      });
  })();

  function persistProfile() {
    state.profile.updatedAt = new Date().toISOString();
    writeThroughLocalStorage();
    if (db) {
      db.profile.put(state.profile).catch(function () {});
    }
    broadcastUpdate();
    notify();
  }

  /* ==========================================================================
   * 7. Public Data Accessors & Mutators
   * ========================================================================== */
  function getProfile() {
    return {
      name: state.profile.name,
      theme: state.profile.theme,
      streak: { count: state.profile.streak.count, last: state.profile.streak.last },
      lastDay: state.profile.lastDay,
      syncUrl: state.profile.syncUrl
    };
  }

  function updateProfile(patch) {
    if (!patch || typeof patch !== 'object') return { ok: true, profile: getProfile() };
    if (patch.syncUrl !== undefined) {
      var check = validateSyncUrl(patch.syncUrl);
      if (!check.ok) return { ok: false, error: check.message };
      state.profile.syncUrl = check.url;
      if (!isReady) dirtyBeforeReady.profileFields.syncUrl = true;
    }
    if (patch.name !== undefined) {
      state.profile.name = String(patch.name || '').replace(CONTROL_CHARS_RE, '').trim().slice(0, 120);
      if (!isReady) dirtyBeforeReady.profileFields.name = true;
    }
    if (patch.theme === 'dark' || patch.theme === 'light') {
      state.profile.theme = patch.theme;
      if (!isReady) dirtyBeforeReady.profileFields.theme = true;
    }
    if (patch.lastDay !== undefined) {
      var ld = parseInt(patch.lastDay, 10);
      if (ld >= 0 && ld <= TOTAL_DAYS_MAX) {
        state.profile.lastDay = ld;
        if (!isReady) dirtyBeforeReady.profileFields.lastDay = true;
      }
    }
    persistProfile();
    return { ok: true, profile: getProfile() };
  }

  function getTheme() { return state.profile.theme || 'light'; }
  function setTheme(theme) {
    if (theme !== 'dark' && theme !== 'light') return;
    state.profile.theme = theme;
    if (!isReady) dirtyBeforeReady.profileFields.theme = true;
    persistProfile();
  }

  function getLastDay() { return state.profile.lastDay || 0; }
  function setLastDay(day) {
    var n = parseInt(day, 10);
    if (!(n >= 1 && n <= TOTAL_DAYS_MAX)) return;
    if (!isReady) dirtyBeforeReady.profileFields.lastDay = true;
    if (state.profile.lastDay === n) return;
    state.profile.lastDay = n;
    persistProfile();
  }

  function getSyncUrl() {
    var check = validateSyncUrl(state.profile.syncUrl || '');
    return check.ok ? check.url : '';
  }

  function getStreak() {
    var s = state.profile.streak || { count: 0, last: null };
    if (!s.last) return s.count || 0;
    var y = new Date();
    y.setDate(y.getDate() - 1);
    if (s.last === dateKey() || s.last === dateKey(y)) return s.count || 0;
    return 0;
  }

  function bumpStreak() {
    var s = state.profile.streak || { count: 0, last: null };
    var today = dateKey();
    if (s.last === today) return getStreak();
    var y = new Date();
    y.setDate(y.getDate() - 1);
    var nextCount = Math.min(10000, (s.last === dateKey(y)) ? (s.count || 0) + 1 : 1);
    state.profile.streak = { count: nextCount, last: today };
    if (!isReady) dirtyBeforeReady.profileFields.streak = true;
    persistProfile();
    return nextCount;
  }

  function getCompletedDays() {
    var out = [];
    Object.keys(state.dayScores).forEach(function (k) {
      var r = state.dayScores[k];
      if (r && r.completed) out.push(r.day);
    });
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function getDayScoresMap() {
    var map = {};
    Object.keys(state.dayScores).forEach(function (k) {
      var r = state.dayScores[k];
      if (r) {
        map[r.day] = {
          day: r.day,
          score: r.score,
          total: r.total,
          pct: r.pct,
          completed: r.completed,
          at: r.updatedAt
        };
      }
    });
    return map;
  }

  function recordDayScore(day, correct, total, passed) {
    var dayNo = parseInt(day, 10);
    if (!(dayNo >= 1 && dayNo <= TOTAL_DAYS_MAX) || !(total >= 1)) return null;
    var prev = state.dayScores[dayNo];
    var prevRatio = prev && prev.total ? prev.score / prev.total : -1;
    var newRatio = correct / total;
    var nowIso = new Date().toISOString();

    var bestScore = newRatio > prevRatio ? correct : (prev ? prev.score : correct);
    var bestTotal = newRatio > prevRatio ? total : (prev ? prev.total : total);
    var completed = !!(passed || (prev && prev.completed));

    var rec = {
      day: dayNo,
      score: bestScore,
      total: bestTotal,
      pct: Math.round(bestScore / bestTotal * 100),
      completed: completed,
      updatedAt: nowIso
    };
    state.dayScores[dayNo] = rec;
    if (!isReady) dirtyBeforeReady.dayScores[dayNo] = rec;

    if (passed) {
      var s = state.profile.streak || { count: 0, last: null };
      var today = dateKey();
      if (s.last !== today) {
        var y = new Date();
        y.setDate(y.getDate() - 1);
        state.profile.streak = {
          count: Math.min(10000, (s.last === dateKey(y)) ? (s.count || 0) + 1 : 1),
          last: today
        };
        state.profile.updatedAt = nowIso;
        if (!isReady) dirtyBeforeReady.profileFields.streak = true;
        if (db) db.profile.put(state.profile).catch(function () {});
      }
    }

    writeThroughLocalStorage();
    if (db) {
      db.dayScores.put(rec).catch(function () {});
    }
    broadcastUpdate();
    notify();
    return rec;
  }

  function getMasteredVocab() {
    var out = [];
    Object.keys(state.vocabSrs).forEach(function (w) {
      if (state.vocabSrs[w] && state.vocabSrs[w].mastered) out.push(w);
    });
    return out;
  }

  function isVocabMastered(word) {
    var rec = state.vocabSrs[vocabKey(word)];
    return !!(rec && rec.mastered);
  }

  function toggleVocabMastered(word, meta) {
    var wk = vocabKey(word);
    if (!wk) return false;
    var prev = state.vocabSrs[wk];
    var info = meta && meta.day ? meta : getVocabMeta(wk);
    var nextMastered = !(prev && prev.mastered);
    var nextBox = nextMastered ? Math.min(5, ((prev && prev.box) || 2) + 1) : 1;
    var nowIso = new Date().toISOString();
    var rec = {
      word: wk,
      day: info.day || (prev && prev.day) || 1,
      cefr: VALID_CEFR.indexOf(info.cefr) !== -1 ? info.cefr : ((prev && prev.cefr) || 'A1'),
      mastered: nextMastered,
      box: nextBox,
      nextReviewAt: addDaysIso(SRS_DAYS[nextBox] || 0),
      updatedAt: nowIso
    };
    state.vocabSrs[wk] = rec;
    if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
    writeThroughLocalStorage();
    if (db) {
      db.vocabSrs.put(rec).catch(function () {});
    }
    broadcastUpdate();
    notify();
    return nextMastered;
  }

  /* ==========================================================================
   * 8. Mistake Bank & Spaced Repetition (SRS)
   * ========================================================================== */
  function mistakeId(day, part, index) {
    return 'd' + day + '-' + part + '-' + index;
  }

  function recordMistake(entry) {
    if (!entry || !entry.day || !entry.part) return null;
    var rawId = entry.id || mistakeId(entry.day, entry.part, entry.index || 0);
    var id = String(rawId).replace(/[^A-Za-z0-9:_-]/g, '-').slice(0, 80) || mistakeId(entry.day, entry.part, 0);
    var prev = state.mistakes[id];
    var nowIso = new Date().toISOString();
    var cleanPrompt = String(entry.prompt || '').replace(CONTROL_CHARS_RE, '').slice(0, 1000).trim() || 'Question';
    var cleanAns = String(entry.answer || '').replace(CONTROL_CHARS_RE, '').slice(0, 500).trim() || '-';
    var rec = {
      id: id,
      day: Math.max(1, Math.min(TOTAL_DAYS_MAX, parseInt(entry.day, 10) || 1)),
      cefr: VALID_CEFR.indexOf(entry.cefr) !== -1 ? entry.cefr : 'A1',
      part: VALID_PARTS.indexOf(entry.part) !== -1 ? entry.part : 'fill',
      prompt: cleanPrompt,
      userAnswer: String(entry.userAnswer == null ? '' : entry.userAnswer).replace(CONTROL_CHARS_RE, '').slice(0, 500),
      answer: cleanAns,
      hint: String(entry.hint == null ? '' : entry.hint).replace(CONTROL_CHARS_RE, '').slice(0, 500),
      wrongCount: Math.min(10000, ((prev && prev.wrongCount) || 0) + 1),
      box: 1,
      nextReviewAt: nowIso,
      resolved: false,
      updatedAt: nowIso
    };
    if (Array.isArray(entry.options) && entry.options.length <= 8) {
      rec.options = entry.options.map(function (o) { return String(o).replace(CONTROL_CHARS_RE, '').slice(0, 300); });
    } else if (prev && Array.isArray(prev.options)) {
      rec.options = prev.options;
    }
    state.mistakes[rec.id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[rec.id] = rec;
    writeThroughLocalStorage();
    if (db) {
      db.mistakes.put(rec).catch(function () {});
    }
    broadcastUpdate();
    notify();
    return rec;
  }

  // Called when a learner answers a question right in lesson.js Step 4.
  // Promotes SRS box: Box 1 -> Box 2 (due in +1 day, kept for SRS confirmation), Box >= 2 -> Box + 1 & resolved!
  function promoteMistakeFromLesson(id) {
    var prev = state.mistakes[id];
    if (!prev) return null;
    var nextBox = Math.min(5, (prev.box || 1) + 1);
    var isResolved = nextBox >= 3 || !!prev.resolved;
    var nowIso = new Date().toISOString();
    var rec = Object.assign({}, prev, {
      box: nextBox,
      nextReviewAt: addDaysIso(SRS_DAYS[nextBox] || 1),
      resolved: isResolved,
      updatedAt: nowIso
    });
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    writeThroughLocalStorage();
    if (db) {
      db.mistakes.put(rec).catch(function () {});
    }
    broadcastUpdate();
    notify();
    return rec;
  }

  function resolveMcExpectedOption(prev) {
    var rawAns = String(prev.answer == null ? '' : prev.answer).replace(/\*\*/g, '').trim();
    var opts = Array.isArray(prev.options) ? prev.options : [];
    if (!opts.length) return rawAns;
    for (var i = 0; i < opts.length; i++) {
      if (String(opts[i]).trim() === rawAns) return String(opts[i]).trim();
    }
    var normRaw = normalizeAnswer(rawAns);
    for (var j = 0; j < opts.length; j++) {
      if (normalizeAnswer(opts[j]) === normRaw) return String(opts[j]).trim();
    }
    // Heal legacy saved MC mistakes where multi-blank MC options like "are / doing" were joined as "are | doing"
    if (rawAns.indexOf(' | ') !== -1) {
      var slashRestored = rawAns.replace(/\s+\|\s+/g, ' / ');
      for (var k = 0; k < opts.length; k++) {
        if (String(opts[k]).trim() === slashRestored || normalizeAnswer(opts[k]) === normalizeAnswer(slashRestored)) {
          return String(opts[k]).trim();
        }
      }
    }
    return displayAnswer({ answer: rawAns });
  }

  // Called when a learner reviews & submits an answer inside #mistake-modal on index.html.
  function submitMistakeReview(id, rawUserInput) {
    var prev = state.mistakes[id];
    if (!prev) return { ok: false, notFound: true };
    var given = String(rawUserInput == null ? '' : rawUserInput).replace(CONTROL_CHARS_RE, '').trim();
    var qObj = { sentence: prev.prompt, answer: prev.answer };
    var isCorrect = false;
    var expectedDisplay = '';
    if (prev.part === 'mc' && Array.isArray(prev.options) && prev.options.length) {
      expectedDisplay = resolveMcExpectedOption(prev);
      isCorrect = (given !== '' && (given === expectedDisplay || normalizeAnswer(given) === normalizeAnswer(expectedDisplay)));
    } else {
      expectedDisplay = displayAnswer(qObj);
      isCorrect = textMatches(given, qObj);
    }

    var nowIso = new Date().toISOString();
    var rec;
    if (isCorrect) {
      var nextBox = Math.min(5, Math.max(2, (prev.box || 1) + 1));
      rec = Object.assign({}, prev, {
        box: nextBox,
        nextReviewAt: addDaysIso(SRS_DAYS[nextBox] || 1),
        resolved: true,
        updatedAt: nowIso
      });
      if (prev.part === 'mc' && expectedDisplay) rec.answer = expectedDisplay;
    } else {
      rec = Object.assign({}, prev, {
        userAnswer: given.slice(0, 500),
        wrongCount: Math.min(10000, (prev.wrongCount || 1) + 1),
        box: 1,
        nextReviewAt: nowIso,
        resolved: false,
        updatedAt: nowIso
      });
    }
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    writeThroughLocalStorage();
    if (db) {
      db.mistakes.put(rec).catch(function () {});
    }
    broadcastUpdate();
    notify();
    return {
      ok: isCorrect,
      mistake: rec,
      expected: expectedDisplay,
      given: given
    };
  }

  function getMistakes() {
    var list = Object.keys(state.mistakes).map(function (k) { return state.mistakes[k]; });
    list.sort(function (a, b) {
      if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
      if (a.day !== b.day) return a.day - b.day;
      return String(a.id).localeCompare(String(b.id));
    });
    return list;
  }

  function getUnresolvedMistakeCount() {
    var n = 0;
    Object.keys(state.mistakes).forEach(function (k) {
      if (state.mistakes[k] && !state.mistakes[k].resolved) n++;
    });
    return n;
  }

  function getDueMistakeCount() {
    var now = Date.now();
    var n = 0;
    Object.keys(state.mistakes).forEach(function (k) {
      var m = state.mistakes[k];
      if (!m) return;
      var dueTs = Date.parse(m.nextReviewAt || '') || 0;
      if (!m.resolved || dueTs <= now) n++;
    });
    return n;
  }

  function getStats() {
    var allMistakes = Object.keys(state.mistakes).length;
    var unresolved = getUnresolvedMistakeCount();
    return {
      completedDays: getCompletedDays().length,
      masteredVocab: getMasteredVocab().length,
      totalMistakes: allMistakes,
      unresolvedMistakes: unresolved,
      dueMistakes: getDueMistakeCount(),
      storageMode: state.storageMode
    };
  }

  /* ==========================================================================
   * 9. .json Backup Export / Import / Clear All Data
   * ========================================================================== */
  function buildBackupObject() {
    var scoreRows = Object.keys(state.dayScores)
      .map(function (k) { return state.dayScores[k]; })
      .sort(function (a, b) { return a.day - b.day; })
      .map(function (r) {
        return {
          day: r.day,
          score: r.score,
          total: r.total,
          pct: r.pct,
          completed: !!r.completed,
          updatedAt: r.updatedAt || new Date().toISOString()
        };
      });

    var vocabRows = Object.keys(state.vocabSrs)
      .map(function (k) { return state.vocabSrs[k]; })
      .sort(function (a, b) { return a.day - b.day || a.word.localeCompare(b.word); })
      .map(function (v) {
        return {
          word: v.word,
          day: v.day,
          cefr: v.cefr,
          mastered: !!v.mastered,
          box: v.box || 0,
          nextReviewAt: v.nextReviewAt || new Date().toISOString(),
          updatedAt: v.updatedAt || new Date().toISOString()
        };
      });

    var mistakeRows = getMistakes().map(function (m) {
      var out = {
        id: m.id,
        day: m.day,
        cefr: m.cefr,
        part: m.part,
        prompt: m.prompt,
        userAnswer: m.userAnswer || '',
        answer: m.answer,
        hint: m.hint || '',
        wrongCount: m.wrongCount || 1,
        box: m.box || 1,
        nextReviewAt: m.nextReviewAt || new Date().toISOString(),
        resolved: !!m.resolved,
        updatedAt: m.updatedAt || new Date().toISOString()
      };
      if (Array.isArray(m.options)) out.options = m.options.slice();
      return out;
    });

    return {
      app: 'english-learning-app',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      profile: {
        name: state.profile.name || '',
        theme: state.profile.theme === 'dark' ? 'dark' : 'light',
        streak: {
          count: (state.profile.streak && state.profile.streak.count) || 0,
          last: (state.profile.streak && state.profile.streak.last) || null
        },
        lastDay: state.profile.lastDay || 0,
        syncUrl: getSyncUrl()
      },
      dayScores: scoreRows,
      vocabSrs: vocabRows,
      mistakes: mistakeRows
    };
  }

  function exportBackupToFile() {
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return false;
    }
    var payload = buildBackupObject();
    var json = JSON.stringify(payload, null, 2);
    var blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    var objUrl = URL.createObjectURL(blob);
    try {
      var a = document.createElement('a');
      a.href = objUrl;
      a.download = 'english-workbook-backup-' + dateKey() + '.json';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setTimeout(function () {
        try { URL.revokeObjectURL(objUrl); } catch (e) {}
      }, 250);
    }
    return true;
  }

  function importBackupFromText(rawText) {
    var checked = validateBackupJson(rawText);
    if (!checked.ok) {
      return Promise.resolve(checked);
    }
    var clean = checked.data;
    if (!isReady) {
      dirtyBeforeReady = { replacedAll: true, profileFields: {}, dayScores: {}, vocabSrs: {}, mistakes: {} };
    }
    hydrateStateFromTables(clean.profile, clean.dayScores, clean.vocabSrs, clean.mistakes);
    writeThroughLocalStorage();
    lsSetStr(KEYS.migrated, clean.profile.migratedAt);

    var persistPromise = Promise.resolve();
    if (db) {
      persistPromise = db.transaction('rw', db.profile, db.dayScores, db.vocabSrs, db.mistakes, function () {
        db.profile.clear();
        db.dayScores.clear();
        db.vocabSrs.clear();
        db.mistakes.clear();
        db.profile.put(clean.profile);
        if (clean.dayScores.length) db.dayScores.bulkPut(clean.dayScores);
        if (clean.vocabSrs.length) db.vocabSrs.bulkPut(clean.vocabSrs);
        if (clean.mistakes.length) db.mistakes.bulkPut(clean.mistakes);
      });
    }
    return persistPromise.then(function () {
      broadcastUpdate();
      notify();
      return { ok: true, stats: getStats() };
    }).catch(function () {
      broadcastUpdate();
      notify();
      return { ok: true, stats: getStats() };
    });
  }

  function clearAllData() {
    var keepTheme = state.profile.theme === 'dark' ? 'dark' : 'light';
    var nowIso = new Date().toISOString();
    if (!isReady) {
      dirtyBeforeReady = { replacedAll: true, profileFields: {}, dayScores: {}, vocabSrs: {}, mistakes: {} };
    }
    state.profile = {
      id: 'main',
      name: '',
      theme: keepTheme,
      streak: { count: 0, last: null },
      lastDay: 0,
      syncUrl: '',
      migratedAt: nowIso,
      updatedAt: nowIso
    };
    state.dayScores = {};
    state.vocabSrs = {};
    state.mistakes = {};

    Object.keys(KEYS).forEach(function (k) { lsRemove(KEYS[k]); });
    lsSetStr(KEYS.theme, keepTheme);
    lsSetStr(KEYS.migrated, nowIso);

    var p = Promise.resolve();
    if (db) {
      p = db.transaction('rw', db.profile, db.dayScores, db.vocabSrs, db.mistakes, function () {
        db.profile.clear();
        db.dayScores.clear();
        db.vocabSrs.clear();
        db.mistakes.clear();
        db.profile.put(state.profile);
      });
    }
    return p.then(function () {
      broadcastUpdate();
      notify();
      return true;
    }).catch(function () {
      broadcastUpdate();
      notify();
      return true;
    });
  }

  /* ==========================================================================
   * 10. Optional Google Sheets Sync (Hardened URL + sendBeacon on hidden)
   * ========================================================================== */
  function buildSyncPayload(totalDays) {
    return {
      source: 'english-learning-app',
      name: state.profile.name || '',
      streak: getStreak(),
      completedDays: getCompletedDays(),
      dayScores: getDayScoresMap(),
      masteredVocab: getMasteredVocab(),
      unresolvedMistakes: getUnresolvedMistakeCount(),
      lastDay: getLastDay(),
      totalDays: totalDays || TOTAL_DAYS_MAX,
      updatedAt: new Date().toISOString()
    };
  }

  function syncNow(totalDays) {
    var url = getSyncUrl();
    if (!url) {
      return Promise.resolve({ ok: false, skipped: true, message: 'Chưa cấu hình Google Sheets — dữ liệu đang lưu an toàn 100% offline trên máy.' });
    }
    var body = JSON.stringify(buildSyncPayload(totalDays));
    if (typeof fetch !== 'function') {
      return Promise.resolve({ ok: false, message: 'Môi trường không hỗ trợ fetch.' });
    }
    return fetch(url, { method: 'POST', body: body, mode: 'no-cors', keepalive: true })
      .then(function () {
        return { ok: true, message: 'Đã gửi đồng bộ lúc ' + new Date().toLocaleTimeString('vi-VN') + '.' };
      })
      .catch(function () {
        return { ok: false, message: 'Không thể kết nối mạng. Tiến độ vẫn được lưu đầy đủ trong cơ sở dữ liệu Offline trên máy.' };
      });
  }

  function syncOnHidden(totalDays) {
    var url = getSyncUrl();
    if (!url) return false;
    var body = JSON.stringify(buildSyncPayload(totalDays));
    var sent = false;
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && typeof Blob !== 'undefined') {
      try {
        var blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
        sent = navigator.sendBeacon(url, blob);
      } catch (e) {
        sent = false;
      }
    }
    if (!sent && typeof fetch === 'function') {
      try {
        fetch(url, { method: 'POST', body: body, mode: 'no-cors', keepalive: true }).catch(function () {});
        sent = true;
      } catch (e) {}
    }
    return sent;
  }

  return {
    MAX_BACKUP_BYTES: MAX_BACKUP_BYTES,
    SYNC_URL_REGEX: SYNC_URL_REGEX,
    ready: readyPromise,
    subscribe: subscribe,
    reload: reloadFromDexie,

    // Sanitizer & validators
    sanitizeCurriculumHtml: sanitizeCurriculumHtml,
    validateSyncUrl: validateSyncUrl,
    validateBackupObject: validateBackupObject,
    validateBackupJson: validateBackupJson,

    // Answer grading helpers
    normalizeAnswer: normalizeAnswer,
    normalizeVariants: normalizeVariants,
    splitAlternatives: splitAlternatives,
    acceptedAnswers: acceptedAnswers,
    textMatches: textMatches,
    displayAnswer: displayAnswer,

    // Profile, theme, streak, scores, vocab
    getProfile: getProfile,
    updateProfile: updateProfile,
    getTheme: getTheme,
    setTheme: setTheme,
    getLastDay: getLastDay,
    setLastDay: setLastDay,
    getSyncUrl: getSyncUrl,
    getStreak: getStreak,
    bumpStreak: bumpStreak,
    getCompletedDays: getCompletedDays,
    getDayScoresMap: getDayScoresMap,
    recordDayScore: recordDayScore,
    getMasteredVocab: getMasteredVocab,
    isVocabMastered: isVocabMastered,
    toggleVocabMastered: toggleVocabMastered,

    // Mistake Bank SRS
    mistakeId: mistakeId,
    recordMistake: recordMistake,
    promoteMistakeFromLesson: promoteMistakeFromLesson,
    submitMistakeReview: submitMistakeReview,
    getMistakes: getMistakes,
    getUnresolvedMistakeCount: getUnresolvedMistakeCount,
    getDueMistakeCount: getDueMistakeCount,
    getStats: getStats,

    // Backup & Sync
    buildBackupObject: buildBackupObject,
    exportBackupToFile: exportBackupToFile,
    importBackupFromText: importBackupFromText,
    clearAllData: clearAllData,
    buildSyncPayload: buildSyncPayload,
    syncNow: syncNow,
    syncOnHidden: syncOnHidden
  };
});
