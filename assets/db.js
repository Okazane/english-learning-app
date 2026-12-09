/* English Learning App — Local IndexedDB Layer (Dexie.js v4 -> Schema v3),
 * Unified Anti-Avalanche SRS Engine (Vocab + Mistakes), Draft Autosave, Study Logs,
 * Settings, Annotations, Custom Vocab Media, Word-Level Contraction-Aware Diff,
 * .json Backup v1/v2 Validator & Hardened Sync Engine.
 * Works both in the browser (window.EngDB & window.VocabDB) and in Node.js test suites (module.exports).
 */
(function (root, factory) {
  var api = factory(root || globalThis);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EngDB = api;
    root.VocabDB = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var MAX_BACKUP_BYTES = 5 * 1024 * 1024; // 5 MB strict limit
  var MAX_CUSTOM_IMAGE_BYTES = 250 * 1024; // 250 KB strict limit per custom vocab image
  var CUSTOM_IMAGE_DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif|avif|bmp);base64,[A-Za-z0-9+/=]+$/i;
  var TOTAL_DAYS_MAX = 180;
  var VALID_CEFR = ['A1', 'A2', 'A2+', 'B1', 'B1+', 'B2'];
  var VALID_PARTS = ['mc', 'fill', 'build', 'trans', 'review'];
  var SYNC_URL_REGEX = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

  var KEYS = {
    // Lightweight instant-paint keys mirrored to localStorage
    theme: 'eng:theme',
    fontSize: 'eng:font-size',
    name: 'eng:student-name',
    lastDay: 'eng:last-day',
    // Migration/IDB sentinel flags
    migrated: 'eng:idb-migrated-v1',
    idbActive: 'eng:idb-active-v2',
    // Legacy v1 keys (read-only for one-time migration, cleared on clearAllData)
    streak: 'eng:streak',
    completed: 'eng:completed-days',
    scores: 'eng:day-scores',
    mastered: 'eng:mastered-vocab',
    vocabSrs: 'eng:vocab-srs',
    mistakes: 'eng:mistakes',
    syncUrl: 'eng:sync-url'
  };

  var STAGE_RANGES = {
    1: [1, 14],
    2: [15, 30],
    3: [31, 46],
    4: [47, 60],
    5: [61, 120],
    6: [121, 180]
  };

  var SRS_RATINGS = { AGAIN: 1, HARD: 2, GOOD: 3, EASY: 4 };
  var SRS_GOOD_INTERVALS = [1, 3, 7, 14, 30];  // boxes 1..5
  var SRS_EASY_INTERVALS = [3, 7, 14, 30, 60]; // boxes 1..5
  var SRS_DAYS = [0, 1, 3, 7, 14, 30];

  var DEFAULT_SETTINGS = {
    fontSize: 'md',
    dailyGoalMinutes: 25,
    ttsRate: 0.9,
    ttsAccent: 'en-US',
    showVocabImages: true,
    flashcardVisualClue: true,
    lastBackupPromptDate: ''
  };
  var ALLOWED_SETTINGS_KEYS = {
    fontSize: true,
    dailyGoalMinutes: true,
    ttsRate: true,
    ttsAccent: true,
    showVocabImages: true,
    flashcardVisualClue: true,
    lastBackupPromptDate: true
  };

  var buildMeta = {
    appBuildId: '',
    contentVersion: '4.0.0'
  };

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
    return String(txt)
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function extractSafeClassAttr(attrStr) {
    if (!attrStr) return '';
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
   * 3. Contraction-Aware Answer Normalization, Grading, Levenshtein & Word Diff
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

  function levenshtein(a, b) {
    var s = String(a == null ? '' : a);
    var t = String(b == null ? '' : b);
    var m = s.length;
    var n = t.length;
    if (m === 0) return n;
    if (n === 0) return m;
    var prev = new Array(n + 1);
    var curr = new Array(n + 1);
    var i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      curr[0] = i;
      for (j = 1; j <= n; j++) {
        var cost = s.charCodeAt(i - 1) === t.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      var tmp = prev; prev = curr; curr = tmp;
    }
    return prev[n];
  }

  // Active typing recall matcher for vocabulary: exact normalized match or Levenshtein <= 1 for single words (>= 4 chars)
  function vocabMatches(userStr, expectedWord) {
    var u = normalizeAnswer(userStr);
    var e = normalizeAnswer(expectedWord);
    if (!u || !e) return { ok: false, exact: false, distance: 99 };
    if (u === e) return { ok: true, exact: true, distance: 0 };
    var isSingleWord = e.indexOf(' ') === -1 && u.indexOf(' ') === -1;
    var dist = levenshtein(u, e);
    if (isSingleWord && e.length >= 4 && dist <= 1) {
      return { ok: true, exact: false, distance: dist };
    }
    return { ok: false, exact: false, distance: dist };
  }

  // LCS word-level diff between two arrays of normalized word tokens
  function computeWordLcsDiff(uWords, cWords) {
    var m = uWords.length;
    var n = cWords.length;
    var dp = new Array(m + 1);
    var i, j;
    for (i = 0; i <= m; i++) {
      dp[i] = new Array(n + 1);
      for (j = 0; j <= n; j++) dp[i][j] = 0;
    }
    for (i = m - 1; i >= 0; i--) {
      for (j = n - 1; j >= 0; j--) {
        if (uWords[i] === cWords[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }
    var lcsLen = dp[0][0];
    var editDist = (m - lcsLen) + (n - lcsLen);
    var tokens = [];
    i = 0; j = 0;
    while (i < m && j < n) {
      if (uWords[i] === cWords[j]) {
        tokens.push({ text: cWords[j], kind: 'same' });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        tokens.push({ text: uWords[i], kind: 'del' });
        i++;
      } else {
        tokens.push({ text: cWords[j], kind: 'ins' });
        j++;
      }
    }
    while (i < m) {
      tokens.push({ text: uWords[i], kind: 'del' });
      i++;
    }
    while (j < n) {
      tokens.push({ text: cWords[j], kind: 'ins' });
      j++;
    }
    return { tokens: tokens, distance: editDist };
  }

  function wordDiff(userStr, acceptedList) {
    var candidates = [];
    if (Array.isArray(acceptedList)) {
      candidates = splitAlternatives(acceptedList);
    } else if (acceptedList && typeof acceptedList === 'object') {
      candidates = acceptedAnswers(acceptedList);
    } else if (typeof acceptedList === 'string') {
      candidates = splitAlternatives(acceptedList);
    }
    candidates = candidates
      .map(function (c) { return String(c == null ? '' : c).replace(/\*\*/g, '').trim(); })
      .filter(Boolean);

    var userVariants = normalizeVariants(userStr);
    if (!candidates.length) {
      var uOnly = userVariants[0] ? userVariants[0].split(' ') : [];
      return {
        tokens: uOnly.map(function (w) { return { text: w, kind: 'del' }; }),
        closestExpected: ''
      };
    }

    var best = null;
    for (var ci = 0; ci < candidates.length; ci++) {
      var cand = candidates[ci];
      var candVariants = normalizeVariants(cand);
      for (var ui = 0; ui < userVariants.length; ui++) {
        var uWords = userVariants[ui] ? userVariants[ui].split(' ') : [];
        for (var vi = 0; vi < candVariants.length; vi++) {
          var cWords = candVariants[vi] ? candVariants[vi].split(' ') : [];
          var res = computeWordLcsDiff(uWords, cWords);
          var lenDiff = Math.abs(uWords.length - cWords.length);
          if (
            !best ||
            res.distance < best.distance ||
            (res.distance === best.distance && lenDiff < best.lenDiff)
          ) {
            best = {
              distance: res.distance,
              lenDiff: lenDiff,
              tokens: res.tokens,
              closestExpected: cand
            };
          }
        }
      }
    }

    return {
      tokens: best ? best.tokens : [],
      closestExpected: best ? best.closestExpected : candidates[0]
    };
  }

  /* ==========================================================================
   * 4. Local-Date Calendar Helpers & Deterministic Fuzzing
   * ========================================================================== */
  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function dateKey(d) {
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    var dt = d instanceof Date ? d : new Date();
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  function isoToLocalDateKey(isoStr, fallbackDateKey) {
    if (typeof isoStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoStr)) return isoStr;
    var ts = Date.parse(isoStr || '');
    if (!Number.isNaN(ts)) return dateKey(new Date(ts));
    return fallbackDateKey || dateKey();
  }

  function addLocalDays(baseDateStr, deltaDays) {
    var base = dateKey(baseDateStr);
    var parts = base.split('-');
    // Noon local time avoids DST transitions shifting calendar dates
    var dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0, 0);
    dt.setDate(dt.getDate() + (parseInt(deltaDays, 10) || 0));
    return dateKey(dt);
  }

  function diffLocalDays(laterDateStr, earlierDateStr) {
    var a = dateKey(laterDateStr).split('-');
    var b = dateKey(earlierDateStr).split('-');
    var utcA = Date.UTC(parseInt(a[0], 10), parseInt(a[1], 10) - 1, parseInt(a[2], 10));
    var utcB = Date.UTC(parseInt(b[0], 10), parseInt(b[1], 10) - 1, parseInt(b[2], 10));
    return Math.round((utcA - utcB) / 86400000);
  }

  function addDaysIso(days, baseDateStr) {
    if (baseDateStr) {
      var target = addLocalDays(baseDateStr, days);
      var p = target.split('-');
      return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10), 12, 0, 0, 0).toISOString();
    }
    var d = new Date();
    if (days > 0) d.setDate(d.getDate() + days);
    return d.toISOString();
  }

  function simpleHash(str) {
    var h = 2166136261;
    var s = String(str || '');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function vocabKey(en) { return String(en == null ? '' : en).trim().toLowerCase(); }

  /* ==========================================================================
   * 5. Strict .json Backup Validator v1 & v2 (<= 5 MB, Anti-Prototype-Pollution)
   * ========================================================================== */
  function isForbiddenKey(key) {
    return key === '__proto__' || key === 'constructor' || key === 'prototype';
  }
  var CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
  var DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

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
      if (isForbiddenKey(own[i])) return false;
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
      if (isForbiddenKey(key)) return true;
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
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(val)) return false;
    return true;
  }

  function isIntInRange(val, min, max) {
    return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
  }

  function isFiniteNumInRange(val, min, max) {
    return typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;
  }

  function isValidIsoOrEmpty(val) {
    if (typeof val !== 'string' || val.length > 64 || CONTROL_CHARS_RE.test(val)) return false;
    if (val === '') return true;
    var t = Date.parse(val);
    return !Number.isNaN(t);
  }

  function validateSettingEntry(key, val) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_SETTINGS_KEYS, key)) return { ok: false };
    if (key === 'fontSize') {
      return (val === 'sm' || val === 'md' || val === 'lg') ? { ok: true, value: val } : { ok: false };
    }
    if (key === 'dailyGoalMinutes') {
      return isIntInRange(val, 5, 120) ? { ok: true, value: val } : { ok: false };
    }
    if (key === 'ttsRate') {
      return isFiniteNumInRange(val, 0.5, 1.5) ? { ok: true, value: Math.round(val * 100) / 100 } : { ok: false };
    }
    if (key === 'ttsAccent') {
      return (isSafeString(val, 2, 16) && /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,4})*$/.test(val))
        ? { ok: true, value: val } : { ok: false };
    }
    if (key === 'showVocabImages' || key === 'flashcardVisualClue') {
      return typeof val === 'boolean' ? { ok: true, value: val } : { ok: false };
    }
    if (key === 'lastBackupPromptDate') {
      return (val === '' || (typeof val === 'string' && DATE_KEY_RE.test(val)))
        ? { ok: true, value: val } : { ok: false };
    }
    return { ok: false };
  }

  function validateBackupObject(rawObj) {
    if (!isPlainSafeObject(rawObj) || hasForbiddenKeysDeep(rawObj, 0)) {
      return { ok: false, error: 'Tệp sao lưu không hợp lệ hoặc chứa khoá bị cấm (prototype pollution).' };
    }
    if (rawObj.app !== 'english-learning-app') {
      return { ok: false, error: 'Tệp sao lưu không phải của English Learning App.' };
    }
    var ver = rawObj.schemaVersion;
    if (ver !== 1 && ver !== 2) {
      if (typeof ver === 'number' && ver > 2) {
        return { ok: false, error: 'Phiên bản tệp sao lưu mới hơn ứng dụng hiện tại. Vui lòng cập nhật ứng dụng trước khi nhập.' };
      }
      return { ok: false, error: 'Phiên bản tệp sao lưu không được hỗ trợ (hỗ trợ schemaVersion = 1 hoặc 2).' };
    }

    var allowedRoot = ver === 1
      ? {
          app: true, schemaVersion: true, exportedAt: true,
          profile: true, dayScores: true, vocabSrs: true, mistakes: true
        }
      : {
          app: true, schemaVersion: true, appBuildId: true, contentVersion: true, exportedAt: true,
          profile: true, dayScores: true, vocabSrs: true, mistakes: true,
          drafts: true, studyLogs: true, settings: true, annotations: true, customMedia: true
        };

    if (!onlyAllowedKeys(rawObj, allowedRoot)) {
      return { ok: false, error: 'Tệp sao lưu chứa trường dữ liệu lạ không thuộc cấu trúc của ứng dụng.' };
    }
    if (rawObj.exportedAt != null && !isValidIsoOrEmpty(rawObj.exportedAt)) {
      return { ok: false, error: 'Trường exportedAt không hợp lệ.' };
    }
    if (ver === 2) {
      if (rawObj.appBuildId != null && !isSafeString(rawObj.appBuildId, 0, 64)) {
        return { ok: false, error: 'Trường appBuildId không hợp lệ.' };
      }
      if (rawObj.contentVersion != null && !isSafeString(rawObj.contentVersion, 0, 32)) {
        return { ok: false, error: 'Trường contentVersion không hợp lệ.' };
      }
    }

    // Validate profile
    var p = rawObj.profile;
    var allowedProfile = ver === 1
      ? { id: true, name: true, theme: true, streak: true, lastDay: true, syncUrl: true, updatedAt: true, migratedAt: true }
      : { id: true, name: true, theme: true, streak: true, lastDay: true, syncUrl: true, skippedStages: true, updatedAt: true, migratedAt: true };
    if (!isPlainSafeObject(p) || !onlyAllowedKeys(p, allowedProfile)) {
      return { ok: false, error: 'Mục hồ sơ học viên (profile) không đúng định dạng.' };
    }
    if (!isSafeString(p.name == null ? '' : p.name, 0, 120)) {
      return { ok: false, error: 'Tên học viên không hợp lệ (tối đa 120 ký tự).' };
    }
    var theme = p.theme === 'dark' ? 'dark' : (p.theme === 'light' ? 'light' : null);
    if (!theme) {
      return { ok: false, error: 'Giao diện (theme) phải là "light" hoặc "dark".' };
    }
    var allowedStreak = ver === 1
      ? { count: true, last: true }
      : { count: true, last: true, freezes: true, lastFreezeMilestone: true, lastFreezeUsedDate: true };
    if (!isPlainSafeObject(p.streak) || !onlyAllowedKeys(p.streak, allowedStreak)) {
      return { ok: false, error: 'Dữ liệu chuỗi ngày học (streak) không hợp lệ.' };
    }
    if (!isIntInRange(p.streak.count, 0, 10000)) {
      return { ok: false, error: 'Số ngày streak vượt quá giới hạn hợp lệ.' };
    }
    if (p.streak.last !== null && !(typeof p.streak.last === 'string' && DATE_KEY_RE.test(p.streak.last))) {
      return { ok: false, error: 'Ngày streak gần nhất phải có dạng YYYY-MM-DD hoặc null.' };
    }
    var freezes = 0;
    var lastFreezeMilestone = 0;
    var lastFreezeUsedDate = null;
    if (ver === 2) {
      if (p.streak.freezes !== undefined) {
        if (!isIntInRange(p.streak.freezes, 0, 2)) {
          return { ok: false, error: 'Số khiên bảo vệ streak phải từ 0 đến 2.' };
        }
        freezes = p.streak.freezes;
      }
      if (p.streak.lastFreezeMilestone !== undefined) {
        if (!isIntInRange(p.streak.lastFreezeMilestone, 0, 2000)) {
          return { ok: false, error: 'Mốc nhận khiên streak không hợp lệ.' };
        }
        lastFreezeMilestone = p.streak.lastFreezeMilestone;
      }
      if (p.streak.lastFreezeUsedDate !== undefined && p.streak.lastFreezeUsedDate !== null) {
        if (!(typeof p.streak.lastFreezeUsedDate === 'string' && DATE_KEY_RE.test(p.streak.lastFreezeUsedDate))) {
          return { ok: false, error: 'Ngày dùng khiên streak không hợp lệ.' };
        }
        lastFreezeUsedDate = p.streak.lastFreezeUsedDate;
      }
    }
    if (!isIntInRange(p.lastDay, 0, TOTAL_DAYS_MAX)) {
      return { ok: false, error: 'Ngày học gần nhất (lastDay) phải nằm trong khoảng 0..180.' };
    }
    var syncCheck = validateSyncUrl(p.syncUrl == null ? '' : p.syncUrl);
    if (!syncCheck.ok || typeof (p.syncUrl == null ? '' : p.syncUrl) !== 'string') {
      return { ok: false, error: 'Địa chỉ syncUrl trong tệp sao lưu không hợp lệ.' };
    }

    // Validate optional profile.skippedStages (v2)
    var cleanSkippedStages = {};
    if (ver === 2 && p.skippedStages !== undefined) {
      if (!isPlainSafeObject(p.skippedStages)) {
        return { ok: false, error: 'Dữ liệu vượt chặng (skippedStages) không hợp lệ.' };
      }
      var sKeys = Object.keys(p.skippedStages);
      if (sKeys.length > 6) {
        return { ok: false, error: 'Danh sách skippedStages vượt quá 6 chặng.' };
      }
      for (var si = 0; si < sKeys.length; si++) {
        var sk = sKeys[si];
        var stageNum = parseInt(sk, 10);
        if (!/^[1-6]$/.test(sk) || !isIntInRange(stageNum, 1, 6)) {
          return { ok: false, error: 'Mã chặng trong skippedStages không hợp lệ.' };
        }
        var sv = p.skippedStages[sk];
        if (!isPlainSafeObject(sv) || !onlyAllowedKeys(sv, { stage: true, score: true, total: true, pct: true, passed: true, skippedAt: true })) {
          return { ok: false, error: 'Bản ghi skippedStages[' + sk + '] không hợp lệ.' };
        }
        if (sv.stage !== stageNum || !isIntInRange(sv.total, 1, 500) || !isIntInRange(sv.score, 0, sv.total) || !isFiniteNumInRange(sv.pct, 0, 100)) {
          return { ok: false, error: 'Điểm số trong skippedStages[' + sk + '] không hợp lệ.' };
        }
        if (!isValidIsoOrEmpty(sv.skippedAt == null ? '' : sv.skippedAt)) {
          return { ok: false, error: 'Thời gian skippedAt trong skippedStages[' + sk + '] không hợp lệ.' };
        }
        cleanSkippedStages[stageNum] = {
          stage: stageNum,
          score: sv.score,
          total: sv.total,
          pct: Math.round(sv.pct),
          passed: sv.passed !== undefined ? !!sv.passed : Math.round(sv.pct) >= 80,
          skippedAt: sv.skippedAt || new Date().toISOString()
        };
      }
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
      if (!isFiniteNumInRange(ds.pct, 0, 100)) {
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
    var allowedVocab = ver === 1
      ? { word: true, day: true, cefr: true, mastered: true, box: true, nextReviewAt: true, updatedAt: true }
      : {
          word: true, vid: true, day: true, cefr: true, mastered: true, box: true,
          dueDate: true, nextReviewAt: true, intervalDays: true, lapses: true,
          lowPriority: true, isCore: true, updatedAt: true
        };
    var seenWords = {};
    var cleanVocab = [];
    var todayStr = dateKey();
    var v1MasteredSpreadIdx = 0;

    for (var j = 0; j < rawObj.vocabSrs.length; j++) {
      var vs = rawObj.vocabSrs[j];
      if (!isPlainSafeObject(vs) || !onlyAllowedKeys(vs, allowedVocab)) {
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
      if (!isValidIsoOrEmpty(vs.nextReviewAt == null ? '' : vs.nextReviewAt) || !isValidIsoOrEmpty(vs.updatedAt == null ? '' : vs.updatedAt)) {
        return { ok: false, error: 'Thời gian ôn tập tại vocabSrs[' + j + '] không hợp lệ.' };
      }

      var vVid = '';
      var vDueDate = '';
      var vInterval = 1;
      var vLapses = 0;
      var vLowPriority = false;
      var vIsCore = true;

      if (ver === 2) {
        if (vs.vid !== undefined) {
          if (!isSafeString(vs.vid, 0, 64)) return { ok: false, error: 'Trường vid tại vocabSrs[' + j + '] không hợp lệ.' };
          vVid = vs.vid;
        }
        if (vs.dueDate !== undefined) {
          if (!(typeof vs.dueDate === 'string' && DATE_KEY_RE.test(vs.dueDate))) {
            return { ok: false, error: 'Ngày dueDate tại vocabSrs[' + j + '] không hợp lệ.' };
          }
          vDueDate = vs.dueDate;
        }
        if (vs.intervalDays !== undefined) {
          if (!isIntInRange(vs.intervalDays, 0, 3650)) {
            return { ok: false, error: 'intervalDays tại vocabSrs[' + j + '] không hợp lệ.' };
          }
          vInterval = vs.intervalDays;
        }
        if (vs.lapses !== undefined) {
          if (!isIntInRange(vs.lapses, 0, 10000)) {
            return { ok: false, error: 'lapses tại vocabSrs[' + j + '] không hợp lệ.' };
          }
          vLapses = vs.lapses;
        }
        if (vs.lowPriority !== undefined) {
          if (typeof vs.lowPriority !== 'boolean') return { ok: false, error: 'lowPriority tại vocabSrs[' + j + '] phải là boolean.' };
          vLowPriority = vs.lowPriority;
        }
        if (vs.isCore !== undefined) {
          if (typeof vs.isCore !== 'boolean') return { ok: false, error: 'isCore tại vocabSrs[' + j + '] phải là boolean.' };
          vIsCore = vs.isCore;
        }
      }

      if (!vDueDate) {
        if (ver === 1 && vs.mastered) {
          // Spread upgraded v1 mastered cards across 1..14 local days to prevent review avalanche
          var spreadOffset = 1 + (v1MasteredSpreadIdx % 14);
          v1MasteredSpreadIdx++;
          vDueDate = addLocalDays(todayStr, spreadOffset);
          vInterval = spreadOffset;
        } else {
          vDueDate = isoToLocalDateKey(vs.nextReviewAt, todayStr);
          vInterval = Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (vs.box || 1) - 1))] || 1);
        }
      }

      cleanVocab.push({
        word: normWord,
        vid: vVid,
        day: vs.day,
        cefr: vs.cefr,
        mastered: vs.mastered,
        box: vs.box,
        dueDate: vDueDate,
        nextReviewAt: vs.nextReviewAt || addDaysIso(0, vDueDate),
        intervalDays: vInterval,
        lapses: vLapses,
        lowPriority: vLowPriority,
        isCore: vIsCore,
        updatedAt: vs.updatedAt || new Date().toISOString()
      });
    }

    // Validate mistakes
    if (!Array.isArray(rawObj.mistakes) || rawObj.mistakes.length > 10000) {
      return { ok: false, error: 'Danh sách sổ tay câu sai (mistakes) không hợp lệ hoặc quá lớn.' };
    }
    var allowedMistake = ver === 1
      ? {
          id: true, day: true, cefr: true, part: true, prompt: true,
          userAnswer: true, answer: true, hint: true, options: true,
          wrongCount: true, box: true, nextReviewAt: true, resolved: true, updatedAt: true
        }
      : {
          id: true, qid: true, legacyId: true, day: true, cefr: true, part: true, prompt: true,
          userAnswer: true, answer: true, hint: true, options: true,
          wrongCount: true, box: true, dueDate: true, nextReviewAt: true,
          intervalDays: true, lapses: true, resolved: true, updatedAt: true
        };
    var seenMistakes = {};
    var cleanMistakes = [];
    for (var mIdx = 0; mIdx < rawObj.mistakes.length; mIdx++) {
      var mk = rawObj.mistakes[mIdx];
      if (!isPlainSafeObject(mk) || !onlyAllowedKeys(mk, allowedMistake)) {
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
      if (!isValidIsoOrEmpty(mk.nextReviewAt == null ? '' : mk.nextReviewAt) || !isValidIsoOrEmpty(mk.updatedAt == null ? '' : mk.updatedAt)) {
        return { ok: false, error: 'Thời gian ôn tập tại mistakes[' + mIdx + '] không hợp lệ.' };
      }
      var mQid = '';
      var mLegacyId = undefined;
      var mDueDate = '';
      var mInterval = Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (mk.box || 1) - 1))] || 1);
      var mLapses = 0;

      if (ver === 2) {
        if (mk.qid !== undefined && mk.qid !== null) {
          if (!isSafeString(mk.qid, 0, 80)) return { ok: false, error: 'qid tại mistakes[' + mIdx + '] không hợp lệ.' };
          mQid = mk.qid;
        }
        if (mk.legacyId !== undefined && mk.legacyId !== null) {
          if (!isSafeString(mk.legacyId, 0, 80)) return { ok: false, error: 'legacyId tại mistakes[' + mIdx + '] không hợp lệ.' };
          mLegacyId = mk.legacyId;
        }
        if (mk.dueDate !== undefined) {
          if (!(typeof mk.dueDate === 'string' && DATE_KEY_RE.test(mk.dueDate))) {
            return { ok: false, error: 'dueDate tại mistakes[' + mIdx + '] không hợp lệ.' };
          }
          mDueDate = mk.dueDate;
        }
        if (mk.intervalDays !== undefined) {
          if (!isIntInRange(mk.intervalDays, 0, 3650)) return { ok: false, error: 'intervalDays tại mistakes[' + mIdx + '] không hợp lệ.' };
          mInterval = mk.intervalDays;
        }
        if (mk.lapses !== undefined) {
          if (!isIntInRange(mk.lapses, 0, 10000)) return { ok: false, error: 'lapses tại mistakes[' + mIdx + '] không hợp lệ.' };
          mLapses = mk.lapses;
        }
      }
      if (!mDueDate) {
        mDueDate = isoToLocalDateKey(mk.nextReviewAt, todayStr);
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
        qid: mQid || (/^q_/.test(mk.id) ? mk.id : ''),
        day: mk.day,
        cefr: mk.cefr,
        part: mk.part,
        prompt: mk.prompt,
        userAnswer: mk.userAnswer,
        answer: mk.answer,
        hint: mk.hint == null ? '' : mk.hint,
        wrongCount: mk.wrongCount,
        box: mk.box,
        dueDate: mDueDate,
        nextReviewAt: mk.nextReviewAt || addDaysIso(0, mDueDate),
        intervalDays: mInterval,
        lapses: mLapses,
        resolved: mk.resolved,
        updatedAt: mk.updatedAt || new Date().toISOString()
      };
      if (mLegacyId) rec.legacyId = mLegacyId;
      if (cleanOpts) rec.options = cleanOpts;
      cleanMistakes.push(rec);
    }

    // Validate v2 extended tables: drafts, studyLogs, settings, annotations, customMedia
    var cleanDrafts = [];
    var cleanStudyLogs = [];
    var cleanSettings = [];
    var cleanAnnotations = [];
    var cleanCustomMedia = [];
    var hasCustomMedia = false;

    if (ver === 2) {
      // drafts
      if (rawObj.drafts !== undefined) {
        if (!Array.isArray(rawObj.drafts) || rawObj.drafts.length > TOTAL_DAYS_MAX) {
          return { ok: false, error: 'Danh sách bản nháp (drafts) không hợp lệ.' };
        }
        var seenDraftDays = {};
        for (var di = 0; di < rawObj.drafts.length; di++) {
          var dr = rawObj.drafts[di];
          if (!isPlainSafeObject(dr) || !onlyAllowedKeys(dr, {
            day: true, contentVersion: true, answers: true, firstAttempt: true, flags: true, mode: true, updatedAt: true
          })) {
            return { ok: false, error: 'Bản ghi drafts[' + di + '] không đúng cấu trúc.' };
          }
          if (!isIntInRange(dr.day, 1, TOTAL_DAYS_MAX) || seenDraftDays[dr.day]) {
            return { ok: false, error: 'Ngày của drafts[' + di + '] không hợp lệ hoặc trùng lặp.' };
          }
          seenDraftDays[dr.day] = true;
          if (!isSafeString(dr.contentVersion == null ? '' : dr.contentVersion, 0, 32)) {
            return { ok: false, error: 'contentVersion trong drafts[' + di + '] không hợp lệ.' };
          }
          if (dr.mode !== 'guided' && dr.mode !== 'exam') {
            return { ok: false, error: 'Chế độ mode trong drafts[' + di + '] phải là "guided" hoặc "exam".' };
          }
          if (!isValidIsoOrEmpty(dr.updatedAt == null ? '' : dr.updatedAt)) {
            return { ok: false, error: 'updatedAt trong drafts[' + di + '] không hợp lệ.' };
          }
          var cleanAnsMap = {};
          if (dr.answers !== undefined) {
            if (!isPlainSafeObject(dr.answers)) return { ok: false, error: 'answers trong drafts[' + di + '] không hợp lệ.' };
            var aKeys = Object.keys(dr.answers);
            if (aKeys.length > 200) return { ok: false, error: 'Quá nhiều câu trả lời trong drafts[' + di + '].' };
            for (var ak = 0; ak < aKeys.length; ak++) {
              var kName = aKeys[ak];
              if (!isSafeString(kName, 1, 80) || !isSafeMultilineString(dr.answers[kName], 0, 1000)) {
                return { ok: false, error: 'Câu trả lời nháp trong drafts[' + di + '] không hợp lệ.' };
              }
              cleanAnsMap[kName] = dr.answers[kName];
            }
          }
          var cleanFirstMap = {};
          if (dr.firstAttempt !== undefined) {
            if (!isPlainSafeObject(dr.firstAttempt)) return { ok: false, error: 'firstAttempt trong drafts[' + di + '] không hợp lệ.' };
            var fKeys = Object.keys(dr.firstAttempt);
            if (fKeys.length > 200) return { ok: false, error: 'Quá nhiều mục firstAttempt trong drafts[' + di + '].' };
            for (var fk = 0; fk < fKeys.length; fk++) {
              var fkName = fKeys[fk];
              var fa = dr.firstAttempt[fkName];
              if (!isSafeString(fkName, 1, 80) || !isPlainSafeObject(fa) || !onlyAllowedKeys(fa, { ok: true, given: true }) || typeof fa.ok !== 'boolean' || !isSafeMultilineString(fa.given == null ? '' : fa.given, 0, 1000)) {
                return { ok: false, error: 'Mục firstAttempt trong drafts[' + di + '] không hợp lệ.' };
              }
              cleanFirstMap[fkName] = { ok: fa.ok, given: fa.given || '' };
            }
          }
          var cleanFlags = [];
          if (dr.flags !== undefined) {
            if (!Array.isArray(dr.flags) || dr.flags.length > 200) {
              return { ok: false, error: 'flags trong drafts[' + di + '] không hợp lệ.' };
            }
            for (var fli = 0; fli < dr.flags.length; fli++) {
              if (!isSafeString(dr.flags[fli], 1, 80)) return { ok: false, error: 'Cờ đánh dấu trong drafts[' + di + '] không hợp lệ.' };
              if (cleanFlags.indexOf(dr.flags[fli]) === -1) cleanFlags.push(dr.flags[fli]);
            }
          }
          cleanDrafts.push({
            day: dr.day,
            contentVersion: dr.contentVersion || '4.0.0',
            answers: cleanAnsMap,
            firstAttempt: cleanFirstMap,
            flags: cleanFlags,
            mode: dr.mode,
            updatedAt: dr.updatedAt || new Date().toISOString()
          });
        }
      }

      // studyLogs
      if (rawObj.studyLogs !== undefined) {
        if (!Array.isArray(rawObj.studyLogs) || rawObj.studyLogs.length > 4000) {
          return { ok: false, error: 'Danh sách nhật ký học tập (studyLogs) không hợp lệ hoặc quá lớn.' };
        }
        var seenLogDates = {};
        for (var li = 0; li < rawObj.studyLogs.length; li++) {
          var lg = rawObj.studyLogs[li];
          if (!isPlainSafeObject(lg) || !onlyAllowedKeys(lg, {
            date: true, minutes: true, sessions: true, reviewedCards: true,
            firstAttemptRight: true, firstAttemptTotal: true, byPart: true
          })) {
            return { ok: false, error: 'Bản ghi studyLogs[' + li + '] không đúng cấu trúc.' };
          }
          if (!(typeof lg.date === 'string' && DATE_KEY_RE.test(lg.date)) || seenLogDates[lg.date]) {
            return { ok: false, error: 'Ngày trong studyLogs[' + li + '] không hợp lệ hoặc trùng lặp.' };
          }
          seenLogDates[lg.date] = true;
          if (!isFiniteNumInRange(lg.minutes, 0, 1440) ||
              !isIntInRange(lg.sessions, 0, 500) ||
              !isIntInRange(lg.reviewedCards, 0, 5000) ||
              !isIntInRange(lg.firstAttemptTotal, 0, 5000) ||
              !isIntInRange(lg.firstAttemptRight, 0, lg.firstAttemptTotal)) {
            return { ok: false, error: 'Số liệu thống kê trong studyLogs[' + li + '] không hợp lệ.' };
          }
          var cleanByPart = { mc: [0, 0], fill: [0, 0], build: [0, 0], trans: [0, 0], review: [0, 0] };
          if (lg.byPart !== undefined) {
            if (!isPlainSafeObject(lg.byPart) || !onlyAllowedKeys(lg.byPart, { mc: true, fill: true, build: true, trans: true, review: true })) {
              return { ok: false, error: 'byPart trong studyLogs[' + li + '] không hợp lệ.' };
            }
            for (var pi = 0; pi < VALID_PARTS.length; pi++) {
              var pk = VALID_PARTS[pi];
              if (lg.byPart[pk] !== undefined) {
                var pair = lg.byPart[pk];
                if (!Array.isArray(pair) || pair.length !== 2 || !isIntInRange(pair[1], 0, 5000) || !isIntInRange(pair[0], 0, pair[1])) {
                  return { ok: false, error: 'byPart.' + pk + ' trong studyLogs[' + li + '] không hợp lệ.' };
                }
                cleanByPart[pk] = [pair[0], pair[1]];
              }
            }
          }
          cleanStudyLogs.push({
            date: lg.date,
            minutes: Math.round(lg.minutes * 10) / 10,
            sessions: lg.sessions,
            reviewedCards: lg.reviewedCards,
            firstAttemptRight: lg.firstAttemptRight,
            firstAttemptTotal: lg.firstAttemptTotal,
            byPart: cleanByPart
          });
        }
      }

      // settings (accepts either array of { key, value, updatedAt? } or plain object)
      if (rawObj.settings !== undefined) {
        var seenSetKeys = {};
        if (Array.isArray(rawObj.settings)) {
          if (rawObj.settings.length > 50) {
            return { ok: false, error: 'Danh sách cài đặt (settings) quá lớn.' };
          }
          for (var sti = 0; sti < rawObj.settings.length; sti++) {
            var sr = rawObj.settings[sti];
            if (!isPlainSafeObject(sr) || !onlyAllowedKeys(sr, { key: true, value: true, updatedAt: true })) {
              return { ok: false, error: 'Bản ghi settings[' + sti + '] không đúng cấu trúc.' };
            }
            if (seenSetKeys[sr.key]) {
              return { ok: false, error: 'Trùng lặp khoá cài đặt settings[' + sti + '].' };
            }
            var checkS = validateSettingEntry(sr.key, sr.value);
            if (!checkS.ok) {
              return { ok: false, error: 'Giá trị cài đặt "' + sr.key + '" không hợp lệ.' };
            }
            if (sr.updatedAt !== undefined && !isValidIsoOrEmpty(sr.updatedAt)) {
              return { ok: false, error: 'updatedAt trong settings[' + sti + '] không hợp lệ.' };
            }
            seenSetKeys[sr.key] = true;
            cleanSettings.push({ key: sr.key, value: checkS.value, updatedAt: sr.updatedAt || new Date().toISOString() });
          }
        } else if (isPlainSafeObject(rawObj.settings)) {
          if (!onlyAllowedKeys(rawObj.settings, ALLOWED_SETTINGS_KEYS)) {
            return { ok: false, error: 'Đối tượng cài đặt (settings) chứa khoá lạ.' };
          }
          var skList = Object.keys(rawObj.settings);
          for (var ski = 0; ski < skList.length; ski++) {
            var skey = skList[ski];
            var checkSO = validateSettingEntry(skey, rawObj.settings[skey]);
            if (!checkSO.ok) {
              return { ok: false, error: 'Giá trị cài đặt "' + skey + '" không hợp lệ.' };
            }
            cleanSettings.push({ key: skey, value: checkSO.value, updatedAt: new Date().toISOString() });
          }
        } else {
          return { ok: false, error: 'Mục cài đặt (settings) không hợp lệ.' };
        }
      }

      // annotations
      if (rawObj.annotations !== undefined) {
        if (!Array.isArray(rawObj.annotations) || rawObj.annotations.length > 3000) {
          return { ok: false, error: 'Danh sách ghi chú/đánh dấu (annotations) không hợp lệ hoặc quá lớn.' };
        }
        var seenAnn = {};
        for (var ai = 0; ai < rawObj.annotations.length; ai++) {
          var an = rawObj.annotations[ai];
          if (!isPlainSafeObject(an) || !onlyAllowedKeys(an, {
            id: true, kind: true, refId: true, bookmarked: true, note: true, updatedAt: true
          })) {
            return { ok: false, error: 'Bản ghi annotations[' + ai + '] không đúng cấu trúc.' };
          }
          if (!isSafeString(an.id, 1, 100) || seenAnn[an.id]) {
            return { ok: false, error: 'Mã annotations[' + ai + '].id không hợp lệ hoặc trùng lặp.' };
          }
          seenAnn[an.id] = true;
          if (an.kind !== 'day' && an.kind !== 'vocab') {
            return { ok: false, error: 'Loại annotations[' + ai + '].kind phải là "day" hoặc "vocab".' };
          }
          if (!isSafeString(an.refId, 1, 80)) {
            return { ok: false, error: 'refId của annotations[' + ai + '] không hợp lệ.' };
          }
          if (typeof an.bookmarked !== 'boolean') {
            return { ok: false, error: 'bookmarked của annotations[' + ai + '] phải là boolean.' };
          }
          if (!isSafeMultilineString(an.note == null ? '' : an.note, 0, 2000)) {
            return { ok: false, error: 'Ghi chú tại annotations[' + ai + '] vượt quá giới hạn 2.000 ký tự hoặc chứa ký tự không hợp lệ.' };
          }
          if (!isValidIsoOrEmpty(an.updatedAt == null ? '' : an.updatedAt)) {
            return { ok: false, error: 'updatedAt tại annotations[' + ai + '] không hợp lệ.' };
          }
          cleanAnnotations.push({
            id: an.id,
            kind: an.kind,
            refId: an.refId,
            bookmarked: an.bookmarked,
            note: an.note || '',
            updatedAt: an.updatedAt || new Date().toISOString()
          });
        }
      }

      // customMedia (optional in v2 backups for backward compatibility)
      if (rawObj.customMedia !== undefined) {
        hasCustomMedia = true;
        var rawMediaList = null;
        if (Array.isArray(rawObj.customMedia)) {
          rawMediaList = rawObj.customMedia;
        } else if (isPlainSafeObject(rawObj.customMedia)) {
          rawMediaList = Object.keys(rawObj.customMedia).map(function (k) {
            var entry = rawObj.customMedia[k];
            if (isPlainSafeObject(entry) && entry.vid === undefined) {
              return Object.assign({ vid: k }, entry);
            }
            return entry;
          });
        } else {
          return { ok: false, error: 'Danh sách ảnh cá nhân (customMedia) không hợp lệ.' };
        }
        if (rawMediaList.length > 500) {
          return { ok: false, error: 'Danh sách ảnh cá nhân (customMedia) vượt quá giới hạn 500 mục.' };
        }
        var seenMediaVids = {};
        for (var cmi = 0; cmi < rawMediaList.length; cmi++) {
          var cm = rawMediaList[cmi];
          if (!isPlainSafeObject(cm) || !onlyAllowedKeys(cm, {
            vid: true, dataUrl: true, label: true, updatedAt: true
          })) {
            return { ok: false, error: 'Bản ghi customMedia[' + cmi + '] không đúng cấu trúc.' };
          }
          if (!isSafeString(cm.vid, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(cm.vid) || seenMediaVids[cm.vid]) {
            return { ok: false, error: 'Mã vid tại customMedia[' + cmi + '] không hợp lệ hoặc trùng lặp.' };
          }
          seenMediaVids[cm.vid] = true;
          if (typeof cm.dataUrl !== 'string' || !CUSTOM_IMAGE_DATA_URL_RE.test(cm.dataUrl) || utf8ByteLength(cm.dataUrl) > MAX_CUSTOM_IMAGE_BYTES) {
            return { ok: false, error: 'Dữ liệu ảnh dataUrl tại customMedia[' + cmi + '] không hợp lệ hoặc vượt quá 250KB.' };
          }
          var cmLabel = cm.label == null ? 'Ảnh cá nhân' : cm.label;
          if (!isSafeString(cmLabel, 0, 120)) {
            return { ok: false, error: 'Nhãn ảnh tại customMedia[' + cmi + '] không hợp lệ.' };
          }
          if (cm.updatedAt !== undefined && !isValidIsoOrEmpty(cm.updatedAt)) {
            return { ok: false, error: 'Thời gian updatedAt tại customMedia[' + cmi + '] không hợp lệ.' };
          }
          cleanCustomMedia.push({
            vid: cm.vid,
            dataUrl: cm.dataUrl,
            label: cmLabel.trim() || 'Ảnh cá nhân',
            updatedAt: cm.updatedAt || new Date().toISOString()
          });
        }
      }
    }

    var nowIso = new Date().toISOString();
    return {
      ok: true,
      schemaVersion: ver,
      hasCustomMedia: hasCustomMedia,
      appBuildId: ver === 2 ? (rawObj.appBuildId || '') : '',
      contentVersion: ver === 2 ? (rawObj.contentVersion || '4.0.0') : '3.0.0',
      data: {
        profile: {
          id: 'main',
          name: (p.name || '').trim(),
          theme: theme,
          streak: {
            count: p.streak.count,
            last: p.streak.last,
            freezes: freezes,
            lastFreezeMilestone: lastFreezeMilestone,
            lastFreezeUsedDate: lastFreezeUsedDate
          },
          lastDay: p.lastDay,
          syncUrl: syncCheck.url,
          skippedStages: cleanSkippedStages,
          migratedAt: nowIso,
          updatedAt: nowIso
        },
        dayScores: cleanScores,
        vocabSrs: cleanVocab,
        mistakes: cleanMistakes,
        drafts: cleanDrafts,
        studyLogs: cleanStudyLogs,
        settings: cleanSettings,
        annotations: cleanAnnotations,
        customMedia: cleanCustomMedia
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
        if (isForbiddenKey(key)) {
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
   * 6. Lightweight LocalStorage Helpers + Core Vocab Registry
   * ========================================================================== */
  var lsRef = null;
  var canReadLS = false;
  var canWriteLS = false;
  (function detectLocalStorage() {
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

  var coreVocabByWord = null; // word -> { vid, day, cefr, stage, en }
  var coreVocabByVid = null;  // vid -> { vid, day, cefr, stage, en }
  var coreVocabList = null;

  function registerCoreVocab(list) {
    if (!Array.isArray(list)) return;
    coreVocabByWord = {};
    coreVocabByVid = {};
    coreVocabList = [];
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (!v) continue;
      var w = vocabKey(v.en || v.word);
      if (!w) continue;
      var meta = {
        word: w,
        en: v.en || v.word,
        vid: v.vid || '',
        day: v.day || 1,
        cefr: VALID_CEFR.indexOf(v.cefr) !== -1 ? v.cefr : 'A1',
        stage: v.stage || stageForDay(v.day || 1)
      };
      if (!coreVocabByWord[w]) {
        coreVocabByWord[w] = meta;
        coreVocabList.push(meta);
      }
      if (meta.vid) coreVocabByVid[meta.vid] = meta;
    }
  }

  function ensureCoreVocabFromCurriculum() {
    if (coreVocabByWord) return;
    var cur = root && root.ENGLISH_CURRICULUM;
    var days = (cur && cur.days) || [];
    if (!days.length) return;
    var collected = [];
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      if (!d || d.isPractice || !Array.isArray(d.vocab)) continue;
      for (var j = 0; j < d.vocab.length; j++) {
        var v = d.vocab[j];
        if (v && v.en) {
          collected.push({
            vid: v.vid || '',
            en: v.en,
            day: d.day || 1,
            cefr: d.cefr || 'A1',
            stage: d.stage || stageForDay(d.day || 1)
          });
        }
      }
    }
    if (collected.length) registerCoreVocab(collected);
  }

  function stageForDay(day) {
    var d = parseInt(day, 10) || 1;
    for (var s = 1; s <= 6; s++) {
      if (d >= STAGE_RANGES[s][0] && d <= STAGE_RANGES[s][1]) return s;
    }
    return 1;
  }

  function getVocabMeta(word) {
    var k = vocabKey(word);
    ensureCoreVocabFromCurriculum();
    if (coreVocabByWord && coreVocabByWord[k]) {
      return coreVocabByWord[k];
    }
    return { word: k, vid: '', day: 1, cefr: 'A1', stage: 1 };
  }

  function isCoreVocabRecord(rec) {
    if (!rec || !rec.word) return false;
    if (rec.isCore === false) return false;
    ensureCoreVocabFromCurriculum();
    if (coreVocabByWord) {
      if (coreVocabByWord[rec.word]) return true;
      if (rec.vid && coreVocabByVid && coreVocabByVid[rec.vid]) return true;
      // Allow explicitly tagged core records (e.g. unit test synthetic words) when not conflicting with practice-day junk
      if (rec.isCore === true) return true;
      return false;
    }
    // Before vocab index loads: core vocab lives on odd days (1..179) unless explicitly tagged isCore: true
    return rec.isCore === true || (rec.day % 2 === 1);
  }

  function setBuildMeta(meta) {
    if (!meta || typeof meta !== 'object') return;
    if (typeof meta.appBuildId === 'string') buildMeta.appBuildId = meta.appBuildId;
    if (typeof meta.contentVersion === 'string' && meta.contentVersion) buildMeta.contentVersion = meta.contentVersion;
  }

  /* ==========================================================================
   * 7. State Mirror + Dexie v2 IndexedDB Engine (EnglishWorkbookDB)
   * ========================================================================== */
  function makeEmptyStudyLog(dateStr) {
    return {
      date: dateKey(dateStr),
      minutes: 0,
      sessions: 0,
      reviewedCards: 0,
      firstAttemptRight: 0,
      firstAttemptTotal: 0,
      byPart: { mc: [0, 0], fill: [0, 0], build: [0, 0], trans: [0, 0], review: [0, 0] }
    };
  }

  var state = {
    profile: {
      id: 'main',
      name: '',
      theme: 'light',
      streak: { count: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null },
      lastDay: 0,
      syncUrl: '',
      skippedStages: {},
      migratedAt: null,
      updatedAt: new Date().toISOString()
    },
    dayScores: {},   // day -> { day, score, total, pct, completed, updatedAt }
    vocabSrs: {},    // word -> { word, vid, day, cefr, mastered, box, dueDate, nextReviewAt, intervalDays, lapses, lowPriority, isCore, updatedAt }
    mistakes: {},    // id -> mistake record
    drafts: {},      // day -> draft record
    studyLogs: {},   // 'YYYY-MM-DD' -> studyLog record
    settings: Object.assign({}, DEFAULT_SETTINGS),
    annotations: {}, // id -> annotation record
    customMedia: {}, // vid -> { vid, dataUrl, label, updatedAt }
    storageMode: canWriteLS ? 'localStorage' : 'In-Memory'
  };

  var isReady = false;
  var writeLocked = false;
  var dbStatus = {
    status: 'initializing', // 'initializing' | 'ready' | 'versionchange' | 'blocked' | 'error' | 'fallback'
    writeLocked: false,
    message: ''
  };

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

  var statusListeners = [];
  function emitStatusChange(nextStatus) {
    dbStatus = Object.assign({}, dbStatus, nextStatus);
    writeLocked = !!dbStatus.writeLocked;
    for (var i = 0; i < statusListeners.length; i++) {
      try { statusListeners[i](Object.assign({}, dbStatus)); } catch (e) {}
    }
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
  function getStorageStatus() {
    return Object.assign({}, dbStatus, { storageMode: state.storageMode });
  }

  var channel = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('eng-workbook-db');
      channel.onmessage = function () {
        if (!writeLocked) reloadFromDexie();
      };
      if (typeof channel.unref === 'function') channel.unref();
    }
  } catch (e) { channel = null; }

  function broadcastUpdate() {
    if (channel && !writeLocked) {
      try { channel.postMessage({ at: Date.now() }); } catch (e) {}
    }
  }

  // Only mirror the 4 tiny instant-paint keys into localStorage (NEVER vocabSrs/mistakes/drafts/studyLogs/annotations!)
  function writeLightweightPaintKeys() {
    if (!lsRef || typeof lsRef.setItem !== 'function') return;
    lsSetStr(KEYS.theme, state.profile.theme || 'light');
    lsSetStr(KEYS.name, state.profile.name || '');
    lsSetStr(KEYS.lastDay, state.profile.lastDay ? String(state.profile.lastDay) : '');
    lsSetStr(KEYS.fontSize, state.settings.fontSize || 'md');
    if (!db && !writeLocked) {
      state.storageMode = canWriteLS ? 'In-Memory' : 'In-Memory';
    }
  }

  function applyDomFontSize(fs) {
    try {
      if (root && root.document && root.document.documentElement && typeof root.document.documentElement.setAttribute === 'function') {
        root.document.documentElement.setAttribute('data-font-size', fs);
      }
    } catch (e) {}
  }

  // Read lightweight paint keys + legacy v1 localStorage keys (for one-time migration only)
  function hydrateFromLocalStorage() {
    var rawName = lsGetStr(KEYS.name, '').replace(CONTROL_CHARS_RE, '').trim().slice(0, 120);
    var rawTheme = lsGetStr(KEYS.theme, '').replace(/"/g, '').trim();
    if (rawTheme !== 'dark' && rawTheme !== 'light') {
      rawTheme = (root && root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    var rawFontSize = lsGetStr(KEYS.fontSize, '').replace(/"/g, '').trim();
    if (rawFontSize === 'sm' || rawFontSize === 'md' || rawFontSize === 'lg') {
      state.settings.fontSize = rawFontSize;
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
        last: typeof rawStreak.last === 'string' && DATE_KEY_RE.test(rawStreak.last) ? rawStreak.last : null,
        freezes: Math.min(2, Math.max(0, parseInt(rawStreak.freezes, 10) || 0)),
        lastFreezeMilestone: Math.max(0, parseInt(rawStreak.lastFreezeMilestone, 10) || 0),
        lastFreezeUsedDate: typeof rawStreak.lastFreezeUsedDate === 'string' && DATE_KEY_RE.test(rawStreak.lastFreezeUsedDate) ? rawStreak.lastFreezeUsedDate : null
      },
      lastDay: rawLastDay,
      syncUrl: syncValidation.ok ? syncValidation.url : '',
      skippedStages: {},
      migratedAt: lsGetStr(KEYS.migrated, '') || null,
      updatedAt: new Date().toISOString()
    };

    // Only hydrate legacy tables if IDB v2 wasn't already established (one-time migration path)
    if (lsGetStr(KEYS.idbActive, '') === '1') return;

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
          day: dayNo, score: 1, total: 1, pct: 100, completed: true, updatedAt: new Date().toISOString()
        };
      }
    });

    var todayStr = dateKey();
    var spreadIdx = 0;
    state.vocabSrs = {};
    var savedSrs = lsGetJson(KEYS.vocabSrs, null);
    if (Array.isArray(savedSrs)) {
      savedSrs.forEach(function (v) {
        if (v && v.word) {
          var wk = vocabKey(v.word);
          var offset = v.mastered ? (1 + (spreadIdx++ % 14)) : 0;
          var due = v.dueDate || (v.mastered ? addLocalDays(todayStr, offset) : isoToLocalDateKey(v.nextReviewAt, todayStr));
          state.vocabSrs[wk] = Object.assign({
            vid: '', intervalDays: offset || 1, lapses: 0, lowPriority: false, isCore: true
          }, v, { word: wk, dueDate: due });
        }
      });
    }
    var masteredArr = lsGetJson(KEYS.mastered, []);
    if (Array.isArray(masteredArr)) {
      masteredArr.forEach(function (w) {
        var wk = vocabKey(w);
        if (!wk) return;
        if (!state.vocabSrs[wk]) {
          var meta = getVocabMeta(wk);
          var offset = 1 + (spreadIdx++ % 14);
          var due = addLocalDays(todayStr, offset);
          state.vocabSrs[wk] = {
            word: wk,
            vid: meta.vid || '',
            day: meta.day,
            cefr: meta.cefr,
            mastered: true,
            box: 3,
            dueDate: due,
            nextReviewAt: addDaysIso(offset, todayStr),
            intervalDays: offset,
            lapses: 0,
            lowPriority: false,
            isCore: true,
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
        if (m && m.id) {
          state.mistakes[m.id] = Object.assign({
            qid: /^q_/.test(m.id) ? m.id : '',
            dueDate: isoToLocalDateKey(m.nextReviewAt, todayStr),
            intervalDays: 1,
            lapses: 0
          }, m);
        }
      });
    }
  }

  var db = null;

  function openDexieInstance() {
    var DexieCtor = root && root.Dexie;
    if (!DexieCtor) return null;
    try {
      var inst = new DexieCtor('EnglishWorkbookDB');

      // Preserve schema v1 verbatim for seamless Dexie upgrades
      inst.version(1).stores({
        profile: 'id',
        dayScores: 'day, completed, updatedAt',
        vocabSrs: 'word, day, cefr, mastered, box, nextReviewAt, updatedAt',
        mistakes: 'id, day, cefr, part, resolved, nextReviewAt, updatedAt'
      });

      // Upgrade cleanly to v2 with 4 new tables + local-date SRS fields
      var v2 = inst.version(2).stores({
        profile: 'id',
        dayScores: 'day, completed, updatedAt',
        vocabSrs: 'word, vid, day, cefr, mastered, box, dueDate, nextReviewAt, intervalDays, lapses, updatedAt',
        mistakes: 'id, qid, day, cefr, part, resolved, box, dueDate, nextReviewAt, updatedAt',
        drafts: 'day, contentVersion, updatedAt',
        studyLogs: 'date',
        settings: 'key',
        annotations: 'id, kind, refId, bookmarked, updatedAt'
      });

      if (v2 && typeof v2.upgrade === 'function') {
        v2.upgrade(function (tx) {
          var todayStr = dateKey();
          var masteredSpreadIdx = 0;

          var pVocab = tx.table('vocabSrs').toCollection().modify(function (v) {
            if (!v) return;
            v.vid = v.vid || '';
            v.lapses = typeof v.lapses === 'number' ? v.lapses : 0;
            v.lowPriority = !!v.lowPriority;
            if (v.isCore === undefined) v.isCore = (v.day % 2 === 1);
            if (!v.dueDate) {
              if (v.mastered) {
                // Spread upgraded mastered cards evenly over next 1..14 local days to avoid review avalanche
                var offset = 1 + (masteredSpreadIdx % 14);
                masteredSpreadIdx++;
                v.dueDate = addLocalDays(todayStr, offset);
                v.intervalDays = offset;
                v.nextReviewAt = addDaysIso(offset, todayStr);
              } else {
                v.dueDate = isoToLocalDateKey(v.nextReviewAt, todayStr);
                v.intervalDays = Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (v.box || 1) - 1))] || 1);
              }
            } else if (typeof v.intervalDays !== 'number') {
              v.intervalDays = Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (v.box || 1) - 1))] || 1);
            }
          });

          var pMistakes = tx.table('mistakes').toCollection().modify(function (m) {
            if (!m) return;
            m.qid = m.qid || (/^q_/.test(m.id || '') ? m.id : '');
            m.box = typeof m.box === 'number' ? m.box : 1;
            m.lapses = typeof m.lapses === 'number' ? m.lapses : 0;
            if (!m.dueDate) {
              m.dueDate = m.resolved ? isoToLocalDateKey(m.nextReviewAt, todayStr) : todayStr;
            }
            if (typeof m.intervalDays !== 'number') {
              m.intervalDays = Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (m.box || 1) - 1))] || 1);
            }
          });

          var pProfile = tx.table('profile').toCollection().modify(function (prof) {
            if (!prof) return;
            if (!prof.streak || typeof prof.streak !== 'object') {
              prof.streak = { count: 0, last: null };
            }
            if (typeof prof.streak.freezes !== 'number') prof.streak.freezes = 0;
            if (typeof prof.streak.lastFreezeMilestone !== 'number') prof.streak.lastFreezeMilestone = 0;
            if (prof.streak.lastFreezeUsedDate === undefined) prof.streak.lastFreezeUsedDate = null;
            if (!prof.skippedStages || typeof prof.skippedStages !== 'object') prof.skippedStages = {};
          });

          return Promise.all([pVocab, pMistakes, pProfile]);
        });
      }

      // Upgrade cleanly to v3 adding customMedia store while preserving all v2 tables & indexes identically
      inst.version(3).stores({
        profile: 'id',
        dayScores: 'day, completed, updatedAt',
        vocabSrs: 'word, vid, day, cefr, mastered, box, dueDate, nextReviewAt, intervalDays, lapses, updatedAt',
        mistakes: 'id, qid, day, cefr, part, resolved, box, dueDate, nextReviewAt, updatedAt',
        drafts: 'day, contentVersion, updatedAt',
        studyLogs: 'date',
        settings: 'key',
        annotations: 'id, kind, refId, bookmarked, updatedAt',
        customMedia: 'vid'
      });

      // Multi-tab schema upgrade protection
      if (typeof inst.on === 'function') {
        inst.on('versionchange', function () {
          try { inst.close(); } catch (e) {}
          db = null;
          state.storageMode = 'Locked (Reload Required)';
          emitStatusChange({
            status: 'versionchange',
            writeLocked: true,
            message: 'Ứng dụng vừa được nâng cấp ở một tab khác. Hãy bấm tải lại trang để tiếp tục lưu tiến độ an toàn.'
          });
        });
        inst.on('blocked', function () {
          state.storageMode = 'Blocked (Close Old Tabs)';
          emitStatusChange({
            status: 'blocked',
            writeLocked: true,
            message: 'Cơ sở dữ liệu đang chờ tab cũ đóng lại để nâng cấp. Vui lòng đóng các tab cũ hoặc tải lại trang.'
          });
        });
      }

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

  function hydrateStateFromTables(prof, scoresArr, vocabArr, mistakesArr, draftsArr, logsArr, settingsArr, annotationsArr, customMediaArr) {
    var todayStr = dateKey();
    if (prof) {
      var sv = validateSyncUrl(prof.syncUrl || '');
      var rawStreak = (prof.streak && typeof prof.streak === 'object') ? prof.streak : {};
      state.profile = {
        id: 'main',
        name: String(prof.name || '').replace(CONTROL_CHARS_RE, '').slice(0, 120),
        theme: prof.theme === 'dark' ? 'dark' : 'light',
        streak: {
          count: Math.min(10000, Math.max(0, parseInt(rawStreak.count, 10) || 0)),
          last: (typeof rawStreak.last === 'string' && DATE_KEY_RE.test(rawStreak.last)) ? rawStreak.last : null,
          freezes: Math.min(2, Math.max(0, parseInt(rawStreak.freezes, 10) || 0)),
          lastFreezeMilestone: Math.max(0, parseInt(rawStreak.lastFreezeMilestone, 10) || 0),
          lastFreezeUsedDate: (typeof rawStreak.lastFreezeUsedDate === 'string' && DATE_KEY_RE.test(rawStreak.lastFreezeUsedDate)) ? rawStreak.lastFreezeUsedDate : null
        },
        lastDay: (prof.lastDay >= 1 && prof.lastDay <= TOTAL_DAYS_MAX) ? prof.lastDay : 0,
        syncUrl: sv.ok ? sv.url : '',
        skippedStages: (prof.skippedStages && typeof prof.skippedStages === 'object') ? Object.assign({}, prof.skippedStages) : {},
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
      if (v && v.word) {
        var wk = vocabKey(v.word);
        state.vocabSrs[wk] = Object.assign({
          vid: '',
          dueDate: isoToLocalDateKey(v.nextReviewAt, todayStr),
          intervalDays: Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (v.box || 1) - 1))] || 1),
          lapses: 0,
          lowPriority: false,
          isCore: (v.day % 2 === 1)
        }, v, { word: wk });
      }
    });

    state.mistakes = {};
    (mistakesArr || []).forEach(function (m) {
      if (m && m.id) {
        state.mistakes[m.id] = Object.assign({
          qid: /^q_/.test(m.id) ? m.id : '',
          box: 1,
          dueDate: m.resolved ? isoToLocalDateKey(m.nextReviewAt, todayStr) : todayStr,
          intervalDays: 1,
          lapses: 0
        }, m);
      }
    });

    if (draftsArr !== undefined) {
      state.drafts = {};
      (draftsArr || []).forEach(function (dr) {
        if (dr && dr.day >= 1 && dr.day <= TOTAL_DAYS_MAX) state.drafts[dr.day] = dr;
      });
    }

    if (logsArr !== undefined) {
      state.studyLogs = {};
      (logsArr || []).forEach(function (lg) {
        if (lg && typeof lg.date === 'string' && DATE_KEY_RE.test(lg.date)) {
          state.studyLogs[lg.date] = lg;
        }
      });
    }

    if (settingsArr !== undefined) {
      var mergedSettings = Object.assign({}, DEFAULT_SETTINGS);
      (settingsArr || []).forEach(function (row) {
        if (row && row.key) {
          var check = validateSettingEntry(row.key, row.value);
          if (check.ok) mergedSettings[row.key] = check.value;
        }
      });
      state.settings = mergedSettings;
      applyDomFontSize(state.settings.fontSize);
    }

    if (annotationsArr !== undefined) {
      state.annotations = {};
      (annotationsArr || []).forEach(function (an) {
        if (an && an.id) state.annotations[an.id] = an;
      });
    }

    if (customMediaArr !== undefined) {
      state.customMedia = {};
      (customMediaArr || []).forEach(function (cm) {
        if (cm && cm.vid && typeof cm.dataUrl === 'string' && CUSTOM_IMAGE_DATA_URL_RE.test(cm.dataUrl)) {
          state.customMedia[cm.vid] = {
            vid: cm.vid,
            dataUrl: cm.dataUrl,
            label: (typeof cm.label === 'string' && cm.label.trim()) ? cm.label.trim().slice(0, 120) : 'Ảnh cá nhân',
            updatedAt: cm.updatedAt || new Date().toISOString()
          };
        }
      });
    }
  }

  function readAllTablesFromInstance(inst) {
    return Promise.all([
      inst.profile.get('main'),
      inst.dayScores.toArray(),
      inst.vocabSrs.toArray(),
      inst.mistakes.toArray(),
      inst.drafts ? inst.drafts.toArray() : Promise.resolve([]),
      inst.studyLogs ? inst.studyLogs.toArray() : Promise.resolve([]),
      inst.settings ? inst.settings.toArray() : Promise.resolve([]),
      inst.annotations ? inst.annotations.toArray() : Promise.resolve([]),
      inst.customMedia ? inst.customMedia.toArray() : Promise.resolve([])
    ]);
  }

  function getAvailableTables(inst) {
    var list = [inst.profile, inst.dayScores, inst.vocabSrs, inst.mistakes];
    if (inst.drafts) list.push(inst.drafts);
    if (inst.studyLogs) list.push(inst.studyLogs);
    if (inst.settings) list.push(inst.settings);
    if (inst.annotations) list.push(inst.annotations);
    if (inst.customMedia) list.push(inst.customMedia);
    return list;
  }

  function runTx(inst, fn) {
    var tables = getAvailableTables(inst);
    var args = ['rw'].concat(tables).concat([fn]);
    return inst.transaction.apply(inst, args);
  }

  function cleanupLegacyLargeLsKeys() {
    lsRemove(KEYS.vocabSrs);
    lsRemove(KEYS.mistakes);
    lsRemove(KEYS.scores);
    lsRemove(KEYS.completed);
    lsRemove(KEYS.mastered);
  }

  function reloadFromDexie() {
    if (writeLocked) return Promise.resolve(state);
    if (!db) {
      // Preserve in-memory state when IndexedDB is unavailable (e.g. strict private browsing / Node tests)
      state.storageMode = 'In-Memory';
      notify();
      return Promise.resolve(state);
    }
    return readAllTablesFromInstance(db).then(function (res) {
      hydrateStateFromTables(res[0], res[1], res[2], res[3], res[4], res[5], res[6], res[7], res[8]);
      writeLightweightPaintKeys();
      notify();
      return state;
    }).catch(function () {
      return state;
    });
  }

  // Initial synchronous hydration for instant paint
  hydrateFromLocalStorage();

  function openAndHydrateDexie() {
    requestPersistentStorage();
    var hadIdbBefore = lsGetStr(KEYS.idbActive, '') === '1' || lsGetStr(KEYS.migrated, '') !== '';
    var inst = openDexieInstance();
    if (!inst) {
      isReady = true;
      state.storageMode = 'In-Memory';
      emitStatusChange({ status: 'fallback', writeLocked: false, message: '' });
      return Promise.resolve(state);
    }

    return inst.open()
      .then(function () {
        db = inst;
        state.storageMode = 'IndexedDB (Dexie v3)';
        return readAllTablesFromInstance(db);
      })
      .then(function (res) {
        var existingProfile = res[0];
        var existingScores = res[1] || [];
        var existingVocab = res[2] || [];
        var existingMistakes = res[3] || [];
        var existingDrafts = res[4] || [];
        var existingLogs = res[5] || [];
        var existingSettings = res[6] || [];
        var existingAnnotations = res[7] || [];
        var existingCustomMedia = res[8] || [];

        var hasIdbData = !!(existingProfile && existingProfile.migratedAt) ||
          existingScores.length > 0 || existingVocab.length > 0 || existingMistakes.length > 0 ||
          existingLogs.length > 0 || existingDrafts.length > 0 || existingAnnotations.length > 0 ||
          existingCustomMedia.length > 0;

        if (!hasIdbData || dirtyBeforeReady.replacedAll) {
          var nowIso = new Date().toISOString();
          state.profile.migratedAt = state.profile.migratedAt || nowIso;
          state.profile.updatedAt = nowIso;
          var scoreRows = Object.keys(state.dayScores).map(function (k) { return state.dayScores[k]; });
          var vocabRows = Object.keys(state.vocabSrs).map(function (k) { return state.vocabSrs[k]; });
          var mistakeRows = Object.keys(state.mistakes).map(function (k) { return state.mistakes[k]; });
          var draftRows = Object.keys(state.drafts).map(function (k) { return state.drafts[k]; });
          var logRows = Object.keys(state.studyLogs).map(function (k) { return state.studyLogs[k]; });
          var annRows = Object.keys(state.annotations).map(function (k) { return state.annotations[k]; });
          var customMediaRows = Object.keys(state.customMedia).map(function (k) { return state.customMedia[k]; });
          var setRows = Object.keys(state.settings).map(function (k) {
            return { key: k, value: state.settings[k], updatedAt: nowIso };
          });

          return runTx(db, function () {
            if (dirtyBeforeReady.replacedAll) {
              db.profile.clear();
              db.dayScores.clear();
              db.vocabSrs.clear();
              db.mistakes.clear();
              if (db.drafts) db.drafts.clear();
              if (db.studyLogs) db.studyLogs.clear();
              if (db.settings) db.settings.clear();
              if (db.annotations) db.annotations.clear();
              if (db.customMedia) db.customMedia.clear();
            }
            db.profile.put(state.profile);
            if (scoreRows.length) db.dayScores.bulkPut(scoreRows);
            if (vocabRows.length) db.vocabSrs.bulkPut(vocabRows);
            if (mistakeRows.length) db.mistakes.bulkPut(mistakeRows);
            if (db.drafts && draftRows.length) db.drafts.bulkPut(draftRows);
            if (db.studyLogs && logRows.length) db.studyLogs.bulkPut(logRows);
            if (db.settings && setRows.length) db.settings.bulkPut(setRows);
            if (db.annotations && annRows.length) db.annotations.bulkPut(annRows);
            if (db.customMedia && customMediaRows.length) db.customMedia.bulkPut(customMediaRows);
          }).then(function () {
            isReady = true;
            lsSetStr(KEYS.migrated, state.profile.migratedAt);
            lsSetStr(KEYS.idbActive, '1');
            cleanupLegacyLargeLsKeys();
            writeLightweightPaintKeys();
            emitStatusChange({ status: 'ready', writeLocked: false, message: '' });
            notify();
            return state;
          });
        }

        // Snapshot pre-ready synchronous mutations
        var preReadyProfile = Object.assign({}, state.profile, {
          streak: state.profile.streak ? Object.assign({}, state.profile.streak) : { count: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null }
        });
        var pFields = Object.keys(dirtyBeforeReady.profileFields);
        var dScoreKeys = Object.keys(dirtyBeforeReady.dayScores);
        var dVocabKeys = Object.keys(dirtyBeforeReady.vocabSrs);
        var dMistakeKeys = Object.keys(dirtyBeforeReady.mistakes);

        hydrateStateFromTables(
          existingProfile, existingScores, existingVocab, existingMistakes,
          existingDrafts, existingLogs, existingSettings, existingAnnotations, existingCustomMedia
        );

        // Overlay pre-ready mutations so early UI actions are preserved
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
        lsSetStr(KEYS.migrated, state.profile.migratedAt || new Date().toISOString());
        lsSetStr(KEYS.idbActive, '1');
        cleanupLegacyLargeLsKeys();
        writeLightweightPaintKeys();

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
          emitStatusChange({ status: 'ready', writeLocked: false, message: '' });
          notify();
          return state;
        });
      })
      .catch(function (err) {
        db = null;
        isReady = true;
        if (hadIdbBefore) {
          // NEVER silently fall back to localStorage when IDB already held user data!
          state.storageMode = 'IndexedDB Error (Locked)';
          emitStatusChange({
            status: 'error',
            writeLocked: true,
            code: 'open_failed',
            message: 'Không thể mở cơ sở dữ liệu IndexedDB (có thể trình duyệt đầy bộ nhớ hoặc bị khoá). Dữ liệu cũ vẫn an toàn — hãy bấm Thử lại hoặc Xuất sao lưu.',
            error: err ? String(err.message || err) : 'Unknown error'
          });
          notify();
          return state;
        }
        state.storageMode = 'In-Memory';
        emitStatusChange({ status: 'fallback', writeLocked: false, message: '' });
        return state;
      });
  }

  var readyPromise = openAndHydrateDexie();

  function retryOpen() {
    if (db && !writeLocked) return Promise.resolve(state);
    writeLocked = false;
    readyPromise = openAndHydrateDexie();
    return readyPromise;
  }

  function handleWriteError(err) {
    if (err && (err.name === 'QuotaExceededError' || err.name === 'DatabaseClosedError')) {
      emitStatusChange({
        status: 'error',
        writeLocked: err.name === 'DatabaseClosedError',
        code: err.name,
        message: err.name === 'QuotaExceededError'
          ? 'Bộ nhớ thiết bị đã đầy, không thể ghi thêm dữ liệu offline. Hãy giải phóng dung lượng và xuất file sao lưu.'
          : 'Kết nối cơ sở dữ liệu đã đóng. Vui lòng tải lại trang để tiếp tục lưu tiến độ.'
      });
    }
  }

  function persistProfile() {
    if (writeLocked) return false;
    state.profile.updatedAt = new Date().toISOString();
    writeLightweightPaintKeys();
    if (db) {
      db.profile.put(state.profile).catch(handleWriteError);
    }
    broadcastUpdate();
    notify();
    return true;
  }

  /* ==========================================================================
   * 8. Profile, Theme, Humane Streak + Freeze, Day Scores & Stage Skip
   * ========================================================================== */
  function getProfile() {
    var st = state.profile.streak || { count: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null };
    return {
      name: state.profile.name,
      theme: state.profile.theme,
      streak: {
        count: st.count || 0,
        last: st.last || null,
        freezes: st.freezes || 0,
        lastFreezeMilestone: st.lastFreezeMilestone || 0,
        lastFreezeUsedDate: st.lastFreezeUsedDate || null
      },
      lastDay: state.profile.lastDay,
      syncUrl: state.profile.syncUrl,
      skippedStages: getSkippedStages()
    };
  }

  function updateProfile(patch) {
    if (writeLocked) return { ok: false, locked: true, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' };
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
    if (writeLocked || (theme !== 'dark' && theme !== 'light')) return;
    state.profile.theme = theme;
    if (!isReady) dirtyBeforeReady.profileFields.theme = true;
    persistProfile();
  }

  function getLastDay() { return state.profile.lastDay || 0; }
  function setLastDay(day) {
    if (writeLocked) return;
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

  function getStreakInfo(todayStr) {
    var today = dateKey(todayStr);
    var s = state.profile.streak || { count: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null };
    var freezes = Math.min(2, Math.max(0, s.freezes || 0));
    if (!s.last) {
      return {
        count: s.count || 0,
        last: null,
        freezes: freezes,
        maxFreezes: 2,
        activeToday: false,
        protectedByFreeze: false,
        lastFreezeUsedDate: s.lastFreezeUsedDate || null,
        nextFreezeIn: 7 - ((s.count || 0) % 7)
      };
    }
    var gap = diffLocalDays(today, s.last);
    var effectiveCount = 0;
    var protectedByFreeze = false;
    if (gap <= 1) {
      effectiveCount = s.count || 0;
    } else if (gap === 2 && freezes >= 1) {
      effectiveCount = s.count || 0;
      protectedByFreeze = true;
    }
    return {
      count: effectiveCount,
      last: s.last,
      freezes: freezes,
      maxFreezes: 2,
      activeToday: gap === 0,
      protectedByFreeze: protectedByFreeze,
      lastFreezeUsedDate: s.lastFreezeUsedDate || null,
      nextFreezeIn: effectiveCount > 0 ? (7 - (effectiveCount % 7)) : 7
    };
  }

  function getStreak(todayStr) {
    return getStreakInfo(todayStr).count;
  }

  function bumpStreak(reason, todayStr) {
    if (writeLocked) return getStreak(todayStr);
    var s = state.profile.streak || { count: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null };
    var today = dateKey(todayStr);
    if (s.last === today) return s.count || 0;

    var freezes = Math.min(2, Math.max(0, s.freezes || 0));
    var milestone = Math.max(0, s.lastFreezeMilestone || 0);
    var lastFreezeUsedDate = s.lastFreezeUsedDate || null;
    var nextCount = 1;

    if (s.last) {
      var gap = diffLocalDays(today, s.last);
      if (gap === 1) {
        nextCount = Math.min(10000, (s.count || 0) + 1);
      } else if (gap === 2 && freezes >= 1) {
        // Missed exactly 1 day -> auto-consume 1 Streak Freeze shield!
        freezes -= 1;
        lastFreezeUsedDate = addLocalDays(s.last, 1);
        nextCount = Math.min(10000, (s.count || 0) + 1);
      } else {
        nextCount = 1;
        milestone = 0;
      }
    } else {
      nextCount = 1;
      milestone = 0;
    }

    // Earn 1 Streak Freeze (max 2 stored) every 7 consecutive streak days
    var currentMilestone = Math.floor(nextCount / 7);
    if (currentMilestone > milestone) {
      var earned = currentMilestone - milestone;
      freezes = Math.min(2, freezes + earned);
      milestone = currentMilestone;
    }

    state.profile.streak = {
      count: nextCount,
      last: today,
      freezes: freezes,
      lastFreezeMilestone: milestone,
      lastFreezeUsedDate: lastFreezeUsedDate
    };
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

  function recordDayScore(day, correct, total, passed, opts) {
    if (writeLocked) return null;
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

    if (db) {
      db.dayScores.put(rec).catch(handleWriteError);
    }

    // Humane streak: completing any daily session bumps streak (not just >= 70% exam score!)
    var todayOpt = opts && opts.today ? opts.today : undefined;
    bumpStreak(passed ? 'session_pass' : 'session', todayOpt);

    // Increment today's completed session count in studyLogs
    if (!(opts && opts.skipLog)) {
      var log = getOrCreateStudyLog(todayOpt);
      log.sessions = Math.min(500, (log.sessions || 0) + 1);
      persistStudyLog(log);
    }

    broadcastUpdate();
    notify();
    return rec;
  }

  function getSkippedStages() {
    var src = state.profile.skippedStages || {};
    var out = {};
    Object.keys(src).forEach(function (k) {
      if (src[k]) out[k] = Object.assign({}, src[k]);
    });
    return out;
  }

  function markStageSkipped(stageNo, score, total, vocabItems, opts) {
    if (writeLocked) return { ok: false, locked: true, error: dbStatus.message };
    var st = parseInt(stageNo, 10);
    if (!isIntInRange(st, 1, 6) || !(total >= 1)) {
      return { ok: false, skipped: false, error: 'Thông số vượt chặng không hợp lệ.' };
    }
    var safeScore = Math.max(0, Math.min(total, parseInt(score, 10) || 0));
    var pct = Math.round((safeScore / total) * 100);
    if (pct < 80 && !(opts && opts.force)) {
      return {
        ok: false,
        skipped: false,
        stage: st,
        score: safeScore,
        total: total,
        pct: pct,
        message: 'Cần đạt tối thiểu 80% để vượt Chặng ' + st + ' (bạn đạt ' + pct + '%).'
      };
    }

    var nowIso = new Date().toISOString();
    var todayStr = dateKey(opts && opts.today);
    if (!state.profile.skippedStages || typeof state.profile.skippedStages !== 'object') {
      state.profile.skippedStages = {};
    }
    state.profile.skippedStages[st] = {
      stage: st,
      score: safeScore,
      total: total,
      pct: pct,
      passed: pct >= 80,
      skippedAt: nowIso
    };
    if (!isReady) dirtyBeforeReady.profileFields.skippedStages = true;

    // Gather skipped stage's core vocab to seed at low priority (box 4, spread 14..45 days)
    var toSeed = [];
    if (Array.isArray(vocabItems) && vocabItems.length) {
      toSeed = vocabItems;
    } else {
      ensureCoreVocabFromCurriculum();
      if (coreVocabList && coreVocabList.length) {
        var range = STAGE_RANGES[st];
        for (var i = 0; i < coreVocabList.length; i++) {
          var cv = coreVocabList[i];
          if (cv.stage === st || (cv.day >= range[0] && cv.day <= range[1])) {
            toSeed.push(cv);
          }
        }
      }
    }

    var seededRows = [];
    for (var vi = 0; vi < toSeed.length; vi++) {
      var item = toSeed[vi];
      var wk = vocabKey(typeof item === 'string' ? item : (item && (item.en || item.word)));
      if (!wk || state.vocabSrs[wk]) continue; // Never overwrite actively studied cards
      var offset = 14 + (seededRows.length % 32); // Spread across 14..45 days
      var due = addLocalDays(todayStr, offset);
      var rec = {
        word: wk,
        vid: (item && item.vid) || '',
        day: (item && item.day) || STAGE_RANGES[st][0],
        cefr: (item && VALID_CEFR.indexOf(item.cefr) !== -1) ? item.cefr : VALID_CEFR[st - 1],
        mastered: true,
        box: 4,
        dueDate: due,
        nextReviewAt: addDaysIso(offset, todayStr),
        intervalDays: offset,
        lapses: 0,
        lowPriority: true,
        isCore: true,
        updatedAt: nowIso
      };
      state.vocabSrs[wk] = rec;
      if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
      seededRows.push(rec);
    }

    if (db && seededRows.length) {
      db.vocabSrs.bulkPut(seededRows).catch(handleWriteError);
    }
    persistProfile();
    return {
      ok: true,
      skipped: true,
      stage: st,
      score: safeScore,
      total: total,
      pct: pct,
      seededVocab: seededRows.length
    };
  }

  /* ==========================================================================
   * 9. Unified Anti-Avalanche SRS Engine (Vocab + Mistakes)
   * ========================================================================== */
  function countScheduledOnDate(targetDateStr) {
    var c = 0;
    Object.keys(state.vocabSrs).forEach(function (w) {
      var v = state.vocabSrs[w];
      if (v && v.dueDate === targetDateStr) c++;
    });
    Object.keys(state.mistakes).forEach(function (id) {
      var m = state.mistakes[id];
      if (m && m.dueDate === targetDateStr) c++;
    });
    return c;
  }

  // Compute ±10% fuzzed & load-balanced interval days
  function applyFuzzAndBalance(rawInterval, cardKey, todayStr, nextBox) {
    var base = Math.max(1, Math.round(rawInterval));
    if (base < 4) return base;
    var maxDelta = Math.max(1, Math.round(base * 0.1));
    var hash = simpleHash(cardKey + '|' + todayStr + '|' + nextBox);
    // Pick date within [base - maxDelta, base + maxDelta] that has the fewest scheduled cards (load balancing!)
    var bestInterval = base;
    var bestLoad = Infinity;
    var span = maxDelta * 2 + 1;
    var startOffset = hash % span; // Deterministic starting scan point so equal loads spread evenly!
    for (var step = 0; step < span; step++) {
      var delta = ((startOffset + step) % span) - maxDelta;
      var candidate = Math.max(1, base + delta);
      var targetDate = addLocalDays(todayStr, candidate);
      var load = countScheduledOnDate(targetDate);
      if (load < bestLoad) {
        bestLoad = load;
        bestInterval = candidate;
      }
    }
    return bestInterval;
  }

  function normalizeRating(rating) {
    if (typeof rating === 'string') {
      var r = rating.trim().toLowerCase();
      if (r === 'again' || r === '1') return 1;
      if (r === 'hard' || r === '2') return 2;
      if (r === 'good' || r === '3') return 3;
      if (r === 'easy' || r === '4') return 4;
    }
    var n = parseInt(rating, 10);
    if (n >= 1 && n <= 4) return n;
    return 3;
  }

  function computeNextSchedule(prevBox, prevInterval, prevLapses, rating, cardKey, todayStr) {
    var r = normalizeRating(rating);
    var pBox = Math.max(0, Math.min(5, parseInt(prevBox, 10) || 0));
    var pInt = Math.max(1, parseInt(prevInterval, 10) || 1);
    var lapses = Math.max(0, parseInt(prevLapses, 10) || 0);
    var nextBox;
    var rawInterval;
    var requeueInSession = false;

    if (r === 1) {
      // Again: reset to box 1, increment lapses, re-queue at end of current session
      nextBox = 1;
      lapses += 1;
      rawInterval = 1;
      requeueInSession = true;
    } else if (r === 2) {
      // Hard: keep box (min 1), interval = max(1, round(prev * 1.2))
      nextBox = Math.max(1, pBox);
      rawInterval = Math.max(1, Math.round(pInt * 1.2));
    } else if (r === 3) {
      // Good: box + 1, intervals [1, 3, 7, 14, 30] (mature box 5 grows smoothly up to 60d)
      if (pBox >= 5) {
        nextBox = 5;
        rawInterval = Math.min(60, Math.round(Math.max(30, pInt) * 1.4));
      } else {
        nextBox = Math.min(5, pBox + 1);
        rawInterval = SRS_GOOD_INTERVALS[nextBox - 1];
      }
    } else {
      // Easy: box + 2, intervals [3, 7, 14, 30, 60] (mature box 5 grows smoothly up to 90d)
      if (pBox >= 5) {
        nextBox = 5;
        rawInterval = Math.min(90, Math.round(Math.max(60, pInt) * 1.4));
      } else {
        nextBox = Math.min(5, pBox + 2);
        rawInterval = SRS_EASY_INTERVALS[nextBox - 1];
      }
    }

    var finalInterval = applyFuzzAndBalance(rawInterval, cardKey, todayStr, nextBox);
    var dueDate = addLocalDays(todayStr, finalInterval);
    return {
      rating: r,
      box: nextBox,
      intervalDays: finalInterval,
      lapses: lapses,
      dueDate: dueDate,
      nextReviewAt: addDaysIso(finalInterval, todayStr),
      requeueInSession: requeueInSession
    };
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

  function getVocabSrsRecord(word) {
    var wk = vocabKey(word);
    return (wk && state.vocabSrs[wk]) ? Object.assign({}, state.vocabSrs[wk]) : null;
  }

  function toggleVocabMastered(word, meta) {
    if (writeLocked) return false;
    var wk = vocabKey(word);
    if (!wk) return false;
    var prev = state.vocabSrs[wk];
    var info = meta && meta.day ? meta : getVocabMeta(wk);
    var nextMastered = !(prev && prev.mastered);
    var nextBox = nextMastered ? Math.min(5, Math.max(3, ((prev && prev.box) || 2) + 1)) : 1;
    var todayStr = dateKey();
    var interval = nextMastered ? applyFuzzAndBalance(SRS_GOOD_INTERVALS[nextBox - 1] || 7, wk, todayStr, nextBox) : 1;
    var dueDate = addLocalDays(todayStr, interval);
    var nowIso = new Date().toISOString();

    var rec = {
      word: wk,
      vid: (meta && meta.vid) || (prev && prev.vid) || info.vid || '',
      day: info.day || (prev && prev.day) || 1,
      cefr: VALID_CEFR.indexOf(info.cefr) !== -1 ? info.cefr : ((prev && prev.cefr) || 'A1'),
      mastered: nextMastered,
      box: nextBox,
      dueDate: dueDate,
      nextReviewAt: addDaysIso(interval, todayStr),
      intervalDays: interval,
      lapses: (prev && prev.lapses) || 0,
      lowPriority: false,
      isCore: (meta && meta.isCore !== undefined) ? !!meta.isCore : ((prev && prev.isCore !== undefined) ? !!prev.isCore : true),
      updatedAt: nowIso
    };
    state.vocabSrs[wk] = rec;
    if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
    if (db) {
      db.vocabSrs.put(rec).catch(handleWriteError);
    }
    broadcastUpdate();
    notify();
    return nextMastered;
  }

  function seedVocabForDay(vocabList, day, cefr, opts) {
    if (writeLocked || !Array.isArray(vocabList)) return 0;
    var todayStr = dateKey(opts && opts.today);
    var nowIso = new Date().toISOString();
    var lowPriority = !!(opts && opts.lowPriority);
    var added = [];

    for (var i = 0; i < vocabList.length; i++) {
      var v = vocabList[i];
      var wk = vocabKey(typeof v === 'string' ? v : (v && (v.en || v.word)));
      if (!wk || state.vocabSrs[wk]) continue;
      var offset = lowPriority ? (14 + (added.length % 32)) : 1;
      var dueDate = addLocalDays(todayStr, offset);
      var rec = {
        word: wk,
        vid: (v && v.vid) || '',
        day: (v && v.day) || parseInt(day, 10) || 1,
        cefr: (v && VALID_CEFR.indexOf(v.cefr) !== -1) ? v.cefr : (VALID_CEFR.indexOf(cefr) !== -1 ? cefr : 'A1'),
        mastered: lowPriority,
        box: lowPriority ? 4 : 1,
        dueDate: dueDate,
        nextReviewAt: addDaysIso(offset, todayStr),
        intervalDays: offset,
        lapses: 0,
        lowPriority: lowPriority,
        isCore: true,
        updatedAt: nowIso
      };
      state.vocabSrs[wk] = rec;
      if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
      added.push(rec);
    }

    if (added.length) {
      if (db) db.vocabSrs.bulkPut(added).catch(handleWriteError);
      broadcastUpdate();
      notify();
    }
    return added.length;
  }

  function reviewVocabCard(vocabMeta, rating, opts) {
    if (writeLocked) return { ok: false, locked: true };
    var isObj = vocabMeta && typeof vocabMeta === 'object';
    var rawWord = isObj ? (vocabMeta.en || vocabMeta.word) : vocabMeta;
    var wk = vocabKey(rawWord);
    if (!wk) return { ok: false, error: 'Từ vựng không hợp lệ.' };

    var todayStr = dateKey(opts && opts.today);
    var prev = state.vocabSrs[wk];
    var fallbackMeta = getVocabMeta(wk);
    var prevBox = prev ? prev.box : 0;
    var prevInterval = prev ? prev.intervalDays : 1;
    var prevLapses = prev ? prev.lapses : 0;

    var sched = computeNextSchedule(prevBox, prevInterval, prevLapses, rating, wk, todayStr);
    var nowIso = new Date().toISOString();

    var rec = {
      word: wk,
      vid: (isObj && vocabMeta.vid) || (prev && prev.vid) || fallbackMeta.vid || '',
      day: (isObj && vocabMeta.day) || (prev && prev.day) || fallbackMeta.day || 1,
      cefr: (isObj && VALID_CEFR.indexOf(vocabMeta.cefr) !== -1)
        ? vocabMeta.cefr
        : ((prev && prev.cefr) || fallbackMeta.cefr || 'A1'),
      mastered: sched.rating !== 1 && sched.box >= 3,
      box: sched.box,
      dueDate: sched.dueDate,
      nextReviewAt: sched.nextReviewAt,
      intervalDays: sched.intervalDays,
      lapses: sched.lapses,
      lowPriority: false,
      isCore: (isObj && vocabMeta.isCore !== undefined)
        ? !!vocabMeta.isCore
        : ((prev && prev.isCore !== undefined) ? !!prev.isCore : true),
      updatedAt: nowIso
    };

    state.vocabSrs[wk] = rec;
    if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
    if (db) db.vocabSrs.put(rec).catch(handleWriteError);

    if (!(opts && opts.skipLog)) {
      logReviewedCards(1, todayStr);
    }

    broadcastUpdate();
    notify();
    return {
      ok: true,
      card: rec,
      rating: sched.rating,
      requeueInSession: sched.requeueInSession,
      dueDate: sched.dueDate,
      intervalDays: sched.intervalDays
    };
  }

  /* ==========================================================================
   * 10. Mistake Bank, First-Attempt Practice Tracker & Unified Review Queue
   * ========================================================================== */
  function mistakeId(day, part, index) {
    return 'd' + day + '-' + part + '-' + index;
  }

  function recordMistake(entry, opts) {
    if (writeLocked || !entry || !entry.day || !entry.part) return null;
    var rawId = entry.qid || entry.id || mistakeId(entry.day, entry.part, entry.index || 0);
    var id = String(rawId).replace(/[^A-Za-z0-9:_-]/g, '-').slice(0, 80) || mistakeId(entry.day, entry.part, 0);
    var prev = state.mistakes[id];
    var todayStr = dateKey(opts && opts.today);
    var nowIso = new Date().toISOString();
    var cleanPrompt = String(entry.prompt || '').replace(CONTROL_CHARS_RE, '').slice(0, 1000).trim() || 'Question';
    var cleanAns = String(entry.answer || '').replace(CONTROL_CHARS_RE, '').slice(0, 500).trim() || '-';
    var rec = {
      id: id,
      qid: entry.qid ? String(entry.qid).slice(0, 80) : ((prev && prev.qid) || (/^q_/.test(id) ? id : '')),
      day: Math.max(1, Math.min(TOTAL_DAYS_MAX, parseInt(entry.day, 10) || 1)),
      cefr: VALID_CEFR.indexOf(entry.cefr) !== -1 ? entry.cefr : 'A1',
      part: VALID_PARTS.indexOf(entry.part) !== -1 ? entry.part : 'fill',
      prompt: cleanPrompt,
      userAnswer: String(entry.userAnswer == null ? '' : entry.userAnswer).replace(CONTROL_CHARS_RE, '').slice(0, 500),
      answer: cleanAns,
      hint: String(entry.hint == null ? '' : entry.hint).replace(CONTROL_CHARS_RE, '').slice(0, 500),
      wrongCount: Math.min(10000, ((prev && prev.wrongCount) || 0) + 1),
      box: 1,
      dueDate: todayStr,
      nextReviewAt: nowIso,
      intervalDays: 1,
      lapses: Math.min(10000, ((prev && prev.lapses) || 0) + (prev ? 1 : 0)),
      resolved: false,
      updatedAt: nowIso
    };
    if (prev && prev.legacyId) rec.legacyId = prev.legacyId;
    if (Array.isArray(entry.options) && entry.options.length <= 8) {
      rec.options = entry.options.map(function (o) { return String(o).replace(CONTROL_CHARS_RE, '').slice(0, 300); });
    } else if (prev && Array.isArray(prev.options)) {
      rec.options = prev.options;
    }
    state.mistakes[rec.id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[rec.id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
    broadcastUpdate();
    notify();
    return rec;
  }

  // Record practice attempt metrics & mistakes STRICTLY on first attempt, capping same-day same-part mistakes at 2
  function recordPracticeAttempt(day, part, qid, isFirstAttempt, ok, mistakePayload, opts) {
    if (writeLocked) return { recorded: false, locked: true };
    var dayNo = parseInt(day, 10);
    if (!isFirstAttempt) {
      return { recorded: false, reason: 'not_first_attempt' };
    }
    var todayStr = dateKey(opts && opts.today);
    var safePart = VALID_PARTS.indexOf(part) !== -1 ? part : 'fill';

    // 1. Update first-attempt accuracy metrics in studyLogs
    var log = getOrCreateStudyLog(todayStr);
    log.firstAttemptTotal = Math.min(5000, (log.firstAttemptTotal || 0) + 1);
    if (ok) log.firstAttemptRight = Math.min(log.firstAttemptTotal, (log.firstAttemptRight || 0) + 1);
    if (!log.byPart || typeof log.byPart !== 'object') {
      log.byPart = { mc: [0, 0], fill: [0, 0], build: [0, 0], trans: [0, 0], review: [0, 0] };
    }
    if (!Array.isArray(log.byPart[safePart])) log.byPart[safePart] = [0, 0];
    log.byPart[safePart][1] = Math.min(5000, log.byPart[safePart][1] + 1);
    if (ok) log.byPart[safePart][0] = Math.min(log.byPart[safePart][1], log.byPart[safePart][0] + 1);
    persistStudyLog(log);

    // 2. On correct first attempt: gently promote if previously in Mistake Bank
    var cleanId = qid ? String(qid).replace(/[^A-Za-z0-9:_-]/g, '-').slice(0, 80) : '';
    if (ok) {
      if (cleanId && state.mistakes[cleanId] && !state.mistakes[cleanId].resolved) {
        promoteMistakeFromLesson(cleanId, opts);
      }
      return { recorded: true, ok: true, mistakeRecorded: false };
    }

    // 3. On wrong first attempt: smartly cap same-day same-part unresolved mistakes at 2 representatives
    if (!mistakePayload) {
      return { recorded: true, ok: false, mistakeRecorded: false };
    }
    var maxPerDayPart = (opts && opts.maxPerDayPart) || 2;
    var alreadyTracked = !!(cleanId && state.mistakes[cleanId]);
    if (!alreadyTracked) {
      var sameGroupCount = 0;
      Object.keys(state.mistakes).forEach(function (k) {
        var m = state.mistakes[k];
        if (m && !m.resolved && m.day === dayNo && m.part === safePart) {
          sameGroupCount++;
        }
      });
      if (sameGroupCount >= maxPerDayPart) {
        return { recorded: true, ok: false, mistakeRecorded: false, cappedByGroup: true };
      }
    }

    var payload = Object.assign({}, mistakePayload, {
      id: cleanId || mistakePayload.id,
      qid: cleanId || mistakePayload.qid,
      day: dayNo,
      part: safePart
    });
    var saved = recordMistake(payload, opts);
    return { recorded: true, ok: false, mistakeRecorded: !!saved, mistake: saved };
  }

  function promoteMistakeFromLesson(id, opts) {
    if (writeLocked) return null;
    var prev = state.mistakes[id];
    if (!prev) return null;
    var todayStr = dateKey(opts && opts.today);
    var nextBox = Math.min(5, (prev.box || 1) + 1);
    var isResolved = nextBox >= 3 || !!prev.resolved;
    var rawInterval = SRS_GOOD_INTERVALS[nextBox - 1] || 1;
    var interval = applyFuzzAndBalance(rawInterval, id, todayStr, nextBox);
    var dueDate = addLocalDays(todayStr, interval);
    var nowIso = new Date().toISOString();
    var rec = Object.assign({}, prev, {
      box: nextBox,
      dueDate: dueDate,
      nextReviewAt: addDaysIso(interval, todayStr),
      intervalDays: interval,
      resolved: isResolved,
      updatedAt: nowIso
    });
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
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

  function submitMistakeReview(id, rawUserInput, opts) {
    if (writeLocked) return { ok: false, locked: true };
    var prev = state.mistakes[id];
    if (!prev) return { ok: false, notFound: true };
    var todayStr = dateKey(opts && opts.today);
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
    var sched;
    if (isCorrect) {
      sched = computeNextSchedule(Math.max(1, prev.box || 1), prev.intervalDays || 1, prev.lapses || 0, 3, id, todayStr);
      rec = Object.assign({}, prev, {
        box: sched.box,
        dueDate: sched.dueDate,
        nextReviewAt: sched.nextReviewAt,
        intervalDays: sched.intervalDays,
        resolved: true,
        updatedAt: nowIso
      });
      if (prev.part === 'mc' && expectedDisplay) rec.answer = expectedDisplay;
    } else {
      sched = computeNextSchedule(prev.box || 1, prev.intervalDays || 1, prev.lapses || 0, 1, id, todayStr);
      rec = Object.assign({}, prev, {
        userAnswer: given.slice(0, 500),
        wrongCount: Math.min(10000, (prev.wrongCount || 1) + 1),
        box: 1,
        dueDate: sched.dueDate,
        nextReviewAt: nowIso,
        intervalDays: 1,
        lapses: sched.lapses,
        resolved: false,
        updatedAt: nowIso
      });
    }
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
    if (!(opts && opts.skipLog)) {
      logReviewedCards(1, todayStr);
    }
    broadcastUpdate();
    notify();
    return {
      ok: isCorrect,
      mistake: rec,
      expected: expectedDisplay,
      given: given,
      requeueInSession: !isCorrect,
      dueDate: rec.dueDate,
      intervalDays: rec.intervalDays
    };
  }

  // Unified Mistake SRS review: accepts numeric rating (1..4) OR user answer string
  function reviewMistakeCard(id, ratingOrAnswer, opts) {
    if (writeLocked) return { ok: false, locked: true };
    var prev = state.mistakes[id];
    if (!prev) return { ok: false, notFound: true };

    var isRatingMode = (typeof ratingOrAnswer === 'number') ||
      (opts && opts.asRating) ||
      (typeof ratingOrAnswer === 'string' && /^(again|hard|good|easy)$/i.test(ratingOrAnswer.trim()) && prev.part !== 'fill' && prev.part !== 'mc');

    if (!isRatingMode) {
      return submitMistakeReview(id, ratingOrAnswer, opts);
    }

    var todayStr = dateKey(opts && opts.today);
    var sched = computeNextSchedule(prev.box || 1, prev.intervalDays || 1, prev.lapses || 0, ratingOrAnswer, id, todayStr);
    var nowIso = new Date().toISOString();
    var isResolved = sched.rating >= 3 ? true : (sched.rating === 2 ? !!prev.resolved : false);

    var rec = Object.assign({}, prev, {
      box: sched.box,
      dueDate: sched.dueDate,
      nextReviewAt: sched.nextReviewAt,
      intervalDays: sched.intervalDays,
      lapses: sched.lapses,
      wrongCount: sched.rating === 1 ? Math.min(10000, (prev.wrongCount || 1) + 1) : (prev.wrongCount || 1),
      resolved: isResolved,
      updatedAt: nowIso
    });
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
    if (!(opts && opts.skipLog)) {
      logReviewedCards(1, todayStr);
    }
    broadcastUpdate();
    notify();
    return {
      ok: sched.rating !== 1,
      rating: sched.rating,
      mistake: rec,
      requeueInSession: sched.requeueInSession,
      dueDate: sched.dueDate,
      intervalDays: sched.intervalDays
    };
  }

  function getUnifiedReviewQueue(opts) {
    opts = opts || {};
    var cap = typeof opts.cap === 'number' && opts.cap > 0 ? Math.floor(opts.cap) : 40;
    var catchUp = opts.catchUp !== false;
    var today = dateKey(opts.today);
    var includeVocab = opts.includeVocab !== false;
    var includeMistakes = opts.includeMistakes !== false;
    var maxMinutes = opts.maxMinutes !== undefined ? opts.maxMinutes : (cap <= 15 ? 5 : 10);
    var maxBudgetSec = (typeof maxMinutes === 'number' && maxMinutes > 0) ? maxMinutes * 60 : Infinity;

    var VOCAB_SEC = 10;   // ~10s per flashcard recall
    var MISTAKE_SEC = 25; // ~25s per exercise recall

    var dueVocab = [];
    var dueMistakes = [];

    if (includeVocab) {
      Object.keys(state.vocabSrs).forEach(function (w) {
        var v = state.vocabSrs[w];
        if (!v || !isCoreVocabRecord(v)) return;
        var due = v.dueDate || isoToLocalDateKey(v.nextReviewAt, today);
        if (due <= today) {
          var daysOverdue = Math.max(0, diffLocalDays(today, due));
          var interval = Math.max(1, v.intervalDays || 1);
          var overdueRatio = (daysOverdue + 1) / interval;
          var difficulty = 1 + (v.lapses || 0) * 0.4 + (6 - Math.max(1, Math.min(5, v.box || 1))) * 0.25;
          var ageDays = Math.max(1, diffLocalDays(today, isoToLocalDateKey(v.updatedAt, today)));
          var ageFactor = 1 + Math.log(1 + ageDays) * 0.25;
          var priority = overdueRatio * difficulty * ageFactor * (v.lowPriority ? 0.4 : 1);
          dueVocab.push({
            kind: 'vocab',
            key: v.word,
            id: v.vid || v.word,
            day: v.day,
            cefr: v.cefr,
            box: v.box || 1,
            dueDate: due,
            daysOverdue: daysOverdue,
            priority: Math.round(priority * 1000) / 1000,
            estimatedSec: VOCAB_SEC,
            record: Object.assign({}, v)
          });
        }
      });
    }

    if (includeMistakes) {
      Object.keys(state.mistakes).forEach(function (id) {
        var m = state.mistakes[id];
        if (!m) return;
        var due = m.dueDate || isoToLocalDateKey(m.nextReviewAt, today);
        if (!m.resolved || due <= today) {
          var daysOverdue = Math.max(0, diffLocalDays(today, due));
          var interval = Math.max(1, m.intervalDays || 1);
          var overdueRatio = (daysOverdue + 1) / interval;
          var difficulty = 1.2 + (m.lapses || 0) * 0.4 + Math.min(5, m.wrongCount || 1) * 0.3 + (6 - Math.max(1, Math.min(5, m.box || 1))) * 0.25;
          var ageDays = Math.max(1, diffLocalDays(today, isoToLocalDateKey(m.updatedAt, today)));
          var ageFactor = 1 + Math.log(1 + ageDays) * 0.25;
          var priority = overdueRatio * difficulty * ageFactor * (m.resolved ? 0.85 : 1.15);
          dueMistakes.push({
            kind: 'mistake',
            key: m.id,
            id: m.id,
            day: m.day,
            cefr: m.cefr,
            box: m.box || 1,
            dueDate: due,
            daysOverdue: daysOverdue,
            priority: Math.round(priority * 1000) / 1000,
            estimatedSec: MISTAKE_SEC,
            record: Object.assign({}, m)
          });
        }
      });
    }

    var totalDue = dueVocab.length + dueMistakes.length;
    var catchUpActive = !!(catchUp && totalDue > cap);

    function sortQueue(a, b) {
      if (catchUpActive) {
        // In catch-up mode after breaks, rescue recently-due cards (<= 3 days overdue) first!
        var aRecent = a.daysOverdue <= 3 ? 1 : 0;
        var bRecent = b.daysOverdue <= 3 ? 1 : 0;
        if (aRecent !== bRecent) return bRecent - aRecent;
      }
      if (b.priority !== a.priority) return b.priority - a.priority;
      if (a.day !== b.day) return a.day - b.day;
      return String(a.key).localeCompare(String(b.key));
    }

    dueVocab.sort(sortQueue);
    dueMistakes.sort(sortQueue);

    // Balance mistakes & vocab cleanly within hard cap AND time budget (<= 10 min for 40 cards, <= 5 min for 15 cards)
    var maxMistakeSlots = typeof opts.maxMistakes === 'number'
      ? Math.max(0, Math.floor(opts.maxMistakes))
      : Math.min(10, Math.max(4, Math.floor(cap * 0.25)));

    var pickedMistakes = [];
    var pickedVocab = [];
    var usedSec = 0;

    // 1. Pick top mistakes up to maxMistakeSlots (respecting time & count cap)
    var mi = 0;
    while (mi < dueMistakes.length && pickedMistakes.length < maxMistakeSlots && pickedMistakes.length < cap) {
      if (usedSec + MISTAKE_SEC > maxBudgetSec && pickedMistakes.length > 0) break;
      pickedMistakes.push(dueMistakes[mi++]);
      usedSec += MISTAKE_SEC;
    }

    // 2. Fill remaining slots with top due core vocab (respecting time & count cap)
    var vi = 0;
    while (vi < dueVocab.length && (pickedMistakes.length + pickedVocab.length) < cap) {
      if (usedSec + VOCAB_SEC > maxBudgetSec && (pickedMistakes.length + pickedVocab.length) > 0) break;
      pickedVocab.push(dueVocab[vi++]);
      usedSec += VOCAB_SEC;
    }

    // 3. If vocab did not exhaust budget and extra mistakes exist, allow a few more mistakes within maxBudgetSec
    while (mi < dueMistakes.length && (pickedMistakes.length + pickedVocab.length) < cap && (usedSec + MISTAKE_SEC <= maxBudgetSec)) {
      pickedMistakes.push(dueMistakes[mi++]);
      usedSec += MISTAKE_SEC;
    }

    // Merge selected items sorted by priority (interleaving mistakes & vocab naturally)
    var items = pickedVocab.concat(pickedMistakes);
    items.sort(sortQueue);

    return {
      items: items,
      totalDue: totalDue,
      vocabDue: dueVocab.length,
      mistakesDue: dueMistakes.length,
      selectedVocab: pickedVocab.length,
      selectedMistakes: pickedMistakes.length,
      deferred: Math.max(0, totalDue - items.length),
      catchUpActive: catchUpActive,
      estimatedMinutes: Math.round((usedSec / 60) * 10) / 10,
      cap: cap,
      today: today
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

  function getDueMistakeCount(todayStr) {
    var today = dateKey(todayStr);
    var n = 0;
    Object.keys(state.mistakes).forEach(function (k) {
      var m = state.mistakes[k];
      if (!m) return;
      var due = m.dueDate || isoToLocalDateKey(m.nextReviewAt, today);
      if (!m.resolved || due <= today) n++;
    });
    return n;
  }

  function getDueVocabCount(todayStr) {
    var today = dateKey(todayStr);
    var n = 0;
    Object.keys(state.vocabSrs).forEach(function (w) {
      var v = state.vocabSrs[w];
      if (!v || !isCoreVocabRecord(v)) return;
      var due = v.dueDate || isoToLocalDateKey(v.nextReviewAt, today);
      if (due <= today) n++;
    });
    return n;
  }

  function migrateLegacyMistakes(legacyIdMap) {
    if (writeLocked || !legacyIdMap || typeof legacyIdMap !== 'object') {
      return Promise.resolve({ migrated: 0, merged: 0, legacyKept: 0 });
    }
    var migrated = 0;
    var merged = 0;
    var legacyKept = 0;
    var toPut = [];
    var toDelete = [];
    var ids = Object.keys(state.mistakes);

    for (var i = 0; i < ids.length; i++) {
      var oldId = ids[i];
      var rec = state.mistakes[oldId];
      if (!rec) continue;
      if (!Object.prototype.hasOwnProperty.call(legacyIdMap, oldId)) {
        if (/^d\d+-(mc|fill|build|trans|review)-\d+$/.test(oldId)) legacyKept++;
        continue;
      }
      var newQid = legacyIdMap[oldId];
      if (typeof newQid !== 'string' || !/^[A-Za-z0-9:_-]{1,80}$/.test(newQid) || newQid === oldId) {
        legacyKept++;
        continue;
      }
      var existing = state.mistakes[newQid];
      if (existing) {
        var combined = Object.assign({}, existing, {
          wrongCount: Math.min(10000, Math.max(existing.wrongCount || 1, rec.wrongCount || 1)),
          lapses: Math.min(10000, Math.max(existing.lapses || 0, rec.lapses || 0)),
          resolved: !!(existing.resolved && rec.resolved),
          box: Math.min(existing.box || 1, rec.box || 1),
          legacyId: existing.legacyId || oldId,
          updatedAt: (existing.updatedAt > rec.updatedAt) ? existing.updatedAt : rec.updatedAt
        });
        state.mistakes[newQid] = combined;
        toPut.push(combined);
        merged++;
      } else {
        var moved = Object.assign({}, rec, {
          id: newQid,
          qid: newQid,
          legacyId: oldId
        });
        state.mistakes[newQid] = moved;
        toPut.push(moved);
        migrated++;
      }
      delete state.mistakes[oldId];
      toDelete.push(oldId);
    }

    var p = Promise.resolve();
    if (db && (toPut.length || toDelete.length)) {
      p = db.transaction('rw', db.mistakes, function () {
        if (toDelete.length && typeof db.mistakes.bulkDelete === 'function') {
          db.mistakes.bulkDelete(toDelete);
        } else if (toDelete.length && typeof db.mistakes.delete === 'function') {
          toDelete.forEach(function (id) { db.mistakes.delete(id); });
        }
        if (toPut.length) db.mistakes.bulkPut(toPut);
      }).catch(handleWriteError);
    }

    return p.then(function () {
      if (toPut.length || toDelete.length) {
        broadcastUpdate();
        notify();
      }
      return { migrated: migrated, merged: merged, legacyKept: legacyKept };
    });
  }

  /* ==========================================================================
   * 11. v2 Tables API: Drafts, Study Logs, Settings & Annotations
   * ========================================================================== */
  function getDraft(day, expectedContentVersion) {
    var d = parseInt(day, 10);
    if (!isIntInRange(d, 1, TOTAL_DAYS_MAX)) return null;
    var dr = state.drafts[d];
    if (!dr) return null;
    if (expectedContentVersion && dr.contentVersion && dr.contentVersion !== expectedContentVersion) {
      return null;
    }
    return {
      day: dr.day,
      contentVersion: dr.contentVersion,
      answers: Object.assign({}, dr.answers || {}),
      firstAttempt: Object.assign({}, dr.firstAttempt || {}),
      flags: Array.isArray(dr.flags) ? dr.flags.slice() : [],
      mode: dr.mode || 'guided',
      updatedAt: dr.updatedAt
    };
  }

  function saveDraft(day, draftData) {
    if (writeLocked) return Promise.resolve(null);
    var d = parseInt(day, 10);
    if (!isIntInRange(d, 1, TOTAL_DAYS_MAX) || !draftData || typeof draftData !== 'object') {
      return Promise.resolve(null);
    }
    var cleanAnswers = {};
    if (draftData.answers && typeof draftData.answers === 'object') {
      Object.keys(draftData.answers).slice(0, 200).forEach(function (k) {
        if (!isForbiddenKey(k) && k.length <= 80) {
          cleanAnswers[k] = String(draftData.answers[k] == null ? '' : draftData.answers[k]).replace(CONTROL_CHARS_RE, '').slice(0, 1000);
        }
      });
    }
    var cleanFirst = {};
    if (draftData.firstAttempt && typeof draftData.firstAttempt === 'object') {
      Object.keys(draftData.firstAttempt).slice(0, 200).forEach(function (k) {
        var fa = draftData.firstAttempt[k];
        if (!isForbiddenKey(k) && k.length <= 80 && fa && typeof fa === 'object') {
          cleanFirst[k] = {
            ok: !!fa.ok,
            given: String(fa.given == null ? '' : fa.given).replace(CONTROL_CHARS_RE, '').slice(0, 1000)
          };
        }
      });
    }
    var cleanFlags = [];
    if (Array.isArray(draftData.flags)) {
      draftData.flags.slice(0, 200).forEach(function (fl) {
        var s = String(fl || '').replace(CONTROL_CHARS_RE, '').slice(0, 80);
        if (s && cleanFlags.indexOf(s) === -1) cleanFlags.push(s);
      });
    }
    var rec = {
      day: d,
      contentVersion: String(draftData.contentVersion || buildMeta.contentVersion || '4.0.0').slice(0, 32),
      answers: cleanAnswers,
      firstAttempt: cleanFirst,
      flags: cleanFlags,
      mode: draftData.mode === 'exam' ? 'exam' : 'guided',
      updatedAt: new Date().toISOString()
    };
    state.drafts[d] = rec;

    // New v2 tables persist to IDB only after readyPromise resolves
    return readyPromise.then(function () {
      if (db && db.drafts && !writeLocked) {
        return db.drafts.put(rec).catch(handleWriteError).then(function () { return rec; });
      }
      return rec;
    });
  }

  function clearDraft(day) {
    if (writeLocked) return Promise.resolve(false);
    var d = parseInt(day, 10);
    if (!isIntInRange(d, 1, TOTAL_DAYS_MAX)) return Promise.resolve(false);
    delete state.drafts[d];
    return readyPromise.then(function () {
      if (db && db.drafts && !writeLocked) {
        return db.drafts.delete(d).catch(handleWriteError).then(function () { return true; });
      }
      return true;
    });
  }

  function getAllDrafts() {
    return Object.keys(state.drafts)
      .map(function (k) { return getDraft(parseInt(k, 10)); })
      .filter(Boolean)
      .sort(function (a, b) { return a.day - b.day; });
  }

  function getOrCreateStudyLog(dateStr) {
    var dk = dateKey(dateStr);
    if (!state.studyLogs[dk]) {
      state.studyLogs[dk] = makeEmptyStudyLog(dk);
    }
    return state.studyLogs[dk];
  }

  function persistStudyLog(log) {
    if (writeLocked || !log) return;
    readyPromise.then(function () {
      if (db && db.studyLogs && !writeLocked) {
        db.studyLogs.put(log).catch(handleWriteError);
      }
    });
  }

  function getStudyLog(dateStr) {
    var dk = dateKey(dateStr);
    var lg = state.studyLogs[dk];
    if (!lg) return null;
    return JSON.parse(JSON.stringify(lg));
  }

  function getTodayStudyLog(todayStr) {
    var dk = dateKey(todayStr);
    return state.studyLogs[dk] ? JSON.parse(JSON.stringify(state.studyLogs[dk])) : makeEmptyStudyLog(dk);
  }

  function getStudyLogs(daysBack) {
    var keys = Object.keys(state.studyLogs).sort();
    if (typeof daysBack === 'number' && daysBack > 0) {
      var cutoff = addLocalDays(dateKey(), -(daysBack - 1));
      keys = keys.filter(function (k) { return k >= cutoff; });
    }
    return keys.map(function (k) { return JSON.parse(JSON.stringify(state.studyLogs[k])); });
  }

  function logStudyMinutes(minutesDelta, opts) {
    if (writeLocked) return null;
    var delta = Number(minutesDelta);
    if (!Number.isFinite(delta) || delta <= 0) return null;
    delta = Math.min(180, delta);
    var todayStr = dateKey(opts && opts.today);
    var log = getOrCreateStudyLog(todayStr);
    log.minutes = Math.min(1440, Math.round(((log.minutes || 0) + delta) * 10) / 10);
    if (opts && opts.sessionComplete) {
      log.sessions = Math.min(500, (log.sessions || 0) + 1);
    }
    persistStudyLog(log);

    // Humane streak: logging >= 10 minutes OR completing a session counts for today's streak!
    if (log.minutes >= 10 || (opts && opts.sessionComplete)) {
      bumpStreak(opts && opts.sessionComplete ? 'session' : 'minutes', todayStr);
    }
    broadcastUpdate();
    notify();
    return JSON.parse(JSON.stringify(log));
  }

  function logReviewedCards(count, todayStr) {
    if (writeLocked) return null;
    var n = Math.max(0, parseInt(count, 10) || 0);
    if (!n) return null;
    var dk = dateKey(todayStr);
    var log = getOrCreateStudyLog(dk);
    log.reviewedCards = Math.min(5000, (log.reviewedCards || 0) + n);
    persistStudyLog(log);
    return log;
  }

  function getHeatmapData(weeks, todayStr) {
    var w = (typeof weeks === 'number' && weeks >= 1 && weeks <= 52) ? Math.floor(weeks) : 12;
    var totalDays = w * 7;
    var today = dateKey(todayStr);
    var out = [];
    for (var i = totalDays - 1; i >= 0; i--) {
      var dk = addLocalDays(today, -i);
      var lg = state.studyLogs[dk];
      var mins = (lg && lg.minutes) || 0;
      var cards = (lg && lg.reviewedCards) || 0;
      var sessions = (lg && lg.sessions) || 0;
      var activity = mins + Math.round(cards * 0.25) + sessions * 10;
      var level = activity <= 0 ? 0 : (activity < 10 ? 1 : (activity < 22 ? 2 : (activity < 35 ? 3 : 4)));
      out.push({
        date: dk,
        minutes: mins,
        sessions: sessions,
        reviewedCards: cards,
        level: level
      });
    }
    return out;
  }

  function getAccuracyByPart() {
    var totals = {
      mc: { right: 0, total: 0, pct: 0 },
      fill: { right: 0, total: 0, pct: 0 },
      build: { right: 0, total: 0, pct: 0 },
      trans: { right: 0, total: 0, pct: 0 },
      review: { right: 0, total: 0, pct: 0 },
      overall: { right: 0, total: 0, pct: 0 }
    };
    Object.keys(state.studyLogs).forEach(function (dk) {
      var lg = state.studyLogs[dk];
      if (!lg) return;
      totals.overall.right += lg.firstAttemptRight || 0;
      totals.overall.total += lg.firstAttemptTotal || 0;
      var bp = lg.byPart || {};
      VALID_PARTS.forEach(function (p) {
        if (Array.isArray(bp[p]) && bp[p].length === 2) {
          totals[p].right += bp[p][0] || 0;
          totals[p].total += bp[p][1] || 0;
        }
      });
    });
    VALID_PARTS.concat(['overall']).forEach(function (k) {
      totals[k].pct = totals[k].total > 0 ? Math.round((totals[k].right / totals[k].total) * 100) : 0;
    });
    return totals;
  }

  // Settings
  function getSettings() {
    return Object.assign({}, DEFAULT_SETTINGS, state.settings);
  }

  function getSetting(key) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_SETTINGS_KEYS, key)) return undefined;
    return state.settings[key] !== undefined ? state.settings[key] : DEFAULT_SETTINGS[key];
  }

  function setSetting(key, value) {
    if (writeLocked) return { ok: false, locked: true };
    var check = validateSettingEntry(key, value);
    if (!check.ok) return { ok: false, error: 'Giá trị cài đặt không hợp lệ.' };
    state.settings[key] = check.value;
    if (key === 'fontSize') {
      lsSetStr(KEYS.fontSize, check.value);
      applyDomFontSize(check.value);
    }
    var row = { key: key, value: check.value, updatedAt: new Date().toISOString() };
    readyPromise.then(function () {
      if (db && db.settings && !writeLocked) {
        db.settings.put(row).catch(handleWriteError);
      }
    });
    broadcastUpdate();
    notify();
    return { ok: true, key: key, value: check.value };
  }

  function updateSettings(patch) {
    if (writeLocked) return { ok: false, locked: true };
    if (!patch || typeof patch !== 'object') return { ok: true, settings: getSettings() };
    var keys = Object.keys(patch);
    var rows = [];
    var nowIso = new Date().toISOString();
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var check = validateSettingEntry(k, patch[k]);
      if (!check.ok) return { ok: false, error: 'Cài đặt "' + k + '" không hợp lệ.' };
      state.settings[k] = check.value;
      if (k === 'fontSize') {
        lsSetStr(KEYS.fontSize, check.value);
        applyDomFontSize(check.value);
      }
      rows.push({ key: k, value: check.value, updatedAt: nowIso });
    }
    if (rows.length) {
      readyPromise.then(function () {
        if (db && db.settings && !writeLocked) {
          db.settings.bulkPut(rows).catch(handleWriteError);
        }
      });
      broadcastUpdate();
      notify();
    }
    return { ok: true, settings: getSettings() };
  }

  function shouldPromptBackup(todayStr) {
    var hasProgress = getCompletedDays().length > 0 ||
      Object.keys(state.vocabSrs).length > 0 ||
      Object.keys(state.mistakes).length > 0 ||
      Object.keys(state.studyLogs).length > 0;
    if (!hasProgress) return false;
    var last = state.settings.lastBackupPromptDate || '';
    if (!last || !DATE_KEY_RE.test(last)) return true;
    return diffLocalDays(dateKey(todayStr), last) >= 7;
  }

  function markBackupPrompted(todayStr) {
    return setSetting('lastBackupPromptDate', dateKey(todayStr));
  }

  // Annotations (Bookmarks & Personal Notes <= 2,000 chars for days or vocab)
  function annotationId(kind, refId) {
    var k = kind === 'vocab' ? 'vocab' : 'day';
    return k + ':' + String(refId == null ? '' : refId).trim().slice(0, 80);
  }

  function getAnnotation(kind, refId) {
    var id = annotationId(kind, refId);
    var rec = state.annotations[id];
    return rec ? Object.assign({}, rec) : null;
  }

  function setAnnotation(kind, refId, patch) {
    if (writeLocked) return { ok: false, locked: true };
    if (kind !== 'day' && kind !== 'vocab') return { ok: false, error: 'Loại ghi chú phải là day hoặc vocab.' };
    var cleanRef = String(refId == null ? '' : refId).replace(CONTROL_CHARS_RE, '').trim().slice(0, 80);
    if (!cleanRef) return { ok: false, error: 'Thiếu mã đối tượng ghi chú.' };
    var id = annotationId(kind, cleanRef);
    var prev = state.annotations[id];
    var nextBookmarked = (patch && patch.bookmarked !== undefined) ? !!patch.bookmarked : !!(prev && prev.bookmarked);
    var rawNote = (patch && patch.note !== undefined) ? String(patch.note == null ? '' : patch.note) : ((prev && prev.note) || '');
    var cleanNote = rawNote.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').slice(0, 2000);

    if (!nextBookmarked && !cleanNote.trim()) {
      delete state.annotations[id];
      readyPromise.then(function () {
        if (db && db.annotations && !writeLocked) {
          db.annotations.delete(id).catch(handleWriteError);
        }
      });
      broadcastUpdate();
      notify();
      return { ok: true, deleted: true, annotation: null };
    }

    var rec = {
      id: id,
      kind: kind,
      refId: cleanRef,
      bookmarked: nextBookmarked,
      note: cleanNote,
      updatedAt: new Date().toISOString()
    };
    state.annotations[id] = rec;
    readyPromise.then(function () {
      if (db && db.annotations && !writeLocked) {
        db.annotations.put(rec).catch(handleWriteError);
      }
    });
    broadcastUpdate();
    notify();
    return { ok: true, annotation: Object.assign({}, rec) };
  }

  function toggleBookmark(kind, refId) {
    var prev = getAnnotation(kind, refId);
    var next = !(prev && prev.bookmarked);
    var res = setAnnotation(kind, refId, { bookmarked: next });
    return res.ok ? next : !!(prev && prev.bookmarked);
  }

  function isBookmarked(kind, refId) {
    var rec = getAnnotation(kind, refId);
    return !!(rec && rec.bookmarked);
  }

  function getAnnotations(filter) {
    filter = filter || {};
    var out = [];
    Object.keys(state.annotations).forEach(function (id) {
      var a = state.annotations[id];
      if (!a) return;
      if (filter.kind && a.kind !== filter.kind) return;
      if (filter.bookmarkedOnly && !a.bookmarked) return;
      if (filter.withNotesOnly && !String(a.note || '').trim()) return;
      out.push(Object.assign({}, a));
    });
    out.sort(function (a, b) {
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    return out;
  }

  // v3 Custom Vocab Media (Offline Memory Anchors, validated data:image/ <= 250KB)
  function validateCustomVocabImageInput(vid, dataUrl, label) {
    var cleanVid = String(vid == null ? '' : vid).trim();
    if (!isSafeString(cleanVid, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(cleanVid) || isForbiddenKey(cleanVid)) {
      return { ok: false, error: 'Mã từ vựng (vid) không hợp lệ.' };
    }
    if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/') !== 0) {
      return { ok: false, error: 'Ảnh phải có định dạng data:image/ hợp lệ.' };
    }
    if (!CUSTOM_IMAGE_DATA_URL_RE.test(dataUrl)) {
      return { ok: false, error: 'Chỉ hỗ trợ ảnh raster base64 (WebP, JPEG, PNG, GIF, AVIF).' };
    }
    if (utf8ByteLength(dataUrl) > MAX_CUSTOM_IMAGE_BYTES) {
      return { ok: false, error: 'Dung lượng ảnh vượt quá giới hạn tối đa 250KB.' };
    }
    var rawLabel = label === undefined || label === null ? 'Ảnh cá nhân' : String(label);
    var cleanLabel = rawLabel.replace(CONTROL_CHARS_RE, '').trim().slice(0, 120) || 'Ảnh cá nhân';
    return { ok: true, vid: cleanVid, dataUrl: dataUrl, label: cleanLabel };
  }

  function saveCustomVocabImage(vid, dataUrl, label) {
    var checked = validateCustomVocabImageInput(vid, dataUrl, label);
    if (!checked.ok) {
      return Promise.reject(new Error(checked.error));
    }
    return readyPromise.then(function () {
      if (writeLocked) {
        return Promise.reject(new Error(dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.'));
      }
      var rec = {
        vid: checked.vid,
        dataUrl: checked.dataUrl,
        label: checked.label,
        updatedAt: new Date().toISOString()
      };
      state.customMedia[checked.vid] = rec;
      var writeP = Promise.resolve();
      if (db && db.customMedia) {
        writeP = db.customMedia.put(rec).catch(function (err) {
          handleWriteError(err);
          throw err;
        });
      }
      return writeP.then(function () {
        broadcastUpdate();
        notify();
        return Object.assign({}, rec);
      });
    });
  }

  function getCustomVocabImage(vid) {
    var cleanVid = String(vid == null ? '' : vid).trim();
    if (!cleanVid || isForbiddenKey(cleanVid)) return Promise.resolve(null);
    return readyPromise.then(function () {
      var cached = state.customMedia[cleanVid];
      if (cached) return Object.assign({}, cached);
      if (db && db.customMedia && typeof db.customMedia.get === 'function') {
        return db.customMedia.get(cleanVid).then(function (row) {
          if (!row || typeof row.dataUrl !== 'string') return null;
          state.customMedia[cleanVid] = row;
          return Object.assign({}, row);
        }).catch(function () { return null; });
      }
      return null;
    });
  }

  function deleteCustomVocabImage(vid) {
    var cleanVid = String(vid == null ? '' : vid).trim();
    if (!cleanVid || isForbiddenKey(cleanVid)) return Promise.resolve(false);
    return readyPromise.then(function () {
      if (writeLocked) {
        return Promise.reject(new Error(dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.'));
      }
      delete state.customMedia[cleanVid];
      var delP = Promise.resolve();
      if (db && db.customMedia) {
        delP = db.customMedia.delete(cleanVid).catch(handleWriteError);
      }
      return delP.then(function () {
        broadcastUpdate();
        notify();
        return true;
      });
    });
  }

  function getAllCustomVocabImages() {
    return readyPromise.then(function () {
      var out = {};
      var keys = Object.keys(state.customMedia);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (!isForbiddenKey(k) && state.customMedia[k]) {
          out[k] = Object.assign({}, state.customMedia[k]);
        }
      }
      return out;
    });
  }

  function getCustomMediaRows() {
    return Object.keys(state.customMedia)
      .filter(function (k) { return !isForbiddenKey(k) && state.customMedia[k]; })
      .sort()
      .map(function (k) {
        var cm = state.customMedia[k];
        return {
          vid: cm.vid,
          dataUrl: cm.dataUrl,
          label: cm.label || 'Ảnh cá nhân',
          updatedAt: cm.updatedAt || new Date().toISOString()
        };
      });
  }

  function getStats() {
    var allMistakes = Object.keys(state.mistakes).length;
    var unresolved = getUnresolvedMistakeCount();
    var dueVocab = getDueVocabCount();
    var dueMistakes = getDueMistakeCount();
    return {
      completedDays: getCompletedDays().length,
      skippedStages: Object.keys(state.profile.skippedStages || {}).length,
      masteredVocab: getMasteredVocab().length,
      trackedVocab: Object.keys(state.vocabSrs).length,
      dueVocab: dueVocab,
      totalMistakes: allMistakes,
      unresolvedMistakes: unresolved,
      dueMistakes: dueMistakes,
      totalDueReviews: dueVocab + dueMistakes,
      bookmarks: getAnnotations({ bookmarkedOnly: true }).length,
      notes: getAnnotations({ withNotesOnly: true }).length,
      storageMode: state.storageMode,
      writeLocked: writeLocked
    };
  }

  /* ==========================================================================
   * 12. .json Backup v2 Export / Import (v1 & v2) / Clear All 8 Tables
   * ========================================================================== */
  function buildBackupObject(metaOpts) {
    var nowIso = new Date().toISOString();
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
          updatedAt: r.updatedAt || nowIso
        };
      });

    var vocabRows = Object.keys(state.vocabSrs)
      .map(function (k) { return state.vocabSrs[k]; })
      .sort(function (a, b) { return a.day - b.day || a.word.localeCompare(b.word); })
      .map(function (v) {
        return {
          word: v.word,
          vid: v.vid || '',
          day: v.day,
          cefr: v.cefr,
          mastered: !!v.mastered,
          box: v.box || 0,
          dueDate: v.dueDate || isoToLocalDateKey(v.nextReviewAt, dateKey()),
          nextReviewAt: v.nextReviewAt || nowIso,
          intervalDays: v.intervalDays || 1,
          lapses: v.lapses || 0,
          lowPriority: !!v.lowPriority,
          isCore: v.isCore !== false,
          updatedAt: v.updatedAt || nowIso
        };
      });

    var mistakeRows = getMistakes().map(function (m) {
      var out = {
        id: m.id,
        qid: m.qid || '',
        day: m.day,
        cefr: m.cefr,
        part: m.part,
        prompt: m.prompt,
        userAnswer: m.userAnswer || '',
        answer: m.answer,
        hint: m.hint || '',
        wrongCount: m.wrongCount || 1,
        box: m.box || 1,
        dueDate: m.dueDate || isoToLocalDateKey(m.nextReviewAt, dateKey()),
        nextReviewAt: m.nextReviewAt || nowIso,
        intervalDays: m.intervalDays || 1,
        lapses: m.lapses || 0,
        resolved: !!m.resolved,
        updatedAt: m.updatedAt || nowIso
      };
      if (m.legacyId) out.legacyId = m.legacyId;
      if (Array.isArray(m.options)) out.options = m.options.slice();
      return out;
    });

    var draftRows = getAllDrafts();
    var studyLogRows = getStudyLogs();
    var settingRows = Object.keys(ALLOWED_SETTINGS_KEYS).map(function (k) {
      return {
        key: k,
        value: state.settings[k] !== undefined ? state.settings[k] : DEFAULT_SETTINGS[k],
        updatedAt: nowIso
      };
    });
    var annotationRows = getAnnotations();
    var customMediaRows = getCustomMediaRows();
    var st = state.profile.streak || {};

    return {
      app: 'english-learning-app',
      schemaVersion: 2,
      appBuildId: (metaOpts && metaOpts.appBuildId) || buildMeta.appBuildId || '',
      contentVersion: (metaOpts && metaOpts.contentVersion) || buildMeta.contentVersion || '4.0.0',
      exportedAt: nowIso,
      profile: {
        name: state.profile.name || '',
        theme: state.profile.theme === 'dark' ? 'dark' : 'light',
        streak: {
          count: st.count || 0,
          last: st.last || null,
          freezes: st.freezes || 0,
          lastFreezeMilestone: st.lastFreezeMilestone || 0,
          lastFreezeUsedDate: st.lastFreezeUsedDate || null
        },
        lastDay: state.profile.lastDay || 0,
        syncUrl: getSyncUrl(),
        skippedStages: getSkippedStages()
      },
      dayScores: scoreRows,
      vocabSrs: vocabRows,
      mistakes: mistakeRows,
      drafts: draftRows,
      studyLogs: studyLogRows,
      settings: settingRows,
      annotations: annotationRows,
      customMedia: customMediaRows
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
    if (!writeLocked) {
      markBackupPrompted();
    }
    return true;
  }

  function applyValidatedBackup(checked, opts) {
    if (writeLocked) {
      return Promise.resolve({ ok: false, locked: true, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' });
    }
    var clean = checked.data;
    var isV1 = checked.schemaVersion === 1;
    var keepExtended = isV1 && (!opts || opts.keepExtendedOnV1Import !== false);

    if (!isReady) {
      dirtyBeforeReady = { replacedAll: true, profileFields: {}, dayScores: {}, vocabSrs: {}, mistakes: {} };
    }

    var nextDrafts = keepExtended ? getAllDrafts() : clean.drafts;
    var nextLogs = keepExtended ? getStudyLogs() : clean.studyLogs;
    var nextSettings = keepExtended
      ? Object.keys(ALLOWED_SETTINGS_KEYS).map(function (k) { return { key: k, value: state.settings[k], updatedAt: new Date().toISOString() }; })
      : clean.settings;
    var nextAnnotations = keepExtended ? getAnnotations() : clean.annotations;
    var preserveCustomMedia = keepExtended || (!isV1 && !checked.hasCustomMedia);
    var nextCustomMedia = preserveCustomMedia ? getCustomMediaRows() : (clean.customMedia || []);

    hydrateStateFromTables(
      clean.profile, clean.dayScores, clean.vocabSrs, clean.mistakes,
      nextDrafts, nextLogs, nextSettings, nextAnnotations, nextCustomMedia
    );
    writeLightweightPaintKeys();
    lsSetStr(KEYS.migrated, clean.profile.migratedAt);

    var persistPromise = Promise.resolve();
    if (db) {
      persistPromise = runTx(db, function () {
        db.profile.clear();
        db.dayScores.clear();
        db.vocabSrs.clear();
        db.mistakes.clear();
        db.profile.put(clean.profile);
        if (clean.dayScores.length) db.dayScores.bulkPut(clean.dayScores);
        if (clean.vocabSrs.length) db.vocabSrs.bulkPut(clean.vocabSrs);
        if (clean.mistakes.length) db.mistakes.bulkPut(clean.mistakes);
        if (!keepExtended) {
          if (db.drafts) {
            db.drafts.clear();
            if (clean.drafts.length) db.drafts.bulkPut(clean.drafts);
          }
          if (db.studyLogs) {
            db.studyLogs.clear();
            if (clean.studyLogs.length) db.studyLogs.bulkPut(clean.studyLogs);
          }
          if (db.settings) {
            db.settings.clear();
            if (clean.settings.length) db.settings.bulkPut(clean.settings);
          }
          if (db.annotations) {
            db.annotations.clear();
            if (clean.annotations.length) db.annotations.bulkPut(clean.annotations);
          }
          if (db.customMedia && !preserveCustomMedia) {
            db.customMedia.clear();
            if (nextCustomMedia.length) db.customMedia.bulkPut(nextCustomMedia);
          }
        }
      });
    }
    return persistPromise.then(function () {
      broadcastUpdate();
      notify();
      return { ok: true, schemaVersion: checked.schemaVersion, stats: getStats() };
    }).catch(function (err) {
      handleWriteError(err);
      broadcastUpdate();
      notify();
      return { ok: true, schemaVersion: checked.schemaVersion, stats: getStats() };
    });
  }

  function importBackupObject(rawObj, opts) {
    var checked = validateBackupObject(rawObj);
    if (!checked.ok) return Promise.resolve(checked);
    return applyValidatedBackup(checked, opts);
  }

  function importBackupFromText(rawText, opts) {
    var checked = validateBackupJson(rawText);
    if (!checked.ok) return Promise.resolve(checked);
    return applyValidatedBackup(checked, opts);
  }

  function clearAllData() {
    if (writeLocked) return Promise.resolve(false);
    var keepTheme = state.profile.theme === 'dark' ? 'dark' : 'light';
    var nowIso = new Date().toISOString();
    if (!isReady) {
      dirtyBeforeReady = { replacedAll: true, profileFields: {}, dayScores: {}, vocabSrs: {}, mistakes: {} };
    }
    state.profile = {
      id: 'main',
      name: '',
      theme: keepTheme,
      streak: { count: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null },
      lastDay: 0,
      syncUrl: '',
      skippedStages: {},
      migratedAt: nowIso,
      updatedAt: nowIso
    };
    state.dayScores = {};
    state.vocabSrs = {};
    state.mistakes = {};
    state.drafts = {};
    state.studyLogs = {};
    state.settings = Object.assign({}, DEFAULT_SETTINGS);
    state.annotations = {};
    state.customMedia = {};
    applyDomFontSize(DEFAULT_SETTINGS.fontSize);

    Object.keys(KEYS).forEach(function (k) { lsRemove(KEYS[k]); });
    lsSetStr(KEYS.theme, keepTheme);
    lsSetStr(KEYS.fontSize, DEFAULT_SETTINGS.fontSize);
    lsSetStr(KEYS.migrated, nowIso);
    if (db) lsSetStr(KEYS.idbActive, '1');

    var p = Promise.resolve();
    if (db) {
      p = runTx(db, function () {
        db.profile.clear();
        db.dayScores.clear();
        db.vocabSrs.clear();
        db.mistakes.clear();
        if (db.drafts) db.drafts.clear();
        if (db.studyLogs) db.studyLogs.clear();
        if (db.settings) db.settings.clear();
        if (db.annotations) db.annotations.clear();
        if (db.customMedia) db.customMedia.clear();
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
   * 13. Optional Google Sheets Sync (Hardened URL + sendBeacon on hidden)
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
    MAX_CUSTOM_IMAGE_BYTES: MAX_CUSTOM_IMAGE_BYTES,
    SYNC_URL_REGEX: SYNC_URL_REGEX,
    SRS_RATINGS: SRS_RATINGS,
    STAGE_RANGES: STAGE_RANGES,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,

    ready: readyPromise,
    subscribe: subscribe,
    reload: reloadFromDexie,
    onStatusChange: onStatusChange,
    getStorageStatus: getStorageStatus,
    retryOpen: retryOpen,
    setBuildMeta: setBuildMeta,
    registerCoreVocab: registerCoreVocab,

    // Calendar helpers
    dateKey: dateKey,
    addLocalDays: addLocalDays,
    diffLocalDays: diffLocalDays,

    // Sanitizer & validators
    sanitizeCurriculumHtml: sanitizeCurriculumHtml,
    validateSyncUrl: validateSyncUrl,
    validateBackupObject: validateBackupObject,
    validateBackupJson: validateBackupJson,

    // Answer grading & diff helpers
    normalizeAnswer: normalizeAnswer,
    normalizeVariants: normalizeVariants,
    splitAlternatives: splitAlternatives,
    acceptedAnswers: acceptedAnswers,
    textMatches: textMatches,
    displayAnswer: displayAnswer,
    levenshtein: levenshtein,
    vocabMatches: vocabMatches,
    wordDiff: wordDiff,

    // Profile, theme, streak, freeze, scores, stage skip
    getProfile: getProfile,
    updateProfile: updateProfile,
    getTheme: getTheme,
    setTheme: setTheme,
    getLastDay: getLastDay,
    setLastDay: setLastDay,
    getSyncUrl: getSyncUrl,
    getStreak: getStreak,
    getStreakInfo: getStreakInfo,
    bumpStreak: bumpStreak,
    getCompletedDays: getCompletedDays,
    getDayScoresMap: getDayScoresMap,
    recordDayScore: recordDayScore,
    markStageSkipped: markStageSkipped,
    getSkippedStages: getSkippedStages,

    // Vocabulary SRS & Unified Review Queue
    getMasteredVocab: getMasteredVocab,
    isVocabMastered: isVocabMastered,
    getVocabSrsRecord: getVocabSrsRecord,
    toggleVocabMastered: toggleVocabMastered,
    seedVocabForDay: seedVocabForDay,
    reviewVocabCard: reviewVocabCard,
    getUnifiedReviewQueue: getUnifiedReviewQueue,
    getDueVocabCount: getDueVocabCount,

    // Mistake Bank SRS & First-Attempt Practice Tracker
    mistakeId: mistakeId,
    recordMistake: recordMistake,
    recordPracticeAttempt: recordPracticeAttempt,
    promoteMistakeFromLesson: promoteMistakeFromLesson,
    submitMistakeReview: submitMistakeReview,
    reviewMistakeCard: reviewMistakeCard,
    getMistakes: getMistakes,
    getUnresolvedMistakeCount: getUnresolvedMistakeCount,
    getDueMistakeCount: getDueMistakeCount,
    migrateLegacyMistakes: migrateLegacyMistakes,

    // v2 Tables: Drafts, Study Logs, Settings, Annotations
    getDraft: getDraft,
    saveDraft: saveDraft,
    clearDraft: clearDraft,
    getAllDrafts: getAllDrafts,
    getStudyLog: getStudyLog,
    getTodayStudyLog: getTodayStudyLog,
    getStudyLogs: getStudyLogs,
    logStudyMinutes: logStudyMinutes,
    logReviewedCards: logReviewedCards,
    getHeatmapData: getHeatmapData,
    getAccuracyByPart: getAccuracyByPart,
    getSettings: getSettings,
    getSetting: getSetting,
    setSetting: setSetting,
    updateSettings: updateSettings,
    shouldPromptBackup: shouldPromptBackup,
    markBackupPrompted: markBackupPrompted,
    annotationId: annotationId,
    getAnnotation: getAnnotation,
    setAnnotation: setAnnotation,
    toggleBookmark: toggleBookmark,
    isBookmarked: isBookmarked,
    getAnnotations: getAnnotations,

    // v3 Table: Custom Vocab Media (Offline Learner Memory Anchors)
    saveCustomVocabImage: saveCustomVocabImage,
    getCustomVocabImage: getCustomVocabImage,
    deleteCustomVocabImage: deleteCustomVocabImage,
    getAllCustomVocabImages: getAllCustomVocabImages,

    getStats: getStats,

    // Backup & Sync
    buildBackupObject: buildBackupObject,
    exportBackup: buildBackupObject,
    exportBackupToFile: exportBackupToFile,
    importBackup: importBackupObject,
    importBackupObject: importBackupObject,
    importBackupFromText: importBackupFromText,
    clearAllData: clearAllData,
    buildSyncPayload: buildSyncPayload,
    syncNow: syncNow,
    syncOnHidden: syncOnHidden
  };
});
