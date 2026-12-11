/* English Learning App — Local IndexedDB Layer (Dexie.js v4 -> Schema v4),
 * Unified Anti-Avalanche SRS Engine (Vocab + Mistakes), Draft Autosave, Study Logs G-Counter,
 * Pure Streak Engine, Settings, Annotations + Tombstones, Custom Vocab Media,
 * Word-Level Contraction-Aware Diff, .json Backup v1/v2 Validator & HLC Compact v3 Sync Engine.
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

  var MAX_BACKUP_BYTES = 15 * 1024 * 1024; // 15 MB limit for local .json import with media
  var MAX_CUSTOM_MEDIA_BYTES = 80 * 1024; // 80 KB unified limit per custom vocab image
  var MAX_CUSTOM_IMAGE_BYTES = MAX_CUSTOM_MEDIA_BYTES;
  var CUSTOM_IMAGE_DATA_URL_RE = /^data:image\/(webp|jpe?g|png|gif|avif);base64,[A-Za-z0-9+/=]+$/i;
  var TOMBSTONE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90-day tombstone GC window
  var TOTAL_DAYS_MAX = 180;
  var VALID_CEFR = ['A1', 'A2', 'A2+', 'B1', 'B1+', 'B2'];
  var VALID_PARTS = ['mc', 'fill', 'build', 'trans', 'review'];
  var VALID_LESSON_STEPS = ['vocab', 'grammar', 'dialogue', 'practice'];
  var VALID_MEDIA_PREFS = { photo: true, diagram: true, custom: true, concept: true };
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
    syncUrl: 'eng:sync-url',
    legacyMediaPrefs: 'ela_media_prefs'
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
  var WARMUP_CAP = 6;
  var WARMUP_MIN_DUE = 3;

  var DEFAULT_SETTINGS = {
    fontSize: 'md',
    dailyGoalMinutes: 20,
    ttsRate: 1.0,
    ttsAccent: 'en-US',
    showVocabImages: true,
    flashcardVisualClue: true,
    lastBackupPromptDate: '',
    warmupDoneDate: '',
    mediaPrefs: {}
  };
  var ALLOWED_SETTINGS_KEYS = {
    fontSize: true,
    dailyGoalMinutes: true,
    ttsRate: true,
    ttsAccent: true,
    showVocabImages: true,
    flashcardVisualClue: true,
    lastBackupPromptDate: true,
    warmupDoneDate: true,
    mediaPrefs: true
  };
  var ALLOWED_SYNC_META_KEYS = {
    ownerUserId: true,
    email: true,
    displayName: true,
    lastRev: true,
    lastSyncedAt: true,
    changeSeq: true,
    syncedSeq: true,
    deviceId: true,
    clockOffset: true,
    lastHlc: true,
    resetEpoch: true,
    qidRevs: true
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
  function resolveMcExpectedOption(qObj) {
    if (!qObj || typeof qObj !== 'object') return '';
    var rawAns = String(qObj.answer == null ? '' : qObj.answer).replace(/\*\*/g, '').trim();
    var opts = Array.isArray(qObj.options) ? qObj.options : [];
    if (!opts.length) return rawAns;
    var i;
    for (i = 0; i < opts.length; i++) {
      if (String(opts[i]).trim() === rawAns) return String(opts[i]).trim();
    }
    var normRaw = normalizeAnswer(rawAns);
    for (i = 0; i < opts.length; i++) {
      if (normalizeAnswer(opts[i]) === normRaw) return String(opts[i]).trim();
    }
    if (rawAns.indexOf(' | ') !== -1) {
      var slashRestored = rawAns.replace(/\s+\|\s+/g, ' / ');
      var normSlash = normalizeAnswer(slashRestored);
      for (i = 0; i < opts.length; i++) {
        if (String(opts[i]).trim() === slashRestored || normalizeAnswer(opts[i]) === normSlash) {
          return String(opts[i]).trim();
        }
      }
    }
    if (typeof qObj.answerIndex === 'number' && Number.isInteger(qObj.answerIndex) && opts[qObj.answerIndex] != null) {
      return String(opts[qObj.answerIndex]).trim();
    }
    var split = splitAlternatives(rawAns);
    return split.length ? split[0].replace(/\*\*/g, '') : rawAns;
  }

  function displayAnswer(q) {
    if (q && Array.isArray(q.options) && q.options.length) {
      var resolved = resolveMcExpectedOption(q);
      if (resolved) return resolved;
    }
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

  function dateKeyToEpochDay(dk) {
    var parts = dateKey(dk).split('-');
    var utc = Date.UTC(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    return Math.floor(utc / 86400000);
  }

  function epochDayToDateKey(epochDay) {
    var n = parseInt(epochDay, 10);
    if (!Number.isFinite(n)) return dateKey();
    var dt = new Date(n * 86400000);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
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
    if (key === 'lastBackupPromptDate' || key === 'warmupDoneDate') {
      return (val === '' || (typeof val === 'string' && DATE_KEY_RE.test(val)))
        ? { ok: true, value: val } : { ok: false };
    }
    if (key === 'mediaPrefs') {
      if (!isPlainSafeObject(val)) return { ok: false };
      var mKeys = Object.keys(val);
      if (mKeys.length > 2000) return { ok: false };
      var cleanPrefs = {};
      for (var mi = 0; mi < mKeys.length; mi++) {
        var mk = mKeys[mi];
        var mv = val[mk];
        if (!isSafeString(mk, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(mk)) return { ok: false };
        if (typeof mv !== 'string' || !Object.prototype.hasOwnProperty.call(VALID_MEDIA_PREFS, mv)) return { ok: false };
        cleanPrefs[mk] = mv;
      }
      return { ok: true, value: cleanPrefs };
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
        day: true, score: true, total: true, pct: true, completed: true, updatedAt: true,
        completedAt: true, completedDate: true,
        firstAttemptAt: true, firstAttemptScore: true, firstAttemptTotal: true, hlc: true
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
      var cleanDs = {
        day: ds.day,
        score: ds.score,
        total: ds.total,
        pct: Math.round(ds.pct),
        completed: ds.completed,
        updatedAt: ds.updatedAt || new Date().toISOString()
      };
      if (ds.firstAttemptAt !== undefined) {
        if (!isValidIsoOrEmpty(ds.firstAttemptAt)) {
          return { ok: false, error: 'firstAttemptAt trong dayScores[' + i + '] không hợp lệ.' };
        }
        cleanDs.firstAttemptAt = ds.firstAttemptAt;
      }
      if (ds.firstAttemptTotal !== undefined) {
        if (!isIntInRange(ds.firstAttemptTotal, 1, 500)) {
          return { ok: false, error: 'firstAttemptTotal trong dayScores[' + i + '] không hợp lệ.' };
        }
        cleanDs.firstAttemptTotal = ds.firstAttemptTotal;
      }
      if (ds.firstAttemptScore !== undefined) {
        var faMax = cleanDs.firstAttemptTotal || ds.total;
        if (!isIntInRange(ds.firstAttemptScore, 0, faMax)) {
          return { ok: false, error: 'firstAttemptScore trong dayScores[' + i + '] không hợp lệ.' };
        }
        cleanDs.firstAttemptScore = ds.firstAttemptScore;
      }
      if (ds.completedAt !== undefined) {
        if (!isValidIsoOrEmpty(ds.completedAt)) {
          return { ok: false, error: 'completedAt trong dayScores[' + i + '] không hợp lệ.' };
        }
        if (ds.completedAt) cleanDs.completedAt = ds.completedAt;
      }
      if (ds.completedDate !== undefined) {
        if (ds.completedDate !== '' && !(typeof ds.completedDate === 'string' && DATE_KEY_RE.test(ds.completedDate))) {
          return { ok: false, error: 'completedDate trong dayScores[' + i + '] không hợp lệ.' };
        }
        if (ds.completedDate) cleanDs.completedDate = ds.completedDate;
      }
      if (ds.hlc !== undefined) {
        if (!isFiniteNumInRange(ds.hlc, 0, 1e16)) {
          return { ok: false, error: 'hlc trong dayScores[' + i + '] không hợp lệ.' };
        }
        cleanDs.hlc = Math.floor(ds.hlc);
      }
      cleanScores.push(cleanDs);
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
          lowPriority: true, isCore: true, reviewCount: true, hlc: true, deviceId: true, updatedAt: true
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
      var vReviewCount = 0;
      var vHlc = 0;
      var vDeviceId = '';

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
        if (vs.reviewCount !== undefined) {
          if (!isIntInRange(vs.reviewCount, 0, 1000000)) return { ok: false, error: 'reviewCount tại vocabSrs[' + j + '] không hợp lệ.' };
          vReviewCount = vs.reviewCount;
        }
        if (vs.hlc !== undefined) {
          if (!isFiniteNumInRange(vs.hlc, 0, 1e16)) return { ok: false, error: 'hlc tại vocabSrs[' + j + '] không hợp lệ.' };
          vHlc = Math.floor(vs.hlc);
        }
        if (vs.deviceId !== undefined) {
          if (!isSafeString(vs.deviceId, 0, 64)) return { ok: false, error: 'deviceId tại vocabSrs[' + j + '] không hợp lệ.' };
          vDeviceId = vs.deviceId;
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
        reviewCount: vReviewCount,
        hlc: vHlc,
        deviceId: vDeviceId,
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
          intervalDays: true, lapses: true, resolved: true, hlc: true, deviceId: true, updatedAt: true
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
        if (mk.hlc !== undefined && !isFiniteNumInRange(mk.hlc, 0, 1e16)) {
          return { ok: false, error: 'hlc tại mistakes[' + mIdx + '] không hợp lệ.' };
        }
        if (mk.deviceId !== undefined && !isSafeString(mk.deviceId, 0, 64)) {
          return { ok: false, error: 'deviceId tại mistakes[' + mIdx + '] không hợp lệ.' };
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
        hlc: (ver === 2 && typeof mk.hlc === 'number') ? Math.floor(mk.hlc) : 0,
        deviceId: (ver === 2 && typeof mk.deviceId === 'string') ? mk.deviceId : '',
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
            day: true, contentVersion: true, answers: true, firstAttempt: true, flags: true, mode: true, updatedAt: true,
            steps: true, lastTab: true, practiceTotal: true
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
          var cleanSteps = undefined;
          if (dr.steps !== undefined) {
            if (!isPlainSafeObject(dr.steps) || !onlyAllowedKeys(dr.steps, { vocab: true, grammar: true, dialogue: true, practice: true })) {
              return { ok: false, error: 'steps trong drafts[' + di + '] không hợp lệ.' };
            }
            cleanSteps = { vocab: false, grammar: false, dialogue: false, practice: false };
            for (var stpi = 0; stpi < VALID_LESSON_STEPS.length; stpi++) {
              var stpKey = VALID_LESSON_STEPS[stpi];
              if (dr.steps[stpKey] !== undefined) {
                if (typeof dr.steps[stpKey] !== 'boolean') {
                  return { ok: false, error: 'steps.' + stpKey + ' trong drafts[' + di + '] phải là kiểu boolean.' };
                }
                cleanSteps[stpKey] = dr.steps[stpKey];
              }
            }
          }
          var cleanLastTab = undefined;
          if (dr.lastTab !== undefined) {
            if (dr.lastTab !== '' && VALID_LESSON_STEPS.indexOf(dr.lastTab) === -1) {
              return { ok: false, error: 'lastTab trong drafts[' + di + '] không hợp lệ.' };
            }
            cleanLastTab = dr.lastTab;
          }
          var cleanPracticeTotal = undefined;
          if (dr.practiceTotal !== undefined) {
            if (!isIntInRange(dr.practiceTotal, 0, 500)) {
              return { ok: false, error: 'practiceTotal trong drafts[' + di + '] không hợp lệ.' };
            }
            cleanPracticeTotal = dr.practiceTotal;
          }
          var cleanDraftRec = {
            day: dr.day,
            contentVersion: dr.contentVersion || '4.0.0',
            answers: cleanAnsMap,
            firstAttempt: cleanFirstMap,
            flags: cleanFlags,
            mode: dr.mode,
            updatedAt: dr.updatedAt || new Date().toISOString()
          };
          if (cleanSteps !== undefined) cleanDraftRec.steps = cleanSteps;
          if (cleanLastTab !== undefined && cleanLastTab !== '') cleanDraftRec.lastTab = cleanLastTab;
          if (cleanPracticeTotal !== undefined && cleanPracticeTotal > 0) cleanDraftRec.practiceTotal = cleanPracticeTotal;
          cleanDrafts.push(cleanDraftRec);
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
            date: true, minutes: true, sessions: true, reviewedCards: true, cardsReviewed: true,
            minutesByDevice: true, cardsByDevice: true, sessionsByDevice: true,
            firstAttemptRight: true, firstAttemptTotal: true, byPart: true
          })) {
            return { ok: false, error: 'Bản ghi studyLogs[' + li + '] không đúng cấu trúc.' };
          }
          if (!(typeof lg.date === 'string' && DATE_KEY_RE.test(lg.date)) || seenLogDates[lg.date]) {
            return { ok: false, error: 'Ngày trong studyLogs[' + li + '] không hợp lệ hoặc trùng lặp.' };
          }
          seenLogDates[lg.date] = true;
          var cardsVal = lg.reviewedCards !== undefined ? lg.reviewedCards : (lg.cardsReviewed !== undefined ? lg.cardsReviewed : 0);
          if (!isFiniteNumInRange(lg.minutes, 0, 1440) ||
              !isIntInRange(lg.sessions, 0, 500) ||
              !isIntInRange(cardsVal, 0, 5000) ||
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
          var cleanMinByDev = validateDeviceCounterMap(lg.minutesByDevice, 1440, false);
          var cleanCardsByDev = validateDeviceCounterMap(lg.cardsByDevice, 5000, true);
          var cleanSessByDev = validateDeviceCounterMap(lg.sessionsByDevice, 500, true);
          if (!cleanMinByDev.ok || !cleanCardsByDev.ok || !cleanSessByDev.ok) {
            return { ok: false, error: 'Bộ đếm theo thiết bị trong studyLogs[' + li + '] không hợp lệ.' };
          }
          cleanStudyLogs.push(normalizeStudyLog({
            date: lg.date,
            minutes: Math.round(lg.minutes * 10) / 10,
            sessions: lg.sessions,
            reviewedCards: cardsVal,
            cardsReviewed: cardsVal,
            minutesByDevice: cleanMinByDev.map,
            cardsByDevice: cleanCardsByDev.map,
            sessionsByDevice: cleanSessByDev.map,
            firstAttemptRight: lg.firstAttemptRight,
            firstAttemptTotal: lg.firstAttemptTotal,
            byPart: cleanByPart
          }));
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
            id: true, kind: true, refId: true, bookmarked: true, note: true, hlc: true, deviceId: true, updatedAt: true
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
            hlc: (typeof an.hlc === 'number' && Number.isFinite(an.hlc) && an.hlc >= 0) ? Math.floor(an.hlc) : 0,
            deviceId: (typeof an.deviceId === 'string' && an.deviceId.length <= 64) ? an.deviceId : '',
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
          if (typeof cm.dataUrl !== 'string' || !CUSTOM_IMAGE_DATA_URL_RE.test(cm.dataUrl) || utf8ByteLength(cm.dataUrl) > MAX_CUSTOM_MEDIA_BYTES) {
            return { ok: false, error: 'Dữ liệu ảnh dataUrl tại customMedia[' + cmi + '] không hợp lệ hoặc vượt quá 80KB.' };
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
      return { ok: false, error: 'Tệp sao lưu vượt quá giới hạn an toàn 15 MB.' };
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
   * 7. State Mirror + Dexie v4 IndexedDB Engine (EnglishWorkbookDB)
   * ========================================================================== */
  function generateDeviceId() {
    try {
      if (root && root.crypto && typeof root.crypto.getRandomValues === 'function') {
        var bytes = new Uint8Array(9);
        root.crypto.getRandomValues(bytes);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) {
          hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
        }
        return 'd_' + hex;
      }
    } catch (e) {}
    return 'd_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function makeDefaultSyncMeta() {
    return {
      ownerUserId: null,
      email: '',
      displayName: '',
      lastRev: 0,
      lastSyncedAt: null,
      changeSeq: 0,
      syncedSeq: 0,
      deviceId: generateDeviceId(),
      clockOffset: 0,
      lastHlc: 0,
      resetEpoch: 0,
      qidRevs: {}
    };
  }

  function validateDeviceCounterMap(rawMap, maxVal, mustBeInt) {
    if (rawMap === undefined) return { ok: true, map: null };
    if (!isPlainSafeObject(rawMap)) return { ok: false, map: null };
    var keys = Object.keys(rawMap);
    if (keys.length > 64) return { ok: false, map: null };
    var out = {};
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = rawMap[k];
      if (!isSafeString(k, 1, 64) || !/^[A-Za-z0-9:_-]+$/.test(k)) return { ok: false, map: null };
      if (mustBeInt) {
        if (!isIntInRange(v, 0, maxVal)) return { ok: false, map: null };
        out[k] = v;
      } else {
        if (!isFiniteNumInRange(v, 0, maxVal)) return { ok: false, map: null };
        out[k] = Math.round(v * 10) / 10;
      }
    }
    return { ok: true, map: out };
  }

  function sumCounterMap(map) {
    if (!map || typeof map !== 'object') return 0;
    var keys = Object.keys(map);
    var sum = 0;
    for (var i = 0; i < keys.length; i++) {
      var n = Number(map[keys[i]]);
      if (Number.isFinite(n) && n > 0) sum += n;
    }
    return sum;
  }

  function recomputeStudyLogTotals(log) {
    if (!log || typeof log !== 'object') return log;
    if (!log.minutesByDevice || typeof log.minutesByDevice !== 'object') log.minutesByDevice = {};
    if (!log.cardsByDevice || typeof log.cardsByDevice !== 'object') log.cardsByDevice = {};
    if (!log.sessionsByDevice || typeof log.sessionsByDevice !== 'object') log.sessionsByDevice = {};
    var totalMin = Math.min(1440, Math.round(sumCounterMap(log.minutesByDevice) * 10) / 10);
    var totalCards = Math.min(5000, Math.round(sumCounterMap(log.cardsByDevice)));
    var totalSess = Math.min(500, Math.round(sumCounterMap(log.sessionsByDevice)));
    log.minutes = totalMin;
    log.cardsReviewed = totalCards;
    log.reviewedCards = totalCards;
    log.sessions = totalSess;
    return log;
  }

  function normalizeStudyLog(raw, fallbackDate) {
    var src = (raw && typeof raw === 'object') ? raw : {};
    var dk = (typeof src.date === 'string' && DATE_KEY_RE.test(src.date)) ? src.date : dateKey(fallbackDate);

    var minMap = {};
    if (isPlainSafeObject(src.minutesByDevice)) {
      Object.keys(src.minutesByDevice).forEach(function (k) {
        var n = Number(src.minutesByDevice[k]);
        if (!isForbiddenKey(k) && Number.isFinite(n) && n > 0) minMap[k] = Math.min(1440, Math.round(n * 10) / 10);
      });
    } else if (typeof src.minutes === 'number' && Number.isFinite(src.minutes) && src.minutes > 0) {
      minMap.legacy = Math.min(1440, Math.round(src.minutes * 10) / 10);
    }

    var cardsMap = {};
    var rawCards = src.cardsReviewed !== undefined ? src.cardsReviewed : src.reviewedCards;
    if (isPlainSafeObject(src.cardsByDevice)) {
      Object.keys(src.cardsByDevice).forEach(function (k) {
        var n = Math.floor(Number(src.cardsByDevice[k]) || 0);
        if (!isForbiddenKey(k) && n > 0) cardsMap[k] = Math.min(5000, n);
      });
    } else if (typeof rawCards === 'number' && Number.isFinite(rawCards) && rawCards > 0) {
      cardsMap.legacy = Math.min(5000, Math.floor(rawCards));
    }

    var sessMap = {};
    if (isPlainSafeObject(src.sessionsByDevice)) {
      Object.keys(src.sessionsByDevice).forEach(function (k) {
        var n = Math.floor(Number(src.sessionsByDevice[k]) || 0);
        if (!isForbiddenKey(k) && n > 0) sessMap[k] = Math.min(500, n);
      });
    } else if (typeof src.sessions === 'number' && Number.isFinite(src.sessions) && src.sessions > 0) {
      sessMap.legacy = Math.min(500, Math.floor(src.sessions));
    }

    var cleanByPart = { mc: [0, 0], fill: [0, 0], build: [0, 0], trans: [0, 0], review: [0, 0] };
    if (src.byPart && typeof src.byPart === 'object') {
      for (var pi = 0; pi < VALID_PARTS.length; pi++) {
        var pk = VALID_PARTS[pi];
        var pair = src.byPart[pk];
        if (Array.isArray(pair) && pair.length === 2) {
          var t = Math.min(5000, Math.max(0, Math.floor(Number(pair[1]) || 0)));
          var r = Math.min(t, Math.max(0, Math.floor(Number(pair[0]) || 0)));
          cleanByPart[pk] = [r, t];
        }
      }
    }

    var faTotal = Math.min(5000, Math.max(0, Math.floor(Number(src.firstAttemptTotal) || 0)));
    var faRight = Math.min(faTotal, Math.max(0, Math.floor(Number(src.firstAttemptRight) || 0)));

    return recomputeStudyLogTotals({
      date: dk,
      minutesByDevice: minMap,
      cardsByDevice: cardsMap,
      sessionsByDevice: sessMap,
      minutes: 0,
      cardsReviewed: 0,
      reviewedCards: 0,
      sessions: 0,
      firstAttemptRight: faRight,
      firstAttemptTotal: faTotal,
      byPart: cleanByPart
    });
  }

  function makeEmptyStudyLog(dateStr) {
    return normalizeStudyLog({ date: dateKey(dateStr) }, dateStr);
  }

  function isStudyLogActive(rawLog) {
    if (!rawLog || typeof rawLog !== 'object') return false;
    var norm = (rawLog.minutesByDevice || rawLog.sessionsByDevice) ? recomputeStudyLogTotals(Object.assign({}, rawLog)) : normalizeStudyLog(rawLog);
    return norm.minutes >= 10 || norm.sessions >= 1;
  }

  var state = {
    profile: {
      id: 'main',
      name: '',
      theme: 'light',
      streak: { count: 0, best: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null },
      lastDay: 0,
      syncUrl: '',
      skippedStages: {},
      nameHlc: 0,
      themeHlc: 0,
      migratedAt: null,
      updatedAt: new Date().toISOString()
    },
    dayScores: {},   // day -> { day, score, total, pct, completed, firstAttemptAt?, firstAttemptScore?, firstAttemptTotal?, hlc?, updatedAt }
    vocabSrs: {},    // word -> { word, vid, day, cefr, mastered, box, dueDate, nextReviewAt, intervalDays, lapses, reviewCount, hlc, deviceId, lowPriority, isCore, updatedAt }
    mistakes: {},    // id -> mistake record
    drafts: {},      // day -> draft record
    studyLogs: {},   // 'YYYY-MM-DD' -> studyLog record (with per-device G-counters)
    settings: Object.assign({}, DEFAULT_SETTINGS, { mediaPrefs: {} }),
    settingsHlc: {}, // key -> hlc number
    annotations: {}, // id -> annotation record
    customMedia: {}, // vid -> { vid, dataUrl, label, updatedAt }
    tombstones: {},  // id ('table:recordKey') -> { id, table, recordKey, hlc, createdAt }
    syncMeta: makeDefaultSyncMeta(),
    storageMode: canWriteLS ? 'localStorage' : 'In-Memory'
  };

  var isReady = false;
  var writeLocked = false;
  var dbStatus = {
    status: 'initializing', // 'initializing' | 'ready' | 'versionchange' | 'blocked' | 'error' | 'fallback'
    writeLocked: false,
    message: ''
  };

  function makeEmptyDirtyBeforeReady() {
    return {
      replacedAll: false,
      profileFields: {},
      dayScores: {},
      vocabSrs: {},
      mistakes: {},
      drafts: {},
      studyLogs: {},
      settings: {},
      annotations: {},
      customMedia: {},
      tombstones: {},
      syncMeta: {}
    };
  }

  var dirtyBeforeReady = makeEmptyDirtyBeforeReady();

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

  var localChangeListeners = [];
  function emitLocalChange() {
    var seq = state.syncMeta.changeSeq;
    for (var i = 0; i < localChangeListeners.length; i++) {
      try { localChangeListeners[i](seq); } catch (e) {}
    }
  }
  function onLocalChange(cb) {
    if (typeof cb === 'function' && localChangeListeners.indexOf(cb) === -1) {
      localChangeListeners.push(cb);
    }
    return function unsubscribe() {
      var idx = localChangeListeners.indexOf(cb);
      if (idx !== -1) localChangeListeners.splice(idx, 1);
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

  function getDeviceId() {
    if (!state.syncMeta.deviceId) {
      state.syncMeta.deviceId = generateDeviceId();
    }
    return state.syncMeta.deviceId;
  }

  function persistSyncMetaKeys(keys) {
    if (writeLocked || !Array.isArray(keys) || !keys.length) return;
    var rows = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!Object.prototype.hasOwnProperty.call(ALLOWED_SYNC_META_KEYS, k)) continue;
      var row = { key: k, value: state.syncMeta[k] };
      rows.push(row);
      if (!isReady) dirtyBeforeReady.syncMeta[k] = row;
    }
    if (!rows.length) return;
    if (db && db.syncMeta) {
      db.syncMeta.bulkPut(rows).catch(handleWriteError);
    }
  }

  function getSyncMeta() {
    return Object.assign({}, state.syncMeta);
  }

  function setSyncMeta(patch) {
    if (writeLocked || !patch || typeof patch !== 'object') return getSyncMeta();
    var changedKeys = [];
    var keys = Object.keys(patch);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!Object.prototype.hasOwnProperty.call(ALLOWED_SYNC_META_KEYS, k)) continue;
      var v = patch[k];
      if (k === 'ownerUserId') {
        state.syncMeta.ownerUserId = (v === null || v === '') ? null : String(v).slice(0, 120);
      } else if (k === 'email') {
        state.syncMeta.email = String(v == null ? '' : v).replace(CONTROL_CHARS_RE, '').trim().slice(0, 200);
      } else if (k === 'displayName') {
        state.syncMeta.displayName = String(v == null ? '' : v).replace(CONTROL_CHARS_RE, '').trim().slice(0, 120);
      } else if (k === 'lastRev' || k === 'changeSeq' || k === 'syncedSeq' || k === 'resetEpoch') {
        var intVal = Math.max(0, Math.floor(Number(v) || 0));
        state.syncMeta[k] = intVal;
      } else if (k === 'lastHlc') {
        var hlcVal = Math.max(0, Math.floor(Number(v) || 0));
        state.syncMeta.lastHlc = hlcVal;
      } else if (k === 'clockOffset') {
        var off = Number(v);
        state.syncMeta.clockOffset = Number.isFinite(off) ? Math.round(off) : 0;
      } else if (k === 'lastSyncedAt') {
        state.syncMeta.lastSyncedAt = (v === null || v === '') ? null : String(v).slice(0, 64);
      } else if (k === 'deviceId') {
        var cleanDev = String(v || '').replace(/[^A-Za-z0-9:_-]/g, '').slice(0, 64);
        if (cleanDev) state.syncMeta.deviceId = cleanDev;
      } else if (k === 'qidRevs') {
        var cleanQidRevs = {};
        if (isPlainSafeObject(v)) {
          var qrKeys = Object.keys(v);
          for (var qi = 0; qi < qrKeys.length && qi < 5000; qi++) {
            var qk = qrKeys[qi];
            var qrv = Math.floor(Number(v[qk]) || 0);
            if (!isForbiddenKey(qk) && qk.length <= 80 && qrv >= 1) {
              cleanQidRevs[qk] = qrv;
            }
          }
        }
        state.syncMeta.qidRevs = cleanQidRevs;
      }
      changedKeys.push(k);
    }
    if (changedKeys.length) {
      persistSyncMetaKeys(changedKeys);
    }
    return getSyncMeta();
  }

  function nextHlc() {
    var offset = Number(state.syncMeta.clockOffset) || 0;
    var nowAdjusted = Date.now() + offset;
    var prev = Number(state.syncMeta.lastHlc) || 0;
    var next = Math.max(nowAdjusted, prev + 1);
    state.syncMeta.lastHlc = next;
    persistSyncMetaKeys(['lastHlc']);
    return next;
  }

  function advanceHlc(remoteHlc) {
    var r = Math.floor(Number(remoteHlc) || 0);
    if (!Number.isFinite(r) || r <= 0) return state.syncMeta.lastHlc;
    var ceiling = Date.now() + (Number(state.syncMeta.clockOffset) || 0) + 600000;
    var safeRemote = Math.min(r, ceiling);
    if (safeRemote > (Number(state.syncMeta.lastHlc) || 0)) {
      state.syncMeta.lastHlc = safeRemote;
      persistSyncMetaKeys(['lastHlc']);
    }
    return state.syncMeta.lastHlc;
  }

  function markLocalChange() {
    if (writeLocked) return state.syncMeta.changeSeq;
    state.syncMeta.changeSeq = (Number(state.syncMeta.changeSeq) || 0) + 1;
    persistSyncMetaKeys(['changeSeq']);
    emitLocalChange();
    return state.syncMeta.changeSeq;
  }

  function tombstoneId(table, recordKey) {
    return String(table) + ':' + String(recordKey);
  }

  function recordTombstone(table, recordKey, hlc) {
    if (writeLocked) return null;
    var id = tombstoneId(table, recordKey);
    var stamp = (typeof hlc === 'number' && hlc > 0) ? Math.floor(hlc) : nextHlc();
    var rec = {
      id: id,
      table: String(table),
      recordKey: String(recordKey),
      hlc: stamp,
      createdAt: Date.now()
    };
    state.tombstones[id] = rec;
    if (!isReady) dirtyBeforeReady.tombstones[id] = rec;
    if (db && db.tombstones) {
      db.tombstones.put(rec).catch(handleWriteError);
    }
    return rec;
  }

  function clearTombstone(table, recordKey) {
    var id = tombstoneId(table, recordKey);
    if (!state.tombstones[id]) return;
    delete state.tombstones[id];
    if (!isReady) dirtyBeforeReady.tombstones[id] = null;
    if (db && db.tombstones) {
      db.tombstones.delete(id).catch(handleWriteError);
    }
  }

  function pruneOldTombstones(nowMs) {
    var now = (typeof nowMs === 'number' && Number.isFinite(nowMs)) ? nowMs : Date.now();
    var cutoff = now - TOMBSTONE_MAX_AGE_MS;
    var toDelete = [];
    var keys = Object.keys(state.tombstones);
    for (var i = 0; i < keys.length; i++) {
      var id = keys[i];
      var ts = state.tombstones[id];
      if (!ts) {
        delete state.tombstones[id];
        continue;
      }
      var created = typeof ts.createdAt === 'number' ? ts.createdAt : (Date.parse(ts.createdAt || '') || ts.hlc || 0);
      if (created > 0 && created < cutoff) {
        delete state.tombstones[id];
        toDelete.push(id);
        if (!isReady) dirtyBeforeReady.tombstones[id] = null;
      }
    }
    if (toDelete.length && db && db.tombstones && !writeLocked) {
      if (typeof db.tombstones.bulkDelete === 'function') {
        db.tombstones.bulkDelete(toDelete).catch(handleWriteError);
      } else {
        toDelete.forEach(function (id) { db.tombstones.delete(id).catch(handleWriteError); });
      }
    }
    return toDelete.length;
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

  function migrateLegacyMediaPrefsFromLs() {
    var raw = lsGetJson(KEYS.legacyMediaPrefs, null);
    if (!isPlainSafeObject(raw)) return false;
    var keys = Object.keys(raw);
    if (!keys.length) return false;
    if (!isPlainSafeObject(state.settings.mediaPrefs)) {
      state.settings.mediaPrefs = {};
    }
    var added = false;
    for (var i = 0; i < keys.length && Object.keys(state.settings.mediaPrefs).length < 2000; i++) {
      var k = keys[i];
      var v = raw[k];
      if (!isSafeString(k, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(k)) continue;
      if (typeof v !== 'string' || !Object.prototype.hasOwnProperty.call(VALID_MEDIA_PREFS, v)) continue;
      if (state.settings.mediaPrefs[k] === undefined) {
        state.settings.mediaPrefs[k] = v;
        added = true;
      }
    }
    return added;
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
    migrateLegacyMediaPrefsFromLs();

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

      // Upgrade cleanly to v4 preserving ALL v1/v2/v3 tables identically and adding tombstones & syncMeta
      inst.version(4).stores({
        profile: 'id',
        dayScores: 'day, completed, updatedAt',
        vocabSrs: 'word, vid, day, cefr, mastered, box, dueDate, nextReviewAt, intervalDays, lapses, updatedAt',
        mistakes: 'id, qid, day, cefr, part, resolved, box, dueDate, nextReviewAt, updatedAt',
        drafts: 'day, contentVersion, updatedAt',
        studyLogs: 'date',
        settings: 'key',
        annotations: 'id, kind, refId, bookmarked, updatedAt',
        customMedia: 'vid',
        tombstones: 'id, hlc, createdAt',
        syncMeta: 'key'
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

  function hydrateStateFromTables(prof, scoresArr, vocabArr, mistakesArr, draftsArr, logsArr, settingsArr, annotationsArr, customMediaArr, tombstonesArr, syncMetaArr) {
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
          best: Math.min(10000, Math.max(0, parseInt(rawStreak.best, 10) || parseInt(rawStreak.count, 10) || 0)),
          last: (typeof rawStreak.last === 'string' && DATE_KEY_RE.test(rawStreak.last)) ? rawStreak.last : null,
          freezes: Math.min(2, Math.max(0, parseInt(rawStreak.freezes, 10) || 0)),
          lastFreezeMilestone: Math.max(0, parseInt(rawStreak.lastFreezeMilestone, 10) || 0),
          lastFreezeUsedDate: (typeof rawStreak.lastFreezeUsedDate === 'string' && DATE_KEY_RE.test(rawStreak.lastFreezeUsedDate)) ? rawStreak.lastFreezeUsedDate : null
        },
        lastDay: (prof.lastDay >= 1 && prof.lastDay <= TOTAL_DAYS_MAX) ? prof.lastDay : 0,
        syncUrl: sv.ok ? sv.url : '',
        skippedStages: (prof.skippedStages && typeof prof.skippedStages === 'object') ? Object.assign({}, prof.skippedStages) : {},
        nameHlc: (typeof prof.nameHlc === 'number' && Number.isFinite(prof.nameHlc)) ? Math.floor(prof.nameHlc) : 0,
        themeHlc: (typeof prof.themeHlc === 'number' && Number.isFinite(prof.themeHlc)) ? Math.floor(prof.themeHlc) : 0,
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
          intervalDays: typeof v.intervalDays === 'number' ? v.intervalDays : Math.max(1, SRS_GOOD_INTERVALS[Math.min(4, Math.max(0, (v.box || 1) - 1))] || 1),
          lapses: 0,
          reviewCount: typeof v.reviewCount === 'number' ? v.reviewCount : 0,
          hlc: typeof v.hlc === 'number' ? v.hlc : 0,
          deviceId: typeof v.deviceId === 'string' ? v.deviceId : '',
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
          lapses: 0,
          hlc: 0,
          deviceId: ''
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
          state.studyLogs[lg.date] = normalizeStudyLog(lg, lg.date);
        }
      });
    }

    if (settingsArr !== undefined) {
      var mergedSettings = Object.assign({}, DEFAULT_SETTINGS, { mediaPrefs: {} });
      state.settingsHlc = {};
      (settingsArr || []).forEach(function (row) {
        if (row && row.key) {
          var check = validateSettingEntry(row.key, row.value);
          if (check.ok) {
            mergedSettings[row.key] = check.value;
            if (typeof row.hlc === 'number' && Number.isFinite(row.hlc)) {
              state.settingsHlc[row.key] = Math.floor(row.hlc);
            }
          }
        }
      });
      state.settings = mergedSettings;
      applyDomFontSize(state.settings.fontSize);
    }

    if (annotationsArr !== undefined) {
      state.annotations = {};
      (annotationsArr || []).forEach(function (an) {
        if (an && an.id) {
          state.annotations[an.id] = Object.assign({ hlc: 0, deviceId: '' }, an);
        }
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

    if (tombstonesArr !== undefined) {
      state.tombstones = {};
      (tombstonesArr || []).forEach(function (ts) {
        if (ts && typeof ts.id === 'string' && ts.id) {
          state.tombstones[ts.id] = {
            id: ts.id,
            table: ts.table || ts.id.split(':')[0] || '',
            recordKey: ts.recordKey || ts.id.slice(ts.id.indexOf(':') + 1),
            hlc: Math.max(0, Math.floor(Number(ts.hlc) || 0)),
            createdAt: typeof ts.createdAt === 'number' ? ts.createdAt : (Date.parse(ts.createdAt || '') || ts.hlc || Date.now())
          };
        }
      });
    }

    if (syncMetaArr !== undefined) {
      var prevDevId = state.syncMeta.deviceId || generateDeviceId();
      var nextMeta = makeDefaultSyncMeta();
      nextMeta.deviceId = prevDevId;
      (syncMetaArr || []).forEach(function (row) {
        if (row && Object.prototype.hasOwnProperty.call(ALLOWED_SYNC_META_KEYS, row.key)) {
          nextMeta[row.key] = row.value;
        }
      });
      if (!nextMeta.deviceId) nextMeta.deviceId = prevDevId;
      state.syncMeta = nextMeta;
    }

    if (Object.keys(state.studyLogs).length > 0) {
      syncProfileStreakCacheFromLogs(todayStr);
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
      inst.customMedia ? inst.customMedia.toArray() : Promise.resolve([]),
      inst.tombstones ? inst.tombstones.toArray() : Promise.resolve([]),
      inst.syncMeta ? inst.syncMeta.toArray() : Promise.resolve([])
    ]);
  }

  function getAvailableTables(inst) {
    var list = [inst.profile, inst.dayScores, inst.vocabSrs, inst.mistakes];
    if (inst.drafts) list.push(inst.drafts);
    if (inst.studyLogs) list.push(inst.studyLogs);
    if (inst.settings) list.push(inst.settings);
    if (inst.annotations) list.push(inst.annotations);
    if (inst.customMedia) list.push(inst.customMedia);
    if (inst.tombstones) list.push(inst.tombstones);
    if (inst.syncMeta) list.push(inst.syncMeta);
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
      hydrateStateFromTables(res[0], res[1], res[2], res[3], res[4], res[5], res[6], res[7], res[8], res[9], res[10]);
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
        state.storageMode = 'IndexedDB (Dexie v4)';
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
        var existingTombstones = res[9] || [];
        var existingSyncMeta = res[10] || [];

        var hasIdbData = !!(existingProfile && existingProfile.migratedAt) ||
          existingScores.length > 0 || existingVocab.length > 0 || existingMistakes.length > 0 ||
          existingLogs.length > 0 || existingDrafts.length > 0 || existingAnnotations.length > 0 ||
          existingCustomMedia.length > 0 || existingTombstones.length > 0 || existingSyncMeta.length > 0;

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
          var tombRows = Object.keys(state.tombstones).map(function (k) { return state.tombstones[k]; });
          var setRows = Object.keys(state.settings).map(function (k) {
            return { key: k, value: state.settings[k], hlc: state.settingsHlc[k] || 0, updatedAt: nowIso };
          });
          var metaRows = Object.keys(ALLOWED_SYNC_META_KEYS).map(function (k) {
            return { key: k, value: state.syncMeta[k] };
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
              if (db.tombstones) db.tombstones.clear();
              if (db.syncMeta) db.syncMeta.clear();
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
            if (db.tombstones && tombRows.length) db.tombstones.bulkPut(tombRows);
            if (db.syncMeta && metaRows.length) db.syncMeta.bulkPut(metaRows);
          }).then(function () {
            isReady = true;
            dirtyBeforeReady = makeEmptyDirtyBeforeReady();
            lsSetStr(KEYS.migrated, state.profile.migratedAt);
            lsSetStr(KEYS.idbActive, '1');
            cleanupLegacyLargeLsKeys();
            writeLightweightPaintKeys();
            emitStatusChange({ status: 'ready', writeLocked: false, message: '' });
            notify();
            return state;
          });
        }

        // Snapshot ALL pre-ready synchronous mutations across all tables
        var preReadyProfile = Object.assign({}, state.profile, {
          streak: state.profile.streak ? Object.assign({}, state.profile.streak) : { count: 0, best: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null }
        });
        var pendingDirty = dirtyBeforeReady;
        dirtyBeforeReady = makeEmptyDirtyBeforeReady();

        hydrateStateFromTables(
          existingProfile, existingScores, existingVocab, existingMistakes,
          existingDrafts, existingLogs, existingSettings, existingAnnotations, existingCustomMedia,
          existingTombstones, existingSyncMeta
        );

        // One-time migration of legacy localStorage['ela_media_prefs'] into settings.mediaPrefs
        var migratedMediaPrefs = migrateLegacyMediaPrefsFromLs();

        // Overlay pre-ready mutations across ALL tables so early UI actions are preserved
        var pFields = Object.keys(pendingDirty.profileFields);
        if (pFields.length) {
          pFields.forEach(function (f) { state.profile[f] = preReadyProfile[f]; });
          state.profile.updatedAt = preReadyProfile.updatedAt;
        }
        var mergedScores = [];
        Object.keys(pendingDirty.dayScores).forEach(function (k) {
          var ds = pendingDirty.dayScores[k];
          var prev = state.dayScores[ds.day];
          if (prev) {
            var prevRatio = prev.total ? prev.score / prev.total : -1;
            var dsRatio = ds.total ? ds.score / ds.total : -1;
            var bestScore = dsRatio > prevRatio ? ds.score : prev.score;
            var bestTotal = dsRatio > prevRatio ? ds.total : prev.total;
            ds = Object.assign({}, prev, ds, {
              day: ds.day,
              score: bestScore,
              total: bestTotal,
              pct: Math.round(bestScore / bestTotal * 100),
              completed: !!(ds.completed || prev.completed),
              updatedAt: ds.updatedAt
            });
            if (prev.completedAt) ds.completedAt = prev.completedAt;
            if (prev.completedDate) ds.completedDate = prev.completedDate;
          }
          state.dayScores[ds.day] = ds;
          mergedScores.push(ds);
        });
        var mergedVocab = [];
        Object.keys(pendingDirty.vocabSrs).forEach(function (w) {
          state.vocabSrs[w] = pendingDirty.vocabSrs[w];
          mergedVocab.push(pendingDirty.vocabSrs[w]);
        });
        var mergedMistakes = [];
        Object.keys(pendingDirty.mistakes).forEach(function (id) {
          state.mistakes[id] = pendingDirty.mistakes[id];
          mergedMistakes.push(pendingDirty.mistakes[id]);
        });
        var mergedDraftsPut = [];
        var mergedDraftsDel = [];
        Object.keys(pendingDirty.drafts).forEach(function (dKey) {
          var dNum = parseInt(dKey, 10);
          var dr = pendingDirty.drafts[dKey];
          if (dr === null) {
            delete state.drafts[dNum];
            mergedDraftsDel.push(dNum);
          } else {
            state.drafts[dNum] = dr;
            mergedDraftsPut.push(dr);
          }
        });
        var mergedLogs = [];
        Object.keys(pendingDirty.studyLogs).forEach(function (dk) {
          var earlyLog = normalizeStudyLog(pendingDirty.studyLogs[dk], dk);
          if (state.studyLogs[dk]) {
            state.studyLogs[dk] = mergeSingleStudyLog(state.studyLogs[dk], earlyLog);
          } else {
            state.studyLogs[dk] = earlyLog;
          }
          mergedLogs.push(state.studyLogs[dk]);
        });
        var mergedSettings = [];
        Object.keys(pendingDirty.settings).forEach(function (sk) {
          var row = pendingDirty.settings[sk];
          if (row && Object.prototype.hasOwnProperty.call(ALLOWED_SETTINGS_KEYS, sk)) {
            state.settings[sk] = row.value;
            if (typeof row.hlc === 'number') state.settingsHlc[sk] = row.hlc;
            mergedSettings.push(row);
            if (sk === 'fontSize') applyDomFontSize(row.value);
          }
        });
        if (migratedMediaPrefs && !pendingDirty.settings.mediaPrefs) {
          mergedSettings.push({
            key: 'mediaPrefs',
            value: state.settings.mediaPrefs,
            hlc: state.settingsHlc.mediaPrefs || 0,
            updatedAt: new Date().toISOString()
          });
        }
        var mergedAnnPut = [];
        var mergedAnnDel = [];
        Object.keys(pendingDirty.annotations).forEach(function (aid) {
          var an = pendingDirty.annotations[aid];
          if (an === null) {
            delete state.annotations[aid];
            mergedAnnDel.push(aid);
          } else {
            state.annotations[aid] = an;
            mergedAnnPut.push(an);
          }
        });
        var mergedMediaPut = [];
        var mergedMediaDel = [];
        Object.keys(pendingDirty.customMedia).forEach(function (vid) {
          var cm = pendingDirty.customMedia[vid];
          if (cm === null) {
            delete state.customMedia[vid];
            mergedMediaDel.push(vid);
          } else {
            state.customMedia[vid] = cm;
            mergedMediaPut.push(cm);
          }
        });
        var mergedTombPut = [];
        var mergedTombDel = [];
        Object.keys(pendingDirty.tombstones).forEach(function (tid) {
          var ts = pendingDirty.tombstones[tid];
          if (ts === null) {
            delete state.tombstones[tid];
            mergedTombDel.push(tid);
          } else {
            state.tombstones[tid] = ts;
            mergedTombPut.push(ts);
          }
        });
        var mergedMeta = [];
        Object.keys(pendingDirty.syncMeta).forEach(function (mk) {
          var mrow = pendingDirty.syncMeta[mk];
          if (mrow && Object.prototype.hasOwnProperty.call(ALLOWED_SYNC_META_KEYS, mk)) {
            state.syncMeta[mk] = mrow.value;
            mergedMeta.push(mrow);
          }
        });
        if (!existingSyncMeta.length && db && db.syncMeta) {
          mergedMeta = Object.keys(ALLOWED_SYNC_META_KEYS).map(function (k) {
            return { key: k, value: state.syncMeta[k] };
          });
        }
        if (mergedLogs.length) {
          syncProfileStreakCacheFromLogs(dateKey());
        }

        isReady = true;
        lsSetStr(KEYS.migrated, state.profile.migratedAt || new Date().toISOString());
        lsSetStr(KEYS.idbActive, '1');
        cleanupLegacyLargeLsKeys();
        writeLightweightPaintKeys();

        var hasAnyFlush = pFields.length || mergedScores.length || mergedVocab.length || mergedMistakes.length ||
          mergedDraftsPut.length || mergedDraftsDel.length || mergedLogs.length || mergedSettings.length ||
          mergedAnnPut.length || mergedAnnDel.length || mergedMediaPut.length || mergedMediaDel.length ||
          mergedTombPut.length || mergedTombDel.length || mergedMeta.length;

        var flushPromise = Promise.resolve();
        if (hasAnyFlush) {
          flushPromise = runTx(db, function () {
            if (pFields.length || mergedLogs.length) db.profile.put(state.profile);
            if (mergedScores.length) db.dayScores.bulkPut(mergedScores);
            if (mergedVocab.length) db.vocabSrs.bulkPut(mergedVocab);
            if (mergedMistakes.length) db.mistakes.bulkPut(mergedMistakes);
            if (db.drafts) {
              if (mergedDraftsPut.length) db.drafts.bulkPut(mergedDraftsPut);
              mergedDraftsDel.forEach(function (d) { db.drafts.delete(d); });
            }
            if (db.studyLogs && mergedLogs.length) db.studyLogs.bulkPut(mergedLogs);
            if (db.settings && mergedSettings.length) db.settings.bulkPut(mergedSettings);
            if (db.annotations) {
              if (mergedAnnPut.length) db.annotations.bulkPut(mergedAnnPut);
              mergedAnnDel.forEach(function (id) { db.annotations.delete(id); });
            }
            if (db.customMedia) {
              if (mergedMediaPut.length) db.customMedia.bulkPut(mergedMediaPut);
              mergedMediaDel.forEach(function (v) { db.customMedia.delete(v); });
            }
            if (db.tombstones) {
              if (mergedTombPut.length) db.tombstones.bulkPut(mergedTombPut);
              mergedTombDel.forEach(function (id) { db.tombstones.delete(id); });
            }
            if (db.syncMeta && mergedMeta.length) db.syncMeta.bulkPut(mergedMeta);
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
            message: 'Không thể mở cơ sở dữ liệu IndexedDB (có thể trình duyệt đầy bộ nhớ hoặc bị khoá). Dữ liệu cũ vẫn an toàn, hãy bấm Thử lại hoặc Xuất sao lưu.',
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
   * 8. Profile, Theme, Pure Streak + 2-Freeze Engine, Day Scores & Stage Skip
   * ========================================================================== */
  function computeStreakFromLogs(studyLogs, todayStr) {
    var today = todayStr ? dateKey(todayStr) : dateKey();
    var dateSet = {};
    if (Array.isArray(studyLogs)) {
      for (var i = 0; i < studyLogs.length; i++) {
        var lg = studyLogs[i];
        if (lg && typeof lg.date === 'string' && DATE_KEY_RE.test(lg.date) && lg.date <= today && isStudyLogActive(lg)) {
          dateSet[lg.date] = true;
        }
      }
    } else if (studyLogs && typeof studyLogs === 'object') {
      var keys = Object.keys(studyLogs);
      for (var k = 0; k < keys.length; k++) {
        var dk = keys[k];
        var row = studyLogs[dk];
        var dKey = (row && typeof row.date === 'string' && DATE_KEY_RE.test(row.date)) ? row.date : dk;
        if (DATE_KEY_RE.test(dKey) && dKey <= today && isStudyLogActive(row)) {
          dateSet[dKey] = true;
        }
      }
    }
    var dates = Object.keys(dateSet).sort();
    if (!dates.length) {
      return {
        current: 0,
        count: 0,
        best: 0,
        freezes: 0,
        lastActiveDate: null,
        last: null,
        lastFreezeMilestone: 0,
        lastFreezeUsedDate: null,
        protectedByFreeze: false
      };
    }

    var run = 0;
    var best = 0;
    var freezes = 0;
    var milestone = 0;
    var lastFreezeUsedDate = null;
    var prevDate = null;

    for (var idx = 0; idx < dates.length; idx++) {
      var d = dates[idx];
      if (!prevDate) {
        run = 1;
        milestone = 0;
        freezes = 0;
      } else {
        var gap = diffLocalDays(d, prevDate);
        var missedDays = gap - 1;
        if (gap === 1) {
          run = Math.min(10000, run + 1);
        } else if (missedDays >= 1 && missedDays <= 2 && freezes >= missedDays) {
          // Auto-consume 1 freeze for 1 missed day (gap === 2) OR 2 freezes for 2 consecutive missed days (gap === 3)
          freezes -= missedDays;
          lastFreezeUsedDate = addLocalDays(prevDate, missedDays);
          run = Math.min(10000, run + 1);
        } else {
          run = 1;
          milestone = 0;
        }
      }

      var curMilestone = Math.floor(run / 7);
      if (curMilestone > milestone) {
        freezes = Math.min(2, freezes + (curMilestone - milestone));
        milestone = curMilestone;
      }
      if (run > best) best = run;
      prevDate = d;
    }

    var lastActive = dates[dates.length - 1];
    var trailingGap = diffLocalDays(today, lastActive);
    var trailingMissed = trailingGap - 1;
    var current = 0;
    var protectedByFreeze = false;
    if (trailingGap <= 1) {
      current = run;
    } else if (trailingMissed >= 1 && trailingMissed <= 2 && freezes >= trailingMissed) {
      current = run;
      protectedByFreeze = true;
    } else {
      current = 0;
    }

    return {
      current: current,
      count: current,
      best: best,
      freezes: freezes,
      lastActiveDate: lastActive,
      last: lastActive,
      lastFreezeMilestone: milestone,
      lastFreezeUsedDate: lastFreezeUsedDate,
      protectedByFreeze: protectedByFreeze
    };
  }

  function hasActiveStudyLogs(todayStr) {
    var today = todayStr ? dateKey(todayStr) : dateKey();
    var keys = Object.keys(state.studyLogs);
    for (var i = 0; i < keys.length; i++) {
      var dk = keys[i];
      if (dk <= today && isStudyLogActive(state.studyLogs[dk])) return true;
    }
    return false;
  }

  function syncProfileStreakCacheFromLogs(todayStr) {
    var computed = computeStreakFromLogs(state.studyLogs, todayStr);
    state.profile.streak = {
      count: computed.current,
      best: Math.max(computed.best, (state.profile.streak && state.profile.streak.best) || 0),
      last: computed.lastActiveDate,
      freezes: computed.freezes,
      lastFreezeMilestone: computed.lastFreezeMilestone,
      lastFreezeUsedDate: computed.lastFreezeUsedDate
    };
    return computed;
  }

  function getProfile() {
    var info = getStreakInfo();
    return {
      name: state.profile.name,
      theme: state.profile.theme,
      streak: {
        count: info.count || 0,
        best: info.best || 0,
        last: info.last || null,
        freezes: info.freezes || 0,
        lastFreezeMilestone: (state.profile.streak && state.profile.streak.lastFreezeMilestone) || 0,
        lastFreezeUsedDate: info.lastFreezeUsedDate || null
      },
      lastDay: state.profile.lastDay,
      syncUrl: state.profile.syncUrl,
      skippedStages: getSkippedStages()
    };
  }

  function updateProfile(patch) {
    if (writeLocked) return { ok: false, locked: true, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' };
    if (!patch || typeof patch !== 'object') return { ok: true, profile: getProfile() };
    var changed = false;
    if (patch.syncUrl !== undefined) {
      var check = validateSyncUrl(patch.syncUrl);
      if (!check.ok) return { ok: false, error: check.message };
      if (state.profile.syncUrl !== check.url) changed = true;
      state.profile.syncUrl = check.url;
      if (!isReady) dirtyBeforeReady.profileFields.syncUrl = true;
    }
    if (patch.name !== undefined) {
      var cleanName = String(patch.name || '').replace(CONTROL_CHARS_RE, '').trim().slice(0, 120);
      if (state.profile.name !== cleanName) {
        state.profile.name = cleanName;
        state.profile.nameHlc = nextHlc();
        changed = true;
      }
      if (!isReady) {
        dirtyBeforeReady.profileFields.name = true;
        dirtyBeforeReady.profileFields.nameHlc = true;
      }
    }
    if (patch.theme === 'dark' || patch.theme === 'light') {
      if (state.profile.theme !== patch.theme) {
        state.profile.theme = patch.theme;
        state.profile.themeHlc = nextHlc();
        changed = true;
      }
      if (!isReady) {
        dirtyBeforeReady.profileFields.theme = true;
        dirtyBeforeReady.profileFields.themeHlc = true;
      }
    }
    if (patch.lastDay !== undefined) {
      var ld = parseInt(patch.lastDay, 10);
      if (ld >= 0 && ld <= TOTAL_DAYS_MAX) {
        if (state.profile.lastDay !== ld) changed = true;
        state.profile.lastDay = ld;
        if (!isReady) dirtyBeforeReady.profileFields.lastDay = true;
      }
    }
    if (changed) markLocalChange();
    persistProfile();
    return { ok: true, profile: getProfile() };
  }

  function getTheme() { return state.profile.theme || 'light'; }
  function setTheme(theme) {
    if (writeLocked || (theme !== 'dark' && theme !== 'light')) return;
    if (state.profile.theme === theme) return;
    state.profile.theme = theme;
    state.profile.themeHlc = nextHlc();
    if (!isReady) {
      dirtyBeforeReady.profileFields.theme = true;
      dirtyBeforeReady.profileFields.themeHlc = true;
    }
    markLocalChange();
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
    markLocalChange();
    persistProfile();
  }

  function getSyncUrl() {
    var check = validateSyncUrl(state.profile.syncUrl || '');
    return check.ok ? check.url : '';
  }

  function getStreakInfo(todayStr) {
    var today = dateKey(todayStr);
    if (hasActiveStudyLogs(today)) {
      var c = computeStreakFromLogs(state.studyLogs, today);
      var gapC = c.lastActiveDate ? diffLocalDays(today, c.lastActiveDate) : -1;
      return {
        current: c.current,
        count: c.current,
        best: c.best,
        lastActiveDate: c.lastActiveDate,
        last: c.lastActiveDate,
        freezes: c.freezes,
        maxFreezes: 2,
        activeToday: gapC === 0,
        protectedByFreeze: c.protectedByFreeze,
        lastFreezeUsedDate: c.lastFreezeUsedDate,
        nextFreezeIn: c.current > 0 ? (7 - (c.current % 7)) : 7
      };
    }

    // Legacy fallback for imported v1 profiles that had no studyLogs yet
    var s = state.profile.streak || { count: 0, best: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null };
    var freezes = Math.min(2, Math.max(0, s.freezes || 0));
    if (!s.last) {
      return {
        current: s.count || 0,
        count: s.count || 0,
        best: Math.max(s.best || 0, s.count || 0),
        lastActiveDate: null,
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
    var missed = gap - 1;
    var effectiveCount = 0;
    var protectedByFreeze = false;
    if (gap <= 1) {
      effectiveCount = s.count || 0;
    } else if (missed >= 1 && missed <= 2 && freezes >= missed) {
      effectiveCount = s.count || 0;
      protectedByFreeze = true;
    }
    return {
      current: effectiveCount,
      count: effectiveCount,
      best: Math.max(s.best || 0, effectiveCount),
      lastActiveDate: s.last,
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
    var today = dateKey(todayStr);
    var log = getOrCreateStudyLog(today);
    if (!isStudyLogActive(log)) {
      var devId = getDeviceId();
      log.sessionsByDevice[devId] = Math.min(500, (log.sessionsByDevice[devId] || 0) + 1);
      recomputeStudyLogTotals(log);
      persistStudyLog(log);
      markLocalChange();
    }
    var computed = syncProfileStreakCacheFromLogs(today);
    if (!isReady) dirtyBeforeReady.profileFields.streak = true;
    persistProfile();
    return computed.current;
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
          completedAt: r.completedAt || '',
          completedDate: r.completedDate || '',
          firstAttemptAt: r.firstAttemptAt || '',
          firstAttemptScore: r.firstAttemptScore,
          firstAttemptTotal: r.firstAttemptTotal,
          at: r.updatedAt
        };
      }
    });
    return map;
  }

  function recordDayScore(day, correct, total, passed, opts) {
    if (writeLocked) return null;
    if (passed && typeof passed === 'object') {
      opts = passed;
      passed = undefined;
    }
    var dayNo = parseInt(day, 10);
    if (!(dayNo >= 1 && dayNo <= TOTAL_DAYS_MAX) || !(total >= 1)) return null;
    var prev = state.dayScores[dayNo];
    var prevRatio = prev && prev.total ? prev.score / prev.total : -1;
    var newRatio = correct / total;
    var attemptPct = Math.round(newRatio * 100);
    var didPass = passed !== undefined ? !!passed : (attemptPct >= 70);
    var nowIso = new Date().toISOString();
    var todayOpt = opts && opts.today ? opts.today : undefined;
    var todayStr = dateKey(todayOpt);
    var hlc = nextHlc();

    var bestScore = newRatio > prevRatio ? correct : (prev ? prev.score : correct);
    var bestTotal = newRatio > prevRatio ? total : (prev ? prev.total : total);
    var completed = !!(didPass || (prev && prev.completed));
    var firstPassNow = !!(didPass && !(prev && prev.completed));
    var completedAt = (prev && prev.completedAt)
      ? prev.completedAt
      : (firstPassNow ? (todayOpt ? addDaysIso(0, todayStr) : nowIso) : '');
    var completedDate = (prev && prev.completedDate)
      ? prev.completedDate
      : (firstPassNow ? todayStr : (completedAt ? isoToLocalDateKey(completedAt, todayStr) : ''));

    var rec = {
      day: dayNo,
      score: bestScore,
      total: bestTotal,
      pct: Math.round(bestScore / bestTotal * 100),
      completed: completed,
      firstAttemptAt: (prev && prev.firstAttemptAt) ? prev.firstAttemptAt : nowIso,
      firstAttemptScore: (prev && prev.firstAttemptScore !== undefined) ? prev.firstAttemptScore : correct,
      firstAttemptTotal: (prev && prev.firstAttemptTotal !== undefined) ? prev.firstAttemptTotal : total,
      hlc: hlc,
      updatedAt: nowIso
    };
    if (completedAt) rec.completedAt = completedAt;
    if (completedDate) rec.completedDate = completedDate;
    state.dayScores[dayNo] = rec;
    if (!isReady) dirtyBeforeReady.dayScores[dayNo] = rec;

    if (db) {
      db.dayScores.put(rec).catch(handleWriteError);
    }

    // Increment today's completed session count via per-device G-counter BEFORE recomputing streak
    if (!(opts && opts.skipLog)) {
      var log = getOrCreateStudyLog(todayOpt);
      var devId = getDeviceId();
      log.sessionsByDevice[devId] = Math.min(500, (log.sessionsByDevice[devId] || 0) + 1);
      recomputeStudyLogTotals(log);
      persistStudyLog(log);
    }
    bumpStreak(didPass ? 'session_pass' : 'session', todayOpt);
    markLocalChange();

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
    var hlc = nextHlc();
    var devId = getDeviceId();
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
      var coreInfo = getVocabMeta(wk);
      var rec = {
        word: wk,
        vid: (item && item.vid) || coreInfo.vid || '',
        day: (coreInfo.vid ? coreInfo.day : ((item && item.day) || STAGE_RANGES[st][0])),
        cefr: (item && VALID_CEFR.indexOf(item.cefr) !== -1) ? item.cefr : (coreInfo.vid ? coreInfo.cefr : VALID_CEFR[st - 1]),
        mastered: true,
        box: 4,
        dueDate: due,
        nextReviewAt: addDaysIso(offset, todayStr),
        intervalDays: offset,
        lapses: 0,
        reviewCount: 0,
        hlc: hlc,
        deviceId: devId,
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
    markLocalChange();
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
      if (m && !m.resolved && m.dueDate === targetDateStr) c++;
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

  function formatIntervalLabel(days) {
    var d = Math.max(0, Math.round(Number(days) || 0));
    if (d <= 0) return 'Hôm nay';
    return d + ' ngày';
  }

  function computeNextSchedule(prevBox, prevInterval, prevLapses, rating, cardKey, todayStr) {
    var r = normalizeRating(rating);
    var pBox = Math.max(0, Math.min(5, parseInt(prevBox, 10) || 0));
    var parsedPrevInt = parseInt(prevInterval, 10);
    var pInt = (pBox === 0 && (!Number.isFinite(parsedPrevInt) || parsedPrevInt <= 0))
      ? 0
      : Math.max(1, Number.isFinite(parsedPrevInt) ? parsedPrevInt : 1);
    var lapses = Math.max(0, parseInt(prevLapses, 10) || 0);
    var nextBox;
    var rawInterval;
    var requeueInSession = false;

    if (r === 1) {
      // Again: reset to box 1, increment lapses, persist dueDate = today so lapsed cards remain due today
      nextBox = 1;
      lapses += 1;
      requeueInSession = true;
      return {
        rating: r,
        box: nextBox,
        intervalDays: 0,
        lapses: lapses,
        dueDate: dateKey(todayStr),
        nextReviewAt: addDaysIso(0, todayStr),
        requeueInSession: true
      };
    } else if (r === 2) {
      // Hard: keep box (min 1), floor max(prevInterval + 1, round(prevInterval * 1.2)) fixes 1-day forever trap
      nextBox = Math.max(1, pBox);
      rawInterval = Math.min(60, Math.max(pInt + 1, Math.round(pInt * 1.2)));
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

  function previewNextIntervals(card, opts) {
    var todayStr = dateKey(opts && opts.today);
    var rec = null;
    var key = 'preview';
    if (typeof card === 'string') {
      key = vocabKey(card) || 'preview';
      rec = state.vocabSrs[key] || null;
    } else if (card && typeof card === 'object') {
      key = vocabKey(card.word || card.en || card.id) || 'preview';
      rec = card;
    }
    var prevBox = rec && typeof rec.box === 'number' ? rec.box : 0;
    var prevInterval = rec && typeof rec.intervalDays === 'number' ? rec.intervalDays : (prevBox > 0 ? 1 : 0);
    var prevLapses = rec && typeof rec.lapses === 'number' ? rec.lapses : 0;

    var out = {};
    for (var rating = 1; rating <= 4; rating++) {
      var sched = computeNextSchedule(prevBox, prevInterval, prevLapses, rating, key, todayStr);
      out[rating] = {
        days: sched.intervalDays,
        dueDate: sched.dueDate,
        box: sched.box,
        label: formatIntervalLabel(sched.intervalDays)
      };
    }
    return out;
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

  function resolveCanonicalVocabDay(wk, candidateDay, prev) {
    ensureCoreVocabFromCurriculum();
    if (coreVocabByWord && coreVocabByWord[wk] && coreVocabByWord[wk].day) {
      return coreVocabByWord[wk].day;
    }
    var cDay = parseInt(candidateDay, 10) || 0;
    if (prev && prev.day && (prev.day % 2 === 1) && cDay && (cDay % 2 === 0)) {
      return prev.day;
    }
    return cDay || (prev && prev.day) || 1;
  }

  function toggleVocabMastered(word, meta) {
    if (writeLocked) return false;
    var wk = vocabKey(word);
    if (!wk) return false;
    var prev = state.vocabSrs[wk];
    var coreInfo = getVocabMeta(wk);
    var info = meta && meta.day ? meta : coreInfo;
    var nextMastered = !(prev && prev.mastered);
    var nextBox = nextMastered ? Math.min(5, Math.max(3, ((prev && prev.box) || 2) + 1)) : 1;
    var todayStr = dateKey();
    var interval = nextMastered ? applyFuzzAndBalance(SRS_GOOD_INTERVALS[nextBox - 1] || 7, wk, todayStr, nextBox) : 1;
    var dueDate = addLocalDays(todayStr, interval);
    var nowIso = new Date().toISOString();
    var hlc = nextHlc();
    var devId = getDeviceId();

    var rec = {
      word: wk,
      vid: coreInfo.vid || (meta && meta.vid) || (prev && prev.vid) || '',
      day: resolveCanonicalVocabDay(wk, info.day, prev),
      cefr: (coreInfo.vid && VALID_CEFR.indexOf(coreInfo.cefr) !== -1)
        ? coreInfo.cefr
        : (VALID_CEFR.indexOf(info.cefr) !== -1 ? info.cefr : ((prev && prev.cefr) || 'A1')),
      mastered: nextMastered,
      box: nextBox,
      dueDate: dueDate,
      nextReviewAt: addDaysIso(interval, todayStr),
      intervalDays: interval,
      lapses: (prev && prev.lapses) || 0,
      reviewCount: ((prev && prev.reviewCount) || 0) + 1,
      hlc: hlc,
      deviceId: devId,
      lowPriority: false,
      isCore: (meta && meta.isCore !== undefined) ? !!meta.isCore : ((prev && prev.isCore !== undefined) ? !!prev.isCore : true),
      updatedAt: nowIso
    };
    state.vocabSrs[wk] = rec;
    if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
    if (db) {
      db.vocabSrs.put(rec).catch(handleWriteError);
    }
    markLocalChange();
    broadcastUpdate();
    notify();
    return nextMastered;
  }

  function isSeenVocabRecord(v) {
    if (!v) return false;
    return (Number(v.reviewCount) || 0) > 0 || !!v.mastered || !!v.lowPriority;
  }

  function seedVocabForDay(vocabList, day, cefr, opts) {
    if (writeLocked || !Array.isArray(vocabList)) return 0;
    var todayStr = dateKey(opts && opts.today);
    var nowIso = new Date().toISOString();
    var lowPriority = !!(opts && opts.lowPriority);
    var tierFilter = (opts && typeof opts.tier === 'string') ? opts.tier : '';
    var markSeen = (opts && (opts.seen === false || opts.unseen === true || opts.reviewCount === 0))
      ? false
      : true;
    var explicitRevCount = (opts && typeof opts.reviewCount === 'number')
      ? Math.max(0, Math.floor(opts.reviewCount))
      : (markSeen ? 1 : 0);
    var hlc = nextHlc();
    var devId = getDeviceId();
    var touched = [];

    for (var i = 0; i < vocabList.length; i++) {
      var v = vocabList[i];
      if (tierFilter && v && typeof v === 'object') {
        var itemTier = v.tier === 'extended' ? 'extended' : 'core';
        if (tierFilter === 'core' && itemTier !== 'core') continue;
        if (tierFilter === 'extended' && itemTier !== 'extended') continue;
      }
      var wk = vocabKey(typeof v === 'string' ? v : (v && (v.en || v.word)));
      if (!wk) continue;
      var existing = state.vocabSrs[wk];
      if (existing) {
        // Upgrade previously unseen (reviewCount === 0) record when explicitly exposed as seen
        if (markSeen && (Number(existing.reviewCount) || 0) === 0 && !existing.lowPriority) {
          var upgraded = Object.assign({}, existing, {
            reviewCount: Math.max(1, explicitRevCount),
            dueDate: addLocalDays(todayStr, 1),
            nextReviewAt: addDaysIso(1, todayStr),
            intervalDays: Math.max(1, existing.intervalDays || 1),
            hlc: hlc,
            deviceId: devId,
            updatedAt: nowIso
          });
          state.vocabSrs[wk] = upgraded;
          if (!isReady) dirtyBeforeReady.vocabSrs[wk] = upgraded;
          touched.push(upgraded);
        }
        continue;
      }
      var coreInfo = getVocabMeta(wk);
      var offset = lowPriority ? (14 + (touched.length % 32)) : 1;
      var dueDate = addLocalDays(todayStr, offset);
      var rec = {
        word: wk,
        vid: (v && v.vid) || coreInfo.vid || '',
        day: resolveCanonicalVocabDay(wk, (v && v.day) || parseInt(day, 10) || 1, null),
        cefr: (coreInfo.vid && VALID_CEFR.indexOf(coreInfo.cefr) !== -1)
          ? coreInfo.cefr
          : ((v && VALID_CEFR.indexOf(v.cefr) !== -1) ? v.cefr : (VALID_CEFR.indexOf(cefr) !== -1 ? cefr : 'A1')),
        mastered: lowPriority,
        box: lowPriority ? 4 : 1,
        dueDate: dueDate,
        nextReviewAt: addDaysIso(offset, todayStr),
        intervalDays: offset,
        lapses: 0,
        reviewCount: lowPriority ? Math.max(1, explicitRevCount) : explicitRevCount,
        hlc: hlc,
        deviceId: devId,
        lowPriority: lowPriority,
        isCore: true,
        updatedAt: nowIso
      };
      state.vocabSrs[wk] = rec;
      if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
      touched.push(rec);
    }

    if (touched.length) {
      if (db) db.vocabSrs.bulkPut(touched).catch(handleWriteError);
      markLocalChange();
      broadcastUpdate();
      notify();
    }
    return touched.length;
  }

  function seedVocabItem(vocabObj, day, cefr, opts) {
    if (!vocabObj) return 0;
    var itemOpts = Object.assign({}, opts || {});
    if (itemOpts.seen === undefined && itemOpts.unseen === undefined && itemOpts.reviewCount === undefined) {
      itemOpts.seen = false;
    }
    return seedVocabForDay([vocabObj], day, cefr, itemOpts);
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
    var prevInterval = prev ? prev.intervalDays : 0;
    var prevLapses = prev ? prev.lapses : 0;

    var sched = computeNextSchedule(prevBox, prevInterval, prevLapses, rating, wk, todayStr);
    var nowIso = new Date().toISOString();
    var hlc = nextHlc();
    var devId = getDeviceId();

    var rec = {
      word: wk,
      vid: fallbackMeta.vid || (isObj && vocabMeta.vid) || (prev && prev.vid) || '',
      day: resolveCanonicalVocabDay(wk, (isObj && vocabMeta.day) || fallbackMeta.day || 1, prev),
      cefr: (fallbackMeta.vid && VALID_CEFR.indexOf(fallbackMeta.cefr) !== -1)
        ? fallbackMeta.cefr
        : ((isObj && VALID_CEFR.indexOf(vocabMeta.cefr) !== -1)
            ? vocabMeta.cefr
            : ((prev && prev.cefr) || fallbackMeta.cefr || 'A1')),
      mastered: sched.rating !== 1 && sched.box >= 3,
      box: sched.box,
      dueDate: sched.dueDate,
      nextReviewAt: sched.nextReviewAt,
      intervalDays: sched.intervalDays,
      lapses: sched.lapses,
      reviewCount: ((prev && prev.reviewCount) || 0) + 1,
      hlc: hlc,
      deviceId: devId,
      lowPriority: false,
      isCore: (isObj && vocabMeta.isCore !== undefined)
        ? !!vocabMeta.isCore
        : ((prev && prev.isCore !== undefined) ? !!prev.isCore : true),
      updatedAt: nowIso
    };

    state.vocabSrs[wk] = rec;
    if (!isReady) dirtyBeforeReady.vocabSrs[wk] = rec;
    if (db) db.vocabSrs.put(rec).catch(handleWriteError);

    if (!(opts && (opts.skipLog || opts.skipCardLog))) {
      logReviewedCards(1, todayStr);
    }
    markLocalChange();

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
    var hlc = nextHlc();
    var devId = getDeviceId();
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
      hlc: hlc,
      deviceId: devId,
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
    markLocalChange();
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
    markLocalChange();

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
      hlc: nextHlc(),
      deviceId: getDeviceId(),
      updatedAt: nowIso
    });
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
    markLocalChange();
    broadcastUpdate();
    notify();
    return rec;
  }

  function submitMistakeReview(id, rawUserInput, opts) {
    if (writeLocked) return { ok: false, locked: true };
    var prev = state.mistakes[id];
    if (!prev) return { ok: false, notFound: true };
    var todayStr = dateKey(opts && opts.today);
    var given = String(rawUserInput == null ? '' : rawUserInput).replace(CONTROL_CHARS_RE, '').trim();
    var qObj = { sentence: prev.prompt, answer: prev.answer, options: prev.options };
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
    var hlc = nextHlc();
    var devId = getDeviceId();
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
        hlc: hlc,
        deviceId: devId,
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
        intervalDays: sched.intervalDays,
        lapses: sched.lapses,
        resolved: false,
        hlc: hlc,
        deviceId: devId,
        updatedAt: nowIso
      });
    }
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
    if (!(opts && (opts.skipLog || opts.skipCardLog))) {
      logReviewedCards(1, todayStr);
    }
    markLocalChange();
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
      hlc: nextHlc(),
      deviceId: getDeviceId(),
      updatedAt: nowIso
    });
    state.mistakes[id] = rec;
    if (!isReady) dirtyBeforeReady.mistakes[id] = rec;
    if (db) db.mistakes.put(rec).catch(handleWriteError);
    if (!(opts && (opts.skipLog || opts.skipCardLog))) {
      logReviewedCards(1, todayStr);
    }
    markLocalChange();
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
      var includeIntro = !!opts.includeIntro;
      Object.keys(state.vocabSrs).forEach(function (w) {
        var v = state.vocabSrs[w];
        if (!v || !isCoreVocabRecord(v)) return;
        if (!includeIntro && !isSeenVocabRecord(v)) return;
        var due = v.dueDate || isoToLocalDateKey(v.nextReviewAt, today);
        if (due <= today) {
          var daysOverdue = Math.max(0, diffLocalDays(today, due));
          var interval = Math.max(1, v.intervalDays || 1);
          var overdueRatio = (daysOverdue + 1) / interval;
          var difficulty = 1 + (v.lapses || 0) * 0.4 + (6 - Math.max(1, Math.min(5, v.box || 1))) * 0.25;
          var ageDays = Math.max(1, diffLocalDays(today, isoToLocalDateKey(v.updatedAt, today)));
          var ageFactor = 1 + Math.log(1 + ageDays) * 0.25;
          var priority = overdueRatio * difficulty * ageFactor * (v.lowPriority ? 0.4 : 1);
          var isIntroCard = (Number(v.reviewCount) || 0) === 0;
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
            isIntro: isIntroCard,
            record: Object.assign({}, v)
          });
        }
      });
    }

    if (includeMistakes) {
      Object.keys(state.mistakes).forEach(function (id) {
        var m = state.mistakes[id];
        if (!m || m.resolved) return;
        var due = m.dueDate || isoToLocalDateKey(m.nextReviewAt, today);
        if (due <= today) {
          var daysOverdue = Math.max(0, diffLocalDays(today, due));
          var interval = Math.max(1, m.intervalDays || 1);
          var overdueRatio = (daysOverdue + 1) / interval;
          var difficulty = 1.2 + (m.lapses || 0) * 0.4 + Math.min(5, m.wrongCount || 1) * 0.3 + (6 - Math.max(1, Math.min(5, m.box || 1))) * 0.25;
          var ageDays = Math.max(1, diffLocalDays(today, isoToLocalDateKey(m.updatedAt, today)));
          var ageFactor = 1 + Math.log(1 + ageDays) * 0.25;
          var priority = overdueRatio * difficulty * ageFactor * 1.15;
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

  function getDueMistakes(todayStr) {
    var today = dateKey(todayStr);
    var out = [];
    Object.keys(state.mistakes).forEach(function (k) {
      var m = state.mistakes[k];
      if (!m || m.resolved) return;
      var due = m.dueDate || isoToLocalDateKey(m.nextReviewAt, today);
      if (due <= today) out.push(Object.assign({}, m));
    });
    out.sort(function (a, b) {
      if (a.day !== b.day) return a.day - b.day;
      return String(a.id).localeCompare(String(b.id));
    });
    return out;
  }

  function getDueMistakeCount(todayStr) {
    var today = dateKey(todayStr);
    var n = 0;
    Object.keys(state.mistakes).forEach(function (k) {
      var m = state.mistakes[k];
      if (!m || m.resolved) return;
      var due = m.dueDate || isoToLocalDateKey(m.nextReviewAt, today);
      if (due <= today) n++;
    });
    return n;
  }

  function getDueVocab(todayStr) {
    var today = dateKey(todayStr);
    var out = [];
    Object.keys(state.vocabSrs).forEach(function (w) {
      var v = state.vocabSrs[w];
      if (!v || !isCoreVocabRecord(v) || !isSeenVocabRecord(v)) return;
      var due = v.dueDate || isoToLocalDateKey(v.nextReviewAt, today);
      if (due <= today) out.push(Object.assign({}, v));
    });
    out.sort(function (a, b) {
      if (a.dueDate !== b.dueDate) return String(a.dueDate || '').localeCompare(String(b.dueDate || ''));
      if (a.day !== b.day) return (a.day || 0) - (b.day || 0);
      return String(a.word || '').localeCompare(String(b.word || ''));
    });
    return out;
  }

  function getDueVocabCount(todayStr) {
    var today = dateKey(todayStr);
    var n = 0;
    Object.keys(state.vocabSrs).forEach(function (w) {
      var v = state.vocabSrs[w];
      if (!v || !isCoreVocabRecord(v) || !isSeenVocabRecord(v)) return;
      var due = v.dueDate || isoToLocalDateKey(v.nextReviewAt, today);
      if (due <= today) n++;
    });
    return n;
  }

  function getDueSummary(todayStr) {
    var today = dateKey(todayStr);
    var dueVocab = getDueVocabCount(today);
    var dueMistakes = getDueMistakeCount(today);
    return {
      dueVocab: dueVocab,
      dueMistakes: dueMistakes,
      totalDue: dueVocab + dueMistakes,
      unresolvedMistakes: getUnresolvedMistakeCount(),
      today: today
    };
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
        markLocalChange();
        broadcastUpdate();
        notify();
      }
      return { migrated: migrated, merged: merged, legacyKept: legacyKept };
    });
  }

  /* ==========================================================================
   * 11. v2 Tables API: Drafts, Study Logs, Settings & Annotations
   * ========================================================================== */
  function normalizeLessonSteps(raw) {
    var src = (raw && typeof raw === 'object') ? raw : {};
    return {
      vocab: !!src.vocab,
      grammar: !!src.grammar,
      dialogue: !!src.dialogue,
      practice: !!src.practice
    };
  }

  function getDraft(day, expectedContentVersion) {
    var d = parseInt(day, 10);
    if (!isIntInRange(d, 1, TOTAL_DAYS_MAX)) return null;
    var dr = state.drafts[d];
    if (!dr) return null;
    if (expectedContentVersion && dr.contentVersion && dr.contentVersion !== expectedContentVersion) {
      return null;
    }
    var out = {
      day: dr.day,
      contentVersion: dr.contentVersion,
      answers: Object.assign({}, dr.answers || {}),
      firstAttempt: Object.assign({}, dr.firstAttempt || {}),
      flags: Array.isArray(dr.flags) ? dr.flags.slice() : [],
      mode: dr.mode || 'guided',
      updatedAt: dr.updatedAt
    };
    if (dr.steps && typeof dr.steps === 'object') {
      out.steps = normalizeLessonSteps(dr.steps);
    }
    if (typeof dr.lastTab === 'string' && VALID_LESSON_STEPS.indexOf(dr.lastTab) !== -1) {
      out.lastTab = dr.lastTab;
    }
    if (typeof dr.practiceTotal === 'number' && isIntInRange(dr.practiceTotal, 1, 500)) {
      out.practiceTotal = dr.practiceTotal;
    }
    return out;
  }

  function saveDraft(day, draftData) {
    if (writeLocked) return Promise.resolve(null);
    var d = parseInt(day, 10);
    if (!isIntInRange(d, 1, TOTAL_DAYS_MAX) || !draftData || typeof draftData !== 'object') {
      return Promise.resolve(null);
    }
    var existingDraft = state.drafts[d];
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
    var mergedSteps = draftData.steps !== undefined
      ? normalizeLessonSteps(draftData.steps)
      : (existingDraft && existingDraft.steps ? normalizeLessonSteps(existingDraft.steps) : null);
    var mergedLastTab = draftData.lastTab !== undefined
      ? (VALID_LESSON_STEPS.indexOf(draftData.lastTab) !== -1 ? draftData.lastTab : '')
      : ((existingDraft && VALID_LESSON_STEPS.indexOf(existingDraft.lastTab) !== -1) ? existingDraft.lastTab : '');
    var mergedPracticeTotal = (typeof draftData.practiceTotal === 'number' && isIntInRange(draftData.practiceTotal, 1, 500))
      ? draftData.practiceTotal
      : ((existingDraft && typeof existingDraft.practiceTotal === 'number' && isIntInRange(existingDraft.practiceTotal, 1, 500)) ? existingDraft.practiceTotal : 0);

    var rec = {
      day: d,
      contentVersion: String(draftData.contentVersion || buildMeta.contentVersion || '4.0.0').slice(0, 32),
      answers: cleanAnswers,
      firstAttempt: cleanFirst,
      flags: cleanFlags,
      mode: draftData.mode === 'exam' ? 'exam' : 'guided',
      updatedAt: new Date().toISOString()
    };
    if (mergedSteps) rec.steps = mergedSteps;
    if (mergedLastTab) rec.lastTab = mergedLastTab;
    if (mergedPracticeTotal > 0) rec.practiceTotal = mergedPracticeTotal;
    state.drafts[d] = rec;
    if (!isReady) dirtyBeforeReady.drafts[d] = rec;

    // New v2 tables persist to IDB only after readyPromise resolves
    return readyPromise.then(function () {
      if (db && db.drafts && !writeLocked) {
        return db.drafts.put(rec).catch(handleWriteError).then(function () { return rec; });
      }
      return rec;
    });
  }

  function getLessonProgress(day, opts) {
    var d = parseInt(day, 10);
    var dr = isIntInRange(d, 1, TOTAL_DAYS_MAX) ? state.drafts[d] : null;
    var steps = normalizeLessonSteps(dr && dr.steps);
    var lastTab = (dr && typeof dr.lastTab === 'string' && VALID_LESSON_STEPS.indexOf(dr.lastTab) !== -1) ? dr.lastTab : '';
    var practiceAnswered = 0;
    if (dr && dr.answers && typeof dr.answers === 'object') {
      var aKeys = Object.keys(dr.answers);
      for (var i = 0; i < aKeys.length; i++) {
        if (String(dr.answers[aKeys[i]] || '').trim() !== '') practiceAnswered++;
      }
    }
    var optTotal = (opts && typeof opts.practiceTotal === 'number' && opts.practiceTotal > 0) ? Math.floor(opts.practiceTotal) : 0;
    var drTotal = (dr && typeof dr.practiceTotal === 'number' && dr.practiceTotal > 0) ? Math.floor(dr.practiceTotal) : 0;
    var practiceTotal = optTotal || drTotal || 0;
    var completedStepsCount = (steps.vocab ? 1 : 0) + (steps.grammar ? 1 : 0) + (steps.dialogue ? 1 : 0) + (steps.practice ? 1 : 0);
    var partialPractice = (!steps.practice && practiceAnswered > 0)
      ? Math.min(0.9, practiceAnswered / Math.max(1, practiceTotal || 20))
      : 0;
    var pct = Math.min(100, Math.max(0, Math.round(((completedStepsCount + partialPractice) / 4) * 100)));
    var hasProgress = !!(completedStepsCount > 0 || practiceAnswered > 0 || !!lastTab);

    return {
      day: isIntInRange(d, 1, TOTAL_DAYS_MAX) ? d : 0,
      steps: steps,
      lastTab: lastTab,
      practiceAnswered: practiceAnswered,
      practiceTotal: practiceTotal,
      completedStepsCount: completedStepsCount,
      pct: pct,
      hasProgress: hasProgress,
      updatedAt: (dr && dr.updatedAt) || ''
    };
  }

  function markLessonStep(day, stepName, opts) {
    var d = parseInt(day, 10);
    if (writeLocked || !isIntInRange(d, 1, TOTAL_DAYS_MAX)) {
      return getLessonProgress(d);
    }
    opts = (opts && typeof opts === 'object') ? opts : {};
    var prev = state.drafts[d];
    var steps = normalizeLessonSteps(prev && prev.steps);
    var validStep = typeof stepName === 'string' && VALID_LESSON_STEPS.indexOf(stepName) !== -1;
    var validLastTab = typeof opts.lastTab === 'string' && VALID_LESSON_STEPS.indexOf(opts.lastTab) !== -1;
    var validTotal = typeof opts.practiceTotal === 'number' && isIntInRange(opts.practiceTotal, 1, 500);

    if (!validStep && !validLastTab && !validTotal) {
      return getLessonProgress(d);
    }
    if (validStep) {
      steps[stepName] = opts.value !== undefined ? !!opts.value : true;
    }
    var nextLastTab = validLastTab
      ? opts.lastTab
      : ((prev && typeof prev.lastTab === 'string' && VALID_LESSON_STEPS.indexOf(prev.lastTab) !== -1) ? prev.lastTab : '');
    var nextTotal = validTotal
      ? Math.floor(opts.practiceTotal)
      : ((prev && typeof prev.practiceTotal === 'number' && isIntInRange(prev.practiceTotal, 1, 500)) ? prev.practiceTotal : 0);

    var nowIso = opts.today ? addDaysIso(0, dateKey(opts.today)) : new Date().toISOString();
    var rec = {
      day: d,
      contentVersion: String((prev && prev.contentVersion) || buildMeta.contentVersion || '4.0.0').slice(0, 32),
      answers: (prev && prev.answers && typeof prev.answers === 'object') ? Object.assign({}, prev.answers) : {},
      firstAttempt: (prev && prev.firstAttempt && typeof prev.firstAttempt === 'object') ? Object.assign({}, prev.firstAttempt) : {},
      flags: (prev && Array.isArray(prev.flags)) ? prev.flags.slice() : [],
      mode: (prev && prev.mode === 'exam') ? 'exam' : 'guided',
      steps: steps,
      updatedAt: nowIso
    };
    if (nextLastTab) rec.lastTab = nextLastTab;
    if (nextTotal > 0) rec.practiceTotal = nextTotal;

    state.drafts[d] = rec;
    if (!isReady) dirtyBeforeReady.drafts[d] = rec;

    // Draft step telemetry is strictly local-only (never triggers markLocalChange / cloud sync bloat)
    readyPromise.then(function () {
      if (db && db.drafts && !writeLocked) {
        db.drafts.put(rec).catch(handleWriteError);
      }
    });

    return getLessonProgress(d);
  }

  function clearDraft(day) {
    if (writeLocked) return Promise.resolve(false);
    var d = parseInt(day, 10);
    if (!isIntInRange(d, 1, TOTAL_DAYS_MAX)) return Promise.resolve(false);
    delete state.drafts[d];
    if (!isReady) dirtyBeforeReady.drafts[d] = null;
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
    } else if (!state.studyLogs[dk].minutesByDevice) {
      state.studyLogs[dk] = normalizeStudyLog(state.studyLogs[dk], dk);
    }
    return state.studyLogs[dk];
  }

  function persistStudyLog(log) {
    if (writeLocked || !log) return;
    recomputeStudyLogTotals(log);
    if (!isReady) dirtyBeforeReady.studyLogs[log.date] = JSON.parse(JSON.stringify(log));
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
    return JSON.parse(JSON.stringify(normalizeStudyLog(lg, dk)));
  }

  function getTodayStudyLog(todayStr) {
    var dk = dateKey(todayStr);
    return state.studyLogs[dk] ? JSON.parse(JSON.stringify(normalizeStudyLog(state.studyLogs[dk], dk))) : makeEmptyStudyLog(dk);
  }

  function getStudyLogs(daysBack) {
    var keys = Object.keys(state.studyLogs).sort();
    if (typeof daysBack === 'number' && daysBack > 0) {
      var cutoff = addLocalDays(dateKey(), -(daysBack - 1));
      keys = keys.filter(function (k) { return k >= cutoff; });
    }
    return keys.map(function (k) { return JSON.parse(JSON.stringify(normalizeStudyLog(state.studyLogs[k], k))); });
  }

  function getCumulativeStudyDays(logsMap) {
    var logs = (logsMap && typeof logsMap === 'object') ? logsMap : state.studyLogs;
    var count = 0;
    var keys = Object.keys(logs);
    for (var i = 0; i < keys.length; i++) {
      var dk = keys[i];
      var raw = logs[dk];
      if (!raw) continue;
      var lg = normalizeStudyLog(raw, dk);
      if ((lg.minutes || 0) > 0 || (lg.sessions || 0) > 0 || (lg.cardsReviewed || lg.reviewedCards || 0) > 0) {
        count++;
      }
    }
    return count;
  }

  function logStudyMinutes(minutesDelta, opts) {
    if (writeLocked) return null;
    var delta = Number(minutesDelta);
    if (!Number.isFinite(delta) || delta <= 0) return null;
    delta = Math.min(180, delta);
    var todayStr = dateKey(opts && opts.today);
    var log = getOrCreateStudyLog(todayStr);
    var devId = getDeviceId();
    log.minutesByDevice[devId] = Math.min(1440, Math.round(((log.minutesByDevice[devId] || 0) + delta) * 10) / 10);
    if (opts && opts.sessionComplete) {
      log.sessionsByDevice[devId] = Math.min(500, (log.sessionsByDevice[devId] || 0) + 1);
    }
    recomputeStudyLogTotals(log);
    persistStudyLog(log);
    markLocalChange();

    // Humane streak: logging >= 10 minutes OR completing a session counts for today's streak!
    if (log.minutes >= 10 || (opts && opts.sessionComplete)) {
      syncProfileStreakCacheFromLogs(todayStr);
      if (!isReady) dirtyBeforeReady.profileFields.streak = true;
      persistProfile();
    } else {
      broadcastUpdate();
      notify();
    }
    return JSON.parse(JSON.stringify(log));
  }

  function logReviewedCards(count, todayStr) {
    if (writeLocked) return null;
    var n = Math.max(0, parseInt(count, 10) || 0);
    if (!n) return null;
    var dk = dateKey(todayStr);
    var log = getOrCreateStudyLog(dk);
    var devId = getDeviceId();
    log.cardsByDevice[devId] = Math.min(5000, (log.cardsByDevice[devId] || 0) + n);
    recomputeStudyLogTotals(log);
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

  /* ==========================================================================
   * 11B. Dashboard v6 Telemetry & Deterministic 5-State Study Flow Machine
   * ========================================================================== */
  function getVocabBoxDistribution() {
    var counts = [0, 0, 0, 0, 0];
    var totalTracked = 0;
    var masteredCount = 0;
    var keys = Object.keys(state.vocabSrs);
    for (var i = 0; i < keys.length; i++) {
      var v = state.vocabSrs[keys[i]];
      if (!v || !isCoreVocabRecord(v) || !isSeenVocabRecord(v)) continue;
      var boxIdx = Math.max(1, Math.min(5, parseInt(v.box, 10) || 1)) - 1;
      counts[boxIdx]++;
      totalTracked++;
      if (v.mastered) masteredCount++;
    }
    return {
      counts: counts,
      totalTracked: totalTracked,
      masteredCount: masteredCount
    };
  }

  function getVocabByBox(boxNum) {
    var target = Math.max(1, Math.min(5, parseInt(boxNum, 10) || 1));
    var list = [];
    var keys = Object.keys(state.vocabSrs);
    for (var i = 0; i < keys.length; i++) {
      var v = state.vocabSrs[keys[i]];
      if (!v || !isCoreVocabRecord(v) || !isSeenVocabRecord(v)) continue;
      var b = Math.max(1, Math.min(5, parseInt(v.box, 10) || 1));
      if (b === target) {
        list.push({
          word: v.word || keys[i],
          vi: v.vi || '',
          day: v.day || 0,
          box: b,
          dueDate: v.dueDate || '',
          intervalDays: v.intervalDays || 0,
          mastered: !!v.mastered
        });
      }
    }
    list.sort(function (a, b) {
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
        return a.dueDate < b.dueDate ? -1 : 1;
      }
      return String(a.word).localeCompare(String(b.word));
    });
    return list;
  }

  function getWeeklyCadence(todayStr) {
    var today = dateKey(todayStr);
    var parts = today.split('-');
    var dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 12, 0, 0, 0);
    var dow = dt.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    var diffToMon = (dow === 0) ? -6 : (1 - dow);
    var mondayIso = addLocalDays(today, diffToMon);
    var labels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
    var goalMin = Number(state.settings.dailyGoalMinutes) || DEFAULT_SETTINGS.dailyGoalMinutes || 20;
    var out = [];

    for (var i = 0; i < 7; i++) {
      var iso = addLocalDays(mondayIso, i);
      var rawLog = state.studyLogs[iso];
      var log = rawLog ? normalizeStudyLog(rawLog, iso) : null;
      var minutes = log ? (log.minutes || 0) : 0;
      var cards = log ? (log.cardsReviewed || log.reviewedCards || 0) : 0;
      var sessions = log ? (log.sessions || 0) : 0;
      out.push({
        iso: iso,
        label: labels[i],
        minutes: minutes,
        cards: cards,
        sessions: sessions,
        isToday: iso === today,
        isFuture: iso > today,
        active: minutes > 0 || cards > 0 || sessions > 0,
        goalMet: minutes >= goalMin
      });
    }
    return out;
  }

  function synthDaySummary(dayNum) {
    var d = Math.max(1, Math.min(TOTAL_DAYS_MAX, parseInt(dayNum, 10) || 1));
    var st = stageForDay(d);
    return {
      day: d,
      stage: st,
      cefr: VALID_CEFR[st - 1] || 'A1',
      isExam: (d % 10 === 9),
      isPractice: (d % 2 === 0)
    };
  }

  function getWarmupDoneDate() {
    var v = state.settings.warmupDoneDate;
    return (typeof v === 'string' && DATE_KEY_RE.test(v)) ? v : '';
  }

  function isWarmupDoneToday(todayStr) {
    return getWarmupDoneDate() === dateKey(todayStr);
  }

  function markWarmupDone(todayStr) {
    return setSetting('warmupDoneDate', dateKey(todayStr));
  }

  function resolveTodayState(daysArr, stagesArr, todayStr) {
    if (typeof stagesArr === 'string' && todayStr === undefined) {
      todayStr = stagesArr;
      stagesArr = null;
    }
    var today = dateKey(todayStr);
    var days = Array.isArray(daysArr) ? daysArr : [];
    var dayByNum = {};
    for (var i = 0; i < days.length; i++) {
      if (days[i] && days[i].day) dayByNum[days[i].day] = days[i];
    }

    function getDayObj(num) {
      return dayByNum[num] || synthDaySummary(num);
    }

    var completedDays = getCompletedDays();
    var doneSet = {};
    for (var ci = 0; ci < completedDays.length; ci++) {
      doneSet[completedDays[ci]] = true;
    }
    var skippedStages = getSkippedStages();
    var skippedCount = Object.keys(skippedStages).length;
    var lastDay = getLastDay();

    function isStagePassed(st) {
      return !!(skippedStages[st] && skippedStages[st].passed);
    }

    function pickNextIncomplete() {
      if (days.length) {
        if (lastDay) {
          var lastObj = dayByNum[lastDay];
          if (lastObj && !doneSet[lastDay] && !isStagePassed(lastObj.stage)) return lastObj;
        }
        for (var a = 0; a < days.length; a++) {
          if (!doneSet[days[a].day] && !isStagePassed(days[a].stage)) return days[a];
        }
        for (var b = 0; b < days.length; b++) {
          if (!doneSet[days[b].day]) return days[b];
        }
        return days[Math.max(0, Math.min(days.length - 1, (lastDay || 1) - 1))];
      }
      if (lastDay && !doneSet[lastDay] && !isStagePassed(stageForDay(lastDay))) {
        return getDayObj(lastDay);
      }
      for (var dNum = 1; dNum <= TOTAL_DAYS_MAX; dNum++) {
        if (!doneSet[dNum] && !isStagePassed(stageForDay(dNum))) return getDayObj(dNum);
      }
      for (var dNum2 = 1; dNum2 <= TOTAL_DAYS_MAX; dNum2++) {
        if (!doneSet[dNum2]) return getDayObj(dNum2);
      }
      return getDayObj(lastDay || 1);
    }

    var hasAnyDraftProgress = false;
    var draftKeys = Object.keys(state.drafts);
    for (var dk = 0; dk < draftKeys.length; dk++) {
      if (getLessonProgress(parseInt(draftKeys[dk], 10)).hasProgress) {
        hasAnyDraftProgress = true;
        break;
      }
    }

    var vocabCount = Object.keys(state.vocabSrs).length;
    var dueSummary = getDueSummary(today);
    var streakInfo = getStreakInfo(today);

    // Compute lapsedDays since last recorded active study log
    var lastStudyDate = null;
    var logKeys = Object.keys(state.studyLogs).sort();
    for (var li = logKeys.length - 1; li >= 0; li--) {
      var lk = logKeys[li];
      if (lk <= today) {
        var lg = normalizeStudyLog(state.studyLogs[lk], lk);
        if (lg.minutes > 0 || lg.sessions > 0 || lg.cardsReviewed > 0) {
          lastStudyDate = lk;
          break;
        }
      }
    }
    if (!lastStudyDate && streakInfo.lastActiveDate && streakInfo.lastActiveDate <= today) {
      lastStudyDate = streakInfo.lastActiveDate;
    }
    var lapsedDays = lastStudyDate ? Math.max(0, diffLocalDays(today, lastStudyDate)) : 0;

    // Check highest day completed today (first pass local calendar date === today)
    var completedTodayDay = null;
    var completedTodayRec = null;
    var scoreKeys = Object.keys(state.dayScores);
    for (var si = 0; si < scoreKeys.length; si++) {
      var sc = state.dayScores[scoreKeys[si]];
      if (!sc || !sc.completed) continue;
      var matchesToday = (sc.completedDate && sc.completedDate === today) ||
        (sc.completedAt && isoToLocalDateKey(sc.completedAt, '') === today);
      if (matchesToday && (completedTodayDay === null || sc.day > completedTodayDay)) {
        completedTodayDay = sc.day;
        completedTodayRec = sc;
      }
    }

    var targetDayObj = pickNextIncomplete();
    var targetProgress = getLessonProgress(targetDayObj.day, { practiceTotal: targetDayObj.questionCount || 0 });

    // Precedence 1: NEW
    var resolvedState = 'READY';
    var activeDayObj = targetDayObj;
    var activeProgress = targetProgress;

    if (completedDays.length === 0 && !hasAnyDraftProgress && vocabCount === 0 && skippedCount === 0) {
      resolvedState = 'NEW';
      activeDayObj = getDayObj(1);
      activeProgress = getLessonProgress(1, { practiceTotal: activeDayObj.questionCount || 0 });
    } else {
      // Precedence 2: DONE_TODAY (unless the next incomplete day already has draft progress started today/after completion)
      var nextStartedToday = false;
      if (completedTodayDay !== null && targetDayObj && targetDayObj.day !== completedTodayDay && targetProgress.hasProgress) {
        var draftDate = targetProgress.updatedAt ? isoToLocalDateKey(targetProgress.updatedAt, '') : '';
        var compAt = (completedTodayRec && completedTodayRec.completedAt) || '';
        if (draftDate === today || !draftDate || (compAt && targetProgress.updatedAt >= compAt)) {
          nextStartedToday = true;
        }
      }

      if (completedTodayDay !== null && !nextStartedToday) {
        resolvedState = 'DONE_TODAY';
        activeDayObj = getDayObj(completedTodayDay);
        activeProgress = getLessonProgress(completedTodayDay, { practiceTotal: activeDayObj.questionCount || 0 });
      } else if (targetProgress.hasProgress) {
        // Precedence 3: RESUME (never interrupted by WARMUP)
        resolvedState = 'RESUME';
        activeDayObj = targetDayObj;
        activeProgress = targetProgress;
      } else if (dueSummary.totalDue >= WARMUP_MIN_DUE && !isWarmupDoneToday(today)) {
        // Precedence 4: WARMUP (Opus P0-7: only when due >= WARMUP_MIN_DUE and not already done today)
        resolvedState = 'WARMUP';
        activeDayObj = targetDayObj;
        activeProgress = targetProgress;
      } else {
        // Precedence 5: READY
        resolvedState = 'READY';
        activeDayObj = targetDayObj;
        activeProgress = targetProgress;
      }
    }

    var activeStage = (activeDayObj && activeDayObj.stage) || stageForDay((activeDayObj && activeDayObj.day) || 1);
    var stageRange = STAGE_RANGES[activeStage] || [1, 14];
    var stageJustCompleted = !!(resolvedState === 'DONE_TODAY' && completedTodayDay === stageRange[1]);

    return {
      state: resolvedState,
      day: activeDayObj,
      nextDay: targetDayObj,
      completedTodayDay: completedTodayDay,
      progress: activeProgress,
      dueSummary: dueSummary,
      warmupCap: WARMUP_CAP,
      warmupMinDue: WARMUP_MIN_DUE,
      lapsedDays: lapsedDays,
      flags: {
        isExam: !!(activeDayObj && activeDayObj.isExam),
        isPractice: !!(activeDayObj && activeDayObj.isPractice),
        warmupDoneToday: isWarmupDoneToday(today),
        lapsed: lapsedDays >= 2,
        lapsedDays: lapsedDays,
        freezes: streakInfo.freezes || 0,
        protectedByFreeze: !!streakInfo.protectedByFreeze,
        stageJustCompleted: stageJustCompleted
      }
    };
  }

  // Settings
  function getSettings() {
    var out = Object.assign({}, DEFAULT_SETTINGS, state.settings);
    out.mediaPrefs = Object.assign({}, isPlainSafeObject(out.mediaPrefs) ? out.mediaPrefs : {});
    return out;
  }

  function getSetting(key) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_SETTINGS_KEYS, key)) return undefined;
    var val = state.settings[key] !== undefined ? state.settings[key] : DEFAULT_SETTINGS[key];
    if (key === 'mediaPrefs') return Object.assign({}, isPlainSafeObject(val) ? val : {});
    return val;
  }

  function setSetting(key, value) {
    if (writeLocked) return { ok: false, locked: true };
    var check = validateSettingEntry(key, value);
    if (!check.ok) return { ok: false, error: 'Giá trị cài đặt không hợp lệ.' };
    state.settings[key] = check.value;
    var hlc = nextHlc();
    state.settingsHlc[key] = hlc;
    if (key === 'fontSize') {
      lsSetStr(KEYS.fontSize, check.value);
      applyDomFontSize(check.value);
    }
    var row = { key: key, value: check.value, hlc: hlc, updatedAt: new Date().toISOString() };
    if (!isReady) dirtyBeforeReady.settings[key] = row;
    readyPromise.then(function () {
      if (db && db.settings && !writeLocked) {
        db.settings.put(row).catch(handleWriteError);
      }
    });
    if (key !== 'lastBackupPromptDate' && key !== 'warmupDoneDate') markLocalChange();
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
    var hlc = nextHlc();
    var syncRelevant = false;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var check = validateSettingEntry(k, patch[k]);
      if (!check.ok) return { ok: false, error: 'Cài đặt "' + k + '" không hợp lệ.' };
      state.settings[k] = check.value;
      state.settingsHlc[k] = hlc;
      if (k === 'fontSize') {
        lsSetStr(KEYS.fontSize, check.value);
        applyDomFontSize(check.value);
      }
      if (k !== 'lastBackupPromptDate' && k !== 'warmupDoneDate') syncRelevant = true;
      var row = { key: k, value: check.value, hlc: hlc, updatedAt: nowIso };
      if (!isReady) dirtyBeforeReady.settings[k] = row;
      rows.push(row);
    }
    if (rows.length) {
      readyPromise.then(function () {
        if (db && db.settings && !writeLocked) {
          db.settings.bulkPut(rows).catch(handleWriteError);
        }
      });
      if (syncRelevant) markLocalChange();
      broadcastUpdate();
      notify();
    }
    return { ok: true, settings: getSettings() };
  }

  // Migrated mediaPrefs helpers (backed by settings.mediaPrefs, graceful fallback when custom blob missing on device)
  function getMediaPrefs() {
    var raw = isPlainSafeObject(state.settings.mediaPrefs) ? state.settings.mediaPrefs : {};
    return Object.assign({}, raw);
  }

  function getMediaPref(vid, opts) {
    var cleanVid = String(vid == null ? '' : vid).trim();
    if (!cleanVid || isForbiddenKey(cleanVid)) return null;
    var prefs = isPlainSafeObject(state.settings.mediaPrefs) ? state.settings.mediaPrefs : {};
    var pref = prefs[cleanVid] || null;
    if (pref === 'custom' && (!opts || opts.fallbackIfMissing !== false)) {
      if (!state.customMedia[cleanVid]) return null;
    }
    return pref;
  }

  function setMediaPref(vid, mode) {
    if (writeLocked) return { ok: false, locked: true };
    var cleanVid = String(vid == null ? '' : vid).trim();
    if (!isSafeString(cleanVid, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(cleanVid) || isForbiddenKey(cleanVid)) {
      return { ok: false, error: 'Mã từ vựng (vid) không hợp lệ.' };
    }
    var nextPrefs = getMediaPrefs();
    if (mode === null || mode === undefined || mode === '' || mode === 'default') {
      delete nextPrefs[cleanVid];
    } else {
      if (typeof mode !== 'string' || !Object.prototype.hasOwnProperty.call(VALID_MEDIA_PREFS, mode)) {
        return { ok: false, error: 'Chế độ hiển thị ảnh không hợp lệ.' };
      }
      nextPrefs[cleanVid] = mode;
    }
    return setSetting('mediaPrefs', nextPrefs);
  }

  function deleteMediaPref(vid) {
    return setMediaPref(vid, null);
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
      var delHlc = nextHlc();
      delete state.annotations[id];
      if (!isReady) dirtyBeforeReady.annotations[id] = null;
      recordTombstone('annotations', id, delHlc);
      readyPromise.then(function () {
        if (db && db.annotations && !writeLocked) {
          db.annotations.delete(id).catch(handleWriteError);
        }
      });
      markLocalChange();
      broadcastUpdate();
      notify();
      return { ok: true, deleted: true, annotation: null };
    }

    var hlc = nextHlc();
    var rec = {
      id: id,
      kind: kind,
      refId: cleanRef,
      bookmarked: nextBookmarked,
      note: cleanNote,
      hlc: hlc,
      deviceId: getDeviceId(),
      updatedAt: new Date().toISOString()
    };
    state.annotations[id] = rec;
    if (!isReady) dirtyBeforeReady.annotations[id] = rec;
    clearTombstone('annotations', id);
    readyPromise.then(function () {
      if (db && db.annotations && !writeLocked) {
        db.annotations.put(rec).catch(handleWriteError);
      }
    });
    markLocalChange();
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

  // v3 Custom Vocab Media (Offline Memory Anchors, validated raster data:image/ <= 80KB, blocks SVG XSS)
  function validateCustomVocabImageInput(vid, dataUrl, label) {
    var cleanVid = String(vid == null ? '' : vid).trim();
    if (!isSafeString(cleanVid, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(cleanVid) || isForbiddenKey(cleanVid)) {
      return { ok: false, error: 'Mã từ vựng (vid) không hợp lệ.' };
    }
    if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/') !== 0) {
      return { ok: false, error: 'Ảnh phải có định dạng data:image/ hợp lệ.' };
    }
    if (!CUSTOM_IMAGE_DATA_URL_RE.test(dataUrl)) {
      return { ok: false, error: 'Chỉ hỗ trợ ảnh raster base64 (WebP, JPEG, PNG, GIF, AVIF; không hỗ trợ SVG).' };
    }
    if (utf8ByteLength(dataUrl) > MAX_CUSTOM_MEDIA_BYTES) {
      return { ok: false, error: 'Dung lượng ảnh vượt quá giới hạn tối đa 80KB.' };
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
    var earlyRec = {
      vid: checked.vid,
      dataUrl: checked.dataUrl,
      label: checked.label,
      updatedAt: new Date().toISOString()
    };
    if (!isReady) {
      state.customMedia[checked.vid] = earlyRec;
      dirtyBeforeReady.customMedia[checked.vid] = earlyRec;
    }
    return readyPromise.then(function () {
      if (writeLocked) {
        return Promise.reject(new Error(dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.'));
      }
      var rec = {
        vid: checked.vid,
        dataUrl: checked.dataUrl,
        label: checked.label,
        updatedAt: earlyRec.updatedAt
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
    if (!isReady) {
      delete state.customMedia[cleanVid];
      dirtyBeforeReady.customMedia[cleanVid] = null;
    }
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
   * 12. .json Backup v2 Export / Import (v1 & v2) / Clear All Tables
   * ========================================================================== */
  function snapshotInMemoryState() {
    return {
      profile: JSON.parse(JSON.stringify(state.profile)),
      dayScores: JSON.parse(JSON.stringify(state.dayScores)),
      vocabSrs: JSON.parse(JSON.stringify(state.vocabSrs)),
      mistakes: JSON.parse(JSON.stringify(state.mistakes)),
      drafts: JSON.parse(JSON.stringify(state.drafts)),
      studyLogs: JSON.parse(JSON.stringify(state.studyLogs)),
      settings: JSON.parse(JSON.stringify(state.settings)),
      settingsHlc: JSON.parse(JSON.stringify(state.settingsHlc)),
      annotations: JSON.parse(JSON.stringify(state.annotations)),
      customMedia: JSON.parse(JSON.stringify(state.customMedia)),
      tombstones: JSON.parse(JSON.stringify(state.tombstones)),
      syncMeta: JSON.parse(JSON.stringify(state.syncMeta))
    };
  }

  function restoreInMemoryState(snap) {
    if (!snap) return;
    state.profile = snap.profile;
    state.dayScores = snap.dayScores;
    state.vocabSrs = snap.vocabSrs;
    state.mistakes = snap.mistakes;
    state.drafts = snap.drafts;
    state.studyLogs = snap.studyLogs;
    state.settings = snap.settings;
    state.settingsHlc = snap.settingsHlc;
    state.annotations = snap.annotations;
    state.customMedia = snap.customMedia;
    state.tombstones = snap.tombstones;
    state.syncMeta = snap.syncMeta;
    applyDomFontSize(state.settings.fontSize || DEFAULT_SETTINGS.fontSize);
    writeLightweightPaintKeys();
  }

  function persistFullStateToDexie(inst, opts) {
    opts = opts || {};
    var nowIso = new Date().toISOString();
    var scoreRows = Object.keys(state.dayScores).map(function (k) { return state.dayScores[k]; });
    var vocabRows = Object.keys(state.vocabSrs).map(function (k) { return state.vocabSrs[k]; });
    var mistakeRows = Object.keys(state.mistakes).map(function (k) { return state.mistakes[k]; });
    var draftRows = Object.keys(state.drafts).map(function (k) { return state.drafts[k]; });
    var logRows = Object.keys(state.studyLogs).map(function (k) { return state.studyLogs[k]; });
    var annRows = Object.keys(state.annotations).map(function (k) { return state.annotations[k]; });
    var mediaRows = Object.keys(state.customMedia).map(function (k) { return state.customMedia[k]; });
    var tombRows = Object.keys(state.tombstones).map(function (k) { return state.tombstones[k]; });
    var setRows = Object.keys(ALLOWED_SETTINGS_KEYS).map(function (k) {
      return {
        key: k,
        value: state.settings[k] !== undefined ? state.settings[k] : DEFAULT_SETTINGS[k],
        hlc: state.settingsHlc[k] || 0,
        updatedAt: nowIso
      };
    });
    var metaRows = Object.keys(ALLOWED_SYNC_META_KEYS).map(function (k) {
      return { key: k, value: state.syncMeta[k] };
    });

    return runTx(inst, function () {
      inst.profile.clear();
      inst.dayScores.clear();
      inst.vocabSrs.clear();
      inst.mistakes.clear();
      inst.profile.put(state.profile);
      if (scoreRows.length) inst.dayScores.bulkPut(scoreRows);
      if (vocabRows.length) inst.vocabSrs.bulkPut(vocabRows);
      if (mistakeRows.length) inst.mistakes.bulkPut(mistakeRows);
      if (!opts.skipDrafts && inst.drafts) {
        inst.drafts.clear();
        if (draftRows.length) inst.drafts.bulkPut(draftRows);
      }
      if (!opts.skipExtended) {
        if (inst.studyLogs) {
          inst.studyLogs.clear();
          if (logRows.length) inst.studyLogs.bulkPut(logRows);
        }
        if (inst.settings) {
          inst.settings.clear();
          if (setRows.length) inst.settings.bulkPut(setRows);
        }
        if (inst.annotations) {
          inst.annotations.clear();
          if (annRows.length) inst.annotations.bulkPut(annRows);
        }
      }
      if (!opts.skipCustomMedia && inst.customMedia) {
        inst.customMedia.clear();
        if (mediaRows.length) inst.customMedia.bulkPut(mediaRows);
      }
      if (inst.tombstones) {
        inst.tombstones.clear();
        if (tombRows.length) inst.tombstones.bulkPut(tombRows);
      }
      if (inst.syncMeta) {
        inst.syncMeta.clear();
        if (metaRows.length) inst.syncMeta.bulkPut(metaRows);
      }
    });
  }

  function buildBackupObject(metaOpts) {
    metaOpts = metaOpts || {};
    var includeMedia = !!metaOpts.includeMedia;
    var nowIso = new Date().toISOString();
    var scoreRows = Object.keys(state.dayScores)
      .map(function (k) { return state.dayScores[k]; })
      .sort(function (a, b) { return a.day - b.day; })
      .map(function (r) {
        var row = {
          day: r.day,
          score: r.score,
          total: r.total,
          pct: r.pct,
          completed: !!r.completed,
          updatedAt: r.updatedAt || nowIso
        };
        if (r.firstAttemptAt) row.firstAttemptAt = r.firstAttemptAt;
        if (typeof r.firstAttemptScore === 'number') row.firstAttemptScore = r.firstAttemptScore;
        if (typeof r.firstAttemptTotal === 'number') row.firstAttemptTotal = r.firstAttemptTotal;
        if (r.completedAt) row.completedAt = r.completedAt;
        if (r.completedDate) row.completedDate = r.completedDate;
        return row;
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
          intervalDays: typeof v.intervalDays === 'number' ? v.intervalDays : 1,
          lapses: v.lapses || 0,
          reviewCount: v.reviewCount || 0,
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
        intervalDays: typeof m.intervalDays === 'number' ? m.intervalDays : 1,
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
    var streakInfo = getStreakInfo();

    var obj = {
      app: 'english-learning-app',
      schemaVersion: 2,
      appBuildId: metaOpts.appBuildId || buildMeta.appBuildId || '',
      contentVersion: metaOpts.contentVersion || buildMeta.contentVersion || '4.0.0',
      exportedAt: nowIso,
      profile: {
        name: state.profile.name || '',
        theme: state.profile.theme === 'dark' ? 'dark' : 'light',
        streak: {
          count: streakInfo.count || 0,
          last: streakInfo.last || null,
          freezes: streakInfo.freezes || 0,
          lastFreezeMilestone: (state.profile.streak && state.profile.streak.lastFreezeMilestone) || 0,
          lastFreezeUsedDate: streakInfo.lastFreezeUsedDate || null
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
      annotations: annotationRows
    };
    if (includeMedia) {
      obj.customMedia = getCustomMediaRows();
    }
    return obj;
  }

  function exportBackupToFile(opts) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
      return false;
    }
    var payload = buildBackupObject(opts || { includeMedia: false });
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
    opts = opts || {};
    var clean = checked.data;
    var isV1 = checked.schemaVersion === 1;
    var keepExtended = isV1 && (opts.keepExtendedOnV1Import !== false);
    var prevSnap = snapshotInMemoryState();

    if (opts.mode === 'merge') {
      // Merge semantics: preserve existing data and merge backup records cleanly
      var importHlc = nextHlc();
      var importDev = 'backup';
      if (clean.profile.name && !state.profile.name) {
        state.profile.name = clean.profile.name;
        state.profile.nameHlc = importHlc;
      }
      state.profile.lastDay = Math.max(state.profile.lastDay || 0, clean.profile.lastDay || 0);
      Object.keys(clean.profile.skippedStages || {}).forEach(function (sk) {
        var cur = state.profile.skippedStages[sk];
        var inc = clean.profile.skippedStages[sk];
        if (!cur || (inc && inc.pct > cur.pct)) state.profile.skippedStages[sk] = inc;
      });
      (clean.dayScores || []).forEach(function (ds) {
        state.dayScores[ds.day] = mergeSingleDayScore(state.dayScores[ds.day], ds);
      });
      (clean.vocabSrs || []).forEach(function (vs) {
        var incV = Object.assign({ hlc: vs.hlc || Date.parse(vs.updatedAt || '') || importHlc, deviceId: vs.deviceId || importDev }, vs);
        var curV = state.vocabSrs[vs.word];
        state.vocabSrs[vs.word] = curV ? (compareVocabLww(incV, curV) > 0 ? incV : curV) : incV;
      });
      (clean.mistakes || []).forEach(function (mk) {
        var incM = Object.assign({ hlc: mk.hlc || Date.parse(mk.updatedAt || '') || importHlc, deviceId: mk.deviceId || importDev }, mk);
        state.mistakes[mk.id] = mergeSingleMistake(state.mistakes[mk.id], incM);
      });
      if (!keepExtended) {
        (clean.studyLogs || []).forEach(function (lg) {
          var normLg = normalizeStudyLog(lg, lg.date);
          state.studyLogs[lg.date] = state.studyLogs[lg.date] ? mergeSingleStudyLog(state.studyLogs[lg.date], normLg) : normLg;
        });
        (clean.annotations || []).forEach(function (an) {
          var curA = state.annotations[an.id];
          if (!curA || (an.hlc || Date.parse(an.updatedAt || '') || 0) >= (curA.hlc || Date.parse(curA.updatedAt || '') || 0)) {
            state.annotations[an.id] = an;
          }
        });
        if (checked.hasCustomMedia && Array.isArray(clean.customMedia)) {
          clean.customMedia.forEach(function (cm) {
            if (!state.customMedia[cm.vid]) state.customMedia[cm.vid] = cm;
          });
        }
      }
      if (Object.keys(state.studyLogs).length > 0) syncProfileStreakCacheFromLogs(dateKey());
    } else {
      if (!isReady) {
        dirtyBeforeReady = makeEmptyDirtyBeforeReady();
        dirtyBeforeReady.replacedAll = true;
      }
      var nextDrafts = keepExtended ? getAllDrafts() : clean.drafts;
      var nextLogs = keepExtended ? getStudyLogs() : clean.studyLogs;
      var nextSettings = keepExtended
        ? Object.keys(ALLOWED_SETTINGS_KEYS).map(function (k) { return { key: k, value: state.settings[k], hlc: state.settingsHlc[k] || 0, updatedAt: new Date().toISOString() }; })
        : clean.settings;
      var nextAnnotations = keepExtended ? getAnnotations() : clean.annotations;
      var preserveCustomMedia = keepExtended || (!isV1 && !checked.hasCustomMedia);
      var nextCustomMedia = preserveCustomMedia ? getCustomMediaRows() : (clean.customMedia || []);

      hydrateStateFromTables(
        clean.profile, clean.dayScores, clean.vocabSrs, clean.mistakes,
        nextDrafts, nextLogs, nextSettings, nextAnnotations, nextCustomMedia
      );
      if (opts.bumpResetEpoch) {
        state.syncMeta.resetEpoch = (Number(state.syncMeta.resetEpoch) || 0) + 1;
        state.tombstones = {};
      }
    }

    var nextSeq = (Number(state.syncMeta.changeSeq) || 0) + 1;
    state.syncMeta.changeSeq = nextSeq;
    state.syncMeta.qidRevs = {};
    if (latestQidRevisionsMap) {
      reconcileQidRevisions(latestQidRevisionsMap);
    }
    writeLightweightPaintKeys();
    lsSetStr(KEYS.migrated, state.profile.migratedAt || new Date().toISOString());

    var persistPromise = Promise.resolve();
    if (db) {
      persistPromise = persistFullStateToDexie(db, {
        skipExtended: keepExtended && opts.mode !== 'merge',
        skipDrafts: keepExtended && opts.mode !== 'merge',
        skipCustomMedia: (keepExtended || (!isV1 && !checked.hasCustomMedia)) && opts.mode !== 'merge'
      });
    }
    return persistPromise.then(function () {
      emitLocalChange();
      broadcastUpdate();
      notify();
      return { ok: true, schemaVersion: checked.schemaVersion, resetEpoch: state.syncMeta.resetEpoch, stats: getStats() };
    }).catch(function (err) {
      restoreInMemoryState(prevSnap);
      handleWriteError(err);
      notify();
      return {
        ok: false,
        code: (err && err.name) || 'IDBError',
        error: 'Không thể lưu bản sao lưu vào IndexedDB' + (err && err.message ? ' (' + err.message + ')' : '.')
      };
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

  function clearAllData(opts) {
    if (writeLocked) {
      return Promise.resolve({ ok: false, locked: true, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' });
    }
    opts = opts || {};
    var prevSnap = snapshotInMemoryState();
    var keepTheme = state.profile.theme === 'dark' ? 'dark' : 'light';
    var nowIso = new Date().toISOString();
    if (!isReady) {
      dirtyBeforeReady = makeEmptyDirtyBeforeReady();
      dirtyBeforeReady.replacedAll = true;
    }
    state.profile = {
      id: 'main',
      name: '',
      theme: keepTheme,
      streak: { count: 0, best: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null },
      lastDay: 0,
      syncUrl: '',
      skippedStages: {},
      nameHlc: 0,
      themeHlc: 0,
      migratedAt: nowIso,
      updatedAt: nowIso
    };
    state.dayScores = {};
    state.vocabSrs = {};
    state.mistakes = {};
    state.drafts = {};
    state.studyLogs = {};
    state.settings = Object.assign({}, DEFAULT_SETTINGS, { mediaPrefs: {} });
    state.settingsHlc = {};
    state.annotations = {};
    state.customMedia = {};
    state.tombstones = {};
    if (opts.clearSyncMeta) {
      var preservedDev = state.syncMeta.deviceId || generateDeviceId();
      var preservedOffset = state.syncMeta.clockOffset || 0;
      state.syncMeta = makeDefaultSyncMeta();
      state.syncMeta.deviceId = preservedDev;
      state.syncMeta.clockOffset = preservedOffset;
    }
    applyDomFontSize(DEFAULT_SETTINGS.fontSize);

    var p = Promise.resolve();
    if (db) {
      p = persistFullStateToDexie(db, {});
    }
    return p.then(function () {
      Object.keys(KEYS).forEach(function (k) { lsRemove(KEYS[k]); });
      lsSetStr(KEYS.theme, keepTheme);
      lsSetStr(KEYS.fontSize, DEFAULT_SETTINGS.fontSize);
      lsSetStr(KEYS.migrated, nowIso);
      if (db) lsSetStr(KEYS.idbActive, '1');
      broadcastUpdate();
      notify();
      return { ok: true };
    }).catch(function (err) {
      restoreInMemoryState(prevSnap);
      handleWriteError(err);
      notify();
      return {
        ok: false,
        code: (err && err.name) || 'IDBError',
        error: 'Không thể xoá dữ liệu trong IndexedDB' + (err && err.message ? ' (' + err.message + ')' : '.')
      };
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
      return Promise.resolve({ ok: false, skipped: true, message: 'Chưa cấu hình Google Sheets. Dữ liệu đang lưu an toàn 100% offline trên máy.' });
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

  /* ==========================================================================
   * 14. HLC Offline-First 2-Way Sync Envelope Engine (Schema v3) & Ownership
   * ========================================================================== */
  var knownCurriculumQids = null; // qid -> { day, cefr, part, prompt, answer, hint, options? }

  function registerCurriculumQids(qidsOrList) {
    if (!knownCurriculumQids) knownCurriculumQids = {};
    if (Array.isArray(qidsOrList)) {
      for (var i = 0; i < qidsOrList.length; i++) {
        var item = qidsOrList[i];
        if (typeof item === 'string' && item) {
          knownCurriculumQids[item] = true;
        } else if (item && typeof item === 'object' && item.qid) {
          knownCurriculumQids[item.qid] = item;
        }
      }
    } else if (qidsOrList && typeof qidsOrList === 'object') {
      var keys = Object.keys(qidsOrList);
      for (var k = 0; k < keys.length; k++) {
        if (!isForbiddenKey(keys[k])) knownCurriculumQids[keys[k]] = qidsOrList[keys[k]];
      }
    }
  }

  function ensureCurriculumQidsFromGlobal() {
    if (knownCurriculumQids) return;
    var cur = root && root.ENGLISH_CURRICULUM;
    var days = (cur && cur.days) || [];
    if (!days.length) return;
    knownCurriculumQids = {};
    var partMap = {
      multipleChoice: 'mc',
      fillBlank: 'fill',
      sentenceBuild: 'build',
      transformation: 'trans',
      review: 'review'
    };
    var partKeys = Object.keys(partMap);
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      if (!d || !d.exercises) continue;
      for (var pi = 0; pi < partKeys.length; pi++) {
        var pk = partKeys[pi];
        var arr = d.exercises[pk];
        if (!Array.isArray(arr)) continue;
        for (var qi = 0; qi < arr.length; qi++) {
          var q = arr[qi];
          if (q && q.qid) {
            knownCurriculumQids[q.qid] = {
              day: d.day,
              cefr: d.cefr || 'A1',
              part: partMap[pk],
              prompt: q.q || q.sentence || q.prompt || '',
              answer: q.answer || '',
              hint: q.hint || '',
              options: Array.isArray(q.options) ? q.options : undefined
            };
          }
        }
      }
    }
  }

  function isKnownCurriculumQid(qid) {
    if (!qid || typeof qid !== 'string') return false;
    ensureCurriculumQidsFromGlobal();
    if (knownCurriculumQids) {
      return !!knownCurriculumQids[qid];
    }
    return /^q_[a-f0-9]{6,}$/i.test(qid);
  }

  var latestQidRevisionsMap = null;

  function normalizeQidRevisionsMap(raw) {
    var out = {};
    if (!raw) return out;
    if (Array.isArray(raw)) {
      for (var i = 0; i < raw.length; i++) {
        var row = raw[i];
        if (row && typeof row.qid === 'string' && row.qid && !isForbiddenKey(row.qid)) {
          var rNum = Math.floor(Number(row.rev != null ? row.rev : row.revision) || 2);
          if (rNum >= 2) {
            out[row.qid] = {
              qid: row.qid,
              rev: rNum,
              day: Math.floor(Number(row.day) || 0)
            };
          }
        }
      }
      return out;
    }
    if (typeof raw === 'object') {
      var src = (raw.revisions && typeof raw.revisions === 'object' && !Array.isArray(raw.revisions))
        ? raw.revisions
        : raw;
      if (Array.isArray(raw.revisions)) {
        return normalizeQidRevisionsMap(raw.revisions);
      }
      var keys = Object.keys(src);
      for (var k = 0; k < keys.length; k++) {
        var qid = keys[k];
        if (!qid || isForbiddenKey(qid)) continue;
        var val = src[qid];
        if (typeof val === 'number' && Number.isFinite(val) && val >= 2) {
          out[qid] = { qid: qid, rev: Math.floor(val), day: 0 };
        } else if (val && typeof val === 'object') {
          var targetQid = (typeof val.qid === 'string' && val.qid) ? val.qid : qid;
          var revVal = Math.floor(Number(val.rev != null ? val.rev : val.revision) || 2);
          if (!isForbiddenKey(targetQid) && revVal >= 2) {
            out[targetQid] = {
              qid: targetQid,
              rev: revVal,
              day: Math.floor(Number(val.day) || 0)
            };
          }
        }
      }
    }
    return out;
  }

  function reconcileQidRevisions(qidRevisions) {
    var revMap = normalizeQidRevisionsMap(qidRevisions);
    var qids = Object.keys(revMap);
    if (!qids.length) {
      return { reconciled: 0, draftsCleaned: 0, mistakesCleared: 0 };
    }
    latestQidRevisionsMap = Object.assign({}, latestQidRevisionsMap || {}, revMap);
    if (writeLocked) {
      return { reconciled: 0, draftsCleaned: 0, mistakesCleared: 0, locked: true };
    }

    var storedRevs = isPlainSafeObject(state.syncMeta.qidRevs)
      ? Object.assign({}, state.syncMeta.qidRevs)
      : {};
    var reconciled = 0;
    var draftsCleaned = 0;
    var mistakesCleared = 0;
    var dirtyDraftDays = {};
    var deletedMistakeIds = [];
    var nowIso = new Date().toISOString();

    for (var i = 0; i < qids.length; i++) {
      var qid = qids[i];
      var info = revMap[qid];
      var targetRev = info.rev;
      var currentRev = Math.floor(Number(storedRevs[qid]) || 1);
      if (currentRev >= targetRev) continue;

      reconciled++;
      storedRevs[qid] = targetRev;

      // 1. Clean stale draft answers & reset stale firstAttempt for unsubmitted (or revised) drafts
      var draftDayKeys = Object.keys(state.drafts);
      for (var di = 0; di < draftDayKeys.length; di++) {
        var dKey = draftDayKeys[di];
        var dr = state.drafts[dKey];
        if (!dr) continue;
        var dayCompleted = !!(state.dayScores[dr.day] && state.dayScores[dr.day].completed);
        var touchedDraft = false;
        if (dr.answers && Object.prototype.hasOwnProperty.call(dr.answers, qid)) {
          delete dr.answers[qid];
          touchedDraft = true;
        }
        if (dr.firstAttempt && Object.prototype.hasOwnProperty.call(dr.firstAttempt, qid) && (!dayCompleted || touchedDraft)) {
          delete dr.firstAttempt[qid];
          touchedDraft = true;
        }
        if (touchedDraft) {
          dr.updatedAt = nowIso;
          dirtyDraftDays[dr.day] = dr;
          draftsCleaned++;
        }
      }

      // 2. Auto-heal / clear wrong mistake-bank entries caused by pre-v9 buggy prompts
      var mistakeKeys = Object.keys(state.mistakes);
      for (var mi = 0; mi < mistakeKeys.length; mi++) {
        var mId = mistakeKeys[mi];
        var mk = state.mistakes[mId];
        if (!mk) continue;
        if (mk.id === qid || mk.qid === qid) {
          delete state.mistakes[mId];
          if (!isReady) delete dirtyBeforeReady.mistakes[mId];
          deletedMistakeIds.push(mId);
          recordTombstone('mistakes', mId);
          mistakesCleared++;
        }
      }
    }

    if (reconciled > 0) {
      state.syncMeta.qidRevs = storedRevs;
      persistSyncMetaKeys(['qidRevs']);

      var draftRows = Object.keys(dirtyDraftDays).map(function (k) { return dirtyDraftDays[k]; });
      if (draftRows.length) {
        for (var r = 0; r < draftRows.length; r++) {
          if (!isReady) dirtyBeforeReady.drafts[draftRows[r].day] = draftRows[r];
        }
        if (db && db.drafts) {
          db.drafts.bulkPut(draftRows).catch(handleWriteError);
        }
      }

      if (deletedMistakeIds.length && db && db.mistakes) {
        if (typeof db.mistakes.bulkDelete === 'function') {
          db.mistakes.bulkDelete(deletedMistakeIds).catch(handleWriteError);
        } else {
          deletedMistakeIds.forEach(function (id) { db.mistakes.delete(id).catch(handleWriteError); });
        }
      }

      if (draftsCleaned > 0 || mistakesCleared > 0) {
        markLocalChange();
        broadcastUpdate();
        notify();
      }
    }

    return {
      reconciled: reconciled,
      draftsCleaned: draftsCleaned,
      mistakesCleared: mistakesCleared
    };
  }

  function hydrateMistakesFromDayData(dayObj) {
    if (!dayObj || !dayObj.exercises) return 0;
    if (dayObj.qidRev) {
      reconcileQidRevisions(dayObj.qidRev);
    }
    var partMap = {
      multipleChoice: 'mc',
      fillBlank: 'fill',
      sentenceBuild: 'build',
      transformation: 'trans',
      review: 'review'
    };
    var updated = [];
    var removed = [];
    Object.keys(partMap).forEach(function (pk) {
      var arr = dayObj.exercises[pk];
      if (!Array.isArray(arr)) return;
      for (var i = 0; i < arr.length; i++) {
        var q = arr[i];
        if (!q || !q.qid) continue;
        var mk = state.mistakes[q.qid];
        if (!mk) continue;
        var nextPrompt = String(q.q || q.sentence || q.prompt || mk.prompt || 'Question').slice(0, 1000);
        var nextAns = String(q.answer || mk.answer || '-').slice(0, 500);
        var isRevised = !!((dayObj.qidRev && dayObj.qidRev[q.qid]) || (latestQidRevisionsMap && latestQidRevisionsMap[q.qid]));
        var needsHydrate = !mk.prompt || mk.prompt === 'Question' || !mk.answer || mk.answer === '-' || isRevised || mk.answer !== nextAns;
        if (needsHydrate) {
          // If the learner's stored userAnswer is actually correct under the healed prompt/answer, clear the bogus mistake
          if (mk.userAnswer && textMatches(mk.userAnswer, q)) {
            delete state.mistakes[q.qid];
            removed.push(q.qid);
            recordTombstone('mistakes', q.qid);
            continue;
          }
          mk.prompt = nextPrompt;
          mk.answer = nextAns;
          if (q.hint) mk.hint = String(q.hint).slice(0, 500);
          if (Array.isArray(q.options)) mk.options = q.options.slice(0, 8);
          updated.push(mk);
        }
      }
    });
    if (updated.length && db && !writeLocked) {
      db.mistakes.bulkPut(updated).catch(handleWriteError);
    }
    if (removed.length && db && db.mistakes && !writeLocked) {
      if (typeof db.mistakes.bulkDelete === 'function') {
        db.mistakes.bulkDelete(removed).catch(handleWriteError);
      } else {
        removed.forEach(function (id) { db.mistakes.delete(id).catch(handleWriteError); });
      }
    }
    return updated.length + removed.length;
  }

  function compareVocabLww(a, b) {
    var ha = Number(a && a.hlc) || 0;
    var hb = Number(b && b.hlc) || 0;
    if (ha !== hb) return ha > hb ? 1 : -1;
    var ra = Number(a && a.reviewCount) || 0;
    var rb = Number(b && b.reviewCount) || 0;
    if (ra !== rb) return ra > rb ? 1 : -1;
    var da = String((a && a.deviceId) || '');
    var dbStr = String((b && b.deviceId) || '');
    if (da !== dbStr) return da > dbStr ? 1 : -1;
    return 0;
  }

  function compareHlcDevice(ha, da, hb, dbStr) {
    var na = Number(ha) || 0;
    var nb = Number(hb) || 0;
    if (na !== nb) return na > nb ? 1 : -1;
    var sa = String(da || '');
    var sb = String(dbStr || '');
    if (sa !== sb) return sa > sb ? 1 : -1;
    return 0;
  }

  function mergeSingleDayScore(localRec, remoteRec) {
    if (!localRec) return Object.assign({}, remoteRec);
    if (!remoteRec) return Object.assign({}, localRec);
    var lRatio = localRec.total ? localRec.score / localRec.total : -1;
    var rRatio = remoteRec.total ? remoteRec.score / remoteRec.total : -1;
    var pickRemoteBest = (rRatio > lRatio) || (rRatio === lRatio && (remoteRec.score || 0) > (localRec.score || 0));
    var bestScore = pickRemoteBest ? remoteRec.score : localRec.score;
    var bestTotal = pickRemoteBest ? remoteRec.total : localRec.total;

    // Earliest firstAttemptAt wins for firstAttempt* fields
    var lFaAt = localRec.firstAttemptAt || '';
    var rFaAt = remoteRec.firstAttemptAt || '';
    var pickRemoteFa = false;
    if (rFaAt && !lFaAt) {
      pickRemoteFa = true;
    } else if (rFaAt && lFaAt) {
      var lTs = Date.parse(lFaAt);
      var rTs = Date.parse(rFaAt);
      if (!Number.isNaN(rTs) && (Number.isNaN(lTs) || rTs < lTs)) pickRemoteFa = true;
    }

    var merged = {
      day: localRec.day,
      score: bestScore,
      total: bestTotal,
      pct: Math.round((bestScore / Math.max(1, bestTotal)) * 100),
      completed: !!(localRec.completed || remoteRec.completed),
      hlc: Math.max(Number(localRec.hlc) || 0, Number(remoteRec.hlc) || 0),
      updatedAt: (remoteRec.updatedAt || '') > (localRec.updatedAt || '') ? remoteRec.updatedAt : localRec.updatedAt
    };
    var faSrc = pickRemoteFa ? remoteRec : localRec;
    if (faSrc.firstAttemptAt) merged.firstAttemptAt = faSrc.firstAttemptAt;
    if (typeof faSrc.firstAttemptScore === 'number') merged.firstAttemptScore = faSrc.firstAttemptScore;
    if (typeof faSrc.firstAttemptTotal === 'number') merged.firstAttemptTotal = faSrc.firstAttemptTotal;

    // Earliest completedAt / completedDate wins so retakes across devices never shift completion date
    var lCompAt = localRec.completedAt || '';
    var rCompAt = remoteRec.completedAt || '';
    var pickRemoteComp = false;
    if (rCompAt && !lCompAt) {
      pickRemoteComp = true;
    } else if (rCompAt && lCompAt) {
      var lCTs = Date.parse(lCompAt);
      var rCTs = Date.parse(rCompAt);
      if (!Number.isNaN(rCTs) && (Number.isNaN(lCTs) || rCTs < lCTs)) pickRemoteComp = true;
    } else if (!lCompAt && !rCompAt && remoteRec.completedDate && !localRec.completedDate) {
      pickRemoteComp = true;
    } else if (!lCompAt && !rCompAt && remoteRec.completedDate && localRec.completedDate && remoteRec.completedDate < localRec.completedDate) {
      pickRemoteComp = true;
    }
    var compSrc = pickRemoteComp ? remoteRec : localRec;
    if (compSrc.completedAt) merged.completedAt = compSrc.completedAt;
    if (compSrc.completedDate) merged.completedDate = compSrc.completedDate;
    return merged;
  }

  function mergeSingleStudyLog(localLog, remoteLog) {
    var a = normalizeStudyLog(localLog, (localLog && localLog.date) || (remoteLog && remoteLog.date));
    var b = normalizeStudyLog(remoteLog, (remoteLog && remoteLog.date) || a.date);
    var minMap = Object.assign({}, a.minutesByDevice);
    Object.keys(b.minutesByDevice).forEach(function (dev) {
      minMap[dev] = Math.min(1440, Math.max(minMap[dev] || 0, b.minutesByDevice[dev] || 0));
    });
    var cardsMap = Object.assign({}, a.cardsByDevice);
    Object.keys(b.cardsByDevice).forEach(function (dev) {
      cardsMap[dev] = Math.min(5000, Math.max(cardsMap[dev] || 0, b.cardsByDevice[dev] || 0));
    });
    var sessMap = Object.assign({}, a.sessionsByDevice);
    Object.keys(b.sessionsByDevice).forEach(function (dev) {
      sessMap[dev] = Math.min(500, Math.max(sessMap[dev] || 0, b.sessionsByDevice[dev] || 0));
    });
    var bp = { mc: [0, 0], fill: [0, 0], build: [0, 0], trans: [0, 0], review: [0, 0] };
    for (var i = 0; i < VALID_PARTS.length; i++) {
      var pk = VALID_PARTS[i];
      var ap = (a.byPart && a.byPart[pk]) || [0, 0];
      var bpArr = (b.byPart && b.byPart[pk]) || [0, 0];
      var t = Math.min(5000, Math.max(ap[1] || 0, bpArr[1] || 0));
      var r = Math.min(t, Math.max(ap[0] || 0, bpArr[0] || 0));
      bp[pk] = [r, t];
    }
    var faTotal = Math.min(5000, Math.max(a.firstAttemptTotal || 0, b.firstAttemptTotal || 0));
    var faRight = Math.min(faTotal, Math.max(a.firstAttemptRight || 0, b.firstAttemptRight || 0));

    return recomputeStudyLogTotals({
      date: a.date,
      minutesByDevice: minMap,
      cardsByDevice: cardsMap,
      sessionsByDevice: sessMap,
      minutes: 0,
      cardsReviewed: 0,
      reviewedCards: 0,
      sessions: 0,
      firstAttemptRight: faRight,
      firstAttemptTotal: faTotal,
      byPart: bp
    });
  }

  function mergeSingleMistake(localRec, remoteRec) {
    if (!localRec) return Object.assign({}, remoteRec);
    if (!remoteRec) return Object.assign({}, localRec);
    var cmp = compareHlcDevice(remoteRec.hlc, remoteRec.deviceId, localRec.hlc, localRec.deviceId);
    var winner = cmp > 0 ? remoteRec : localRec;
    var loser = cmp > 0 ? localRec : remoteRec;
    var merged = Object.assign({}, loser, winner, {
      wrongCount: Math.min(10000, Math.max(localRec.wrongCount || 1, remoteRec.wrongCount || 1)),
      lapses: Math.min(10000, Math.max(winner.lapses || 0, loser.lapses || 0))
    });
    // Preserve rich text/options if winner was a compact qid-ref lacking prompt/options
    if ((!merged.prompt || merged.prompt === 'Question') && loser.prompt && loser.prompt !== 'Question') {
      merged.prompt = loser.prompt;
    }
    if ((!merged.answer || merged.answer === '-') && loser.answer && loser.answer !== '-') {
      merged.answer = loser.answer;
    }
    if (!merged.hint && loser.hint) merged.hint = loser.hint;
    if (!merged.options && Array.isArray(loser.options)) merged.options = loser.options.slice();
    return merged;
  }

  function encodeVocabTuple(v, envDeviceId) {
    var flags = (v.mastered ? 1 : 0) | (v.lowPriority ? 2 : 0) | (v.isCore !== false ? 4 : 0);
    var dueDay = dateKeyToEpochDay(v.dueDate || isoToLocalDateKey(v.nextReviewAt, dateKey()));
    var dev = (v.deviceId && v.deviceId !== envDeviceId) ? v.deviceId : '';
    var tuple = [
      v.word,
      v.box || 0,
      dueDay,
      typeof v.intervalDays === 'number' ? v.intervalDays : 1,
      v.lapses || 0,
      v.reviewCount || 0,
      Math.floor(Number(v.hlc) || 0),
      flags,
      dev
    ];
    ensureCoreVocabFromCurriculum();
    if (!coreVocabByWord || !coreVocabByWord[v.word]) {
      tuple.push([v.day || 1, v.cefr || 'A1', v.vid || '']);
    }
    return tuple;
  }

  function decodeVocabTuple(tuple, envDeviceId) {
    var word = vocabKey(tuple[0]);
    var box = tuple[1];
    var dueDate = epochDayToDateKey(tuple[2]);
    var intervalDays = tuple[3];
    var lapses = tuple[4];
    var reviewCount = tuple[5];
    var hlc = tuple[6];
    var flags = tuple[7];
    var dev = tuple[8] || envDeviceId || '';
    var extra = tuple[9];
    var coreMeta = getVocabMeta(word);
    var day = coreMeta.vid ? coreMeta.day : ((Array.isArray(extra) && extra[0]) || coreMeta.day || 1);
    var cefr = coreMeta.vid ? coreMeta.cefr : ((Array.isArray(extra) && VALID_CEFR.indexOf(extra[1]) !== -1 ? extra[1] : coreMeta.cefr) || 'A1');
    var vid = coreMeta.vid || (Array.isArray(extra) && extra[2]) || '';

    return {
      word: word,
      vid: vid,
      day: day,
      cefr: cefr,
      mastered: !!(flags & 1),
      box: box,
      dueDate: dueDate,
      nextReviewAt: addDaysIso(0, dueDate),
      intervalDays: intervalDays,
      lapses: lapses,
      reviewCount: reviewCount,
      hlc: hlc,
      deviceId: dev,
      lowPriority: !!(flags & 2),
      isCore: !!(flags & 4),
      updatedAt: hlc > 0 ? new Date(hlc).toISOString() : new Date().toISOString()
    };
  }

  function buildCompactSyncEnvelope(opts) {
    opts = opts || {};
    pruneOldTombstones();
    var devId = getDeviceId();
    var maxHlc = Math.floor(Number(state.syncMeta.lastHlc) || 0);
    function trackHlc(h) {
      var n = Math.floor(Number(h) || 0);
      if (n > maxHlc) maxHlc = n;
    }

    // 1. dayScores (sorted by day)
    var dayScores = Object.keys(state.dayScores)
      .map(function (k) { return state.dayScores[k]; })
      .sort(function (a, b) { return a.day - b.day; })
      .map(function (r) {
        var h = Math.floor(Number(r.hlc) || 0);
        trackHlc(h);
        var out = {
          d: r.day,
          s: r.score,
          t: r.total,
          p: r.pct,
          c: r.completed ? 1 : 0,
          h: h
        };
        if (r.firstAttemptAt) out.faAt = r.firstAttemptAt;
        if (typeof r.firstAttemptScore === 'number') out.faS = r.firstAttemptScore;
        if (typeof r.firstAttemptTotal === 'number') out.faT = r.firstAttemptTotal;
        if (r.completedAt) out.cAt = r.completedAt;
        if (r.completedDate) out.cDt = r.completedDate;
        return out;
      });

    // 2. vocabSrs (compact tuples keyed by word)
    var vocabKeys = Object.keys(state.vocabSrs).sort();
    var vocabTuples = [];
    for (var vi = 0; vi < vocabKeys.length; vi++) {
      var v = state.vocabSrs[vocabKeys[vi]];
      if (!v || !v.word) continue;
      trackHlc(v.hlc);
      vocabTuples.push(encodeVocabTuple(v, devId));
    }

    // 3. mistakes (qid reference; full text ONLY for legacy/orphan qids not in curriculum)
    var mistakeIds = Object.keys(state.mistakes).sort();
    var mistakes = [];
    for (var mi = 0; mi < mistakeIds.length; mi++) {
      var m = state.mistakes[mistakeIds[mi]];
      if (!m || !m.id) continue;
      var mh = Math.floor(Number(m.hlc) || 0);
      trackHlc(mh);
      var hasCurQid = !!(m.qid && isKnownCurriculumQid(m.qid));
      var enc = {
        id: m.id,
        qid: m.qid || '',
        d: m.day,
        c: m.cefr,
        pt: m.part,
        wc: m.wrongCount || 1,
        b: m.box || 1,
        dd: dateKeyToEpochDay(m.dueDate || isoToLocalDateKey(m.nextReviewAt, dateKey())),
        iv: typeof m.intervalDays === 'number' ? m.intervalDays : 1,
        lp: m.lapses || 0,
        r: m.resolved ? 1 : 0,
        h: mh,
        ua: String(m.userAnswer || '').slice(0, 120)
      };
      if (m.deviceId && m.deviceId !== devId) enc.dv = m.deviceId;
      if (m.legacyId) enc.lid = m.legacyId;
      if (!hasCurQid) {
        enc.p = String(m.prompt || 'Question').slice(0, 1000);
        enc.a = String(m.answer || '-').slice(0, 500);
        if (m.hint) enc.ht = String(m.hint).slice(0, 500);
        if (Array.isArray(m.options)) enc.o = m.options.slice(0, 8);
      }
      mistakes.push(enc);
    }

    // 4. studyLogs (per-device G-counters)
    var logDates = Object.keys(state.studyLogs).sort();
    var studyLogs = [];
    for (var li = 0; li < logDates.length; li++) {
      var lg = normalizeStudyLog(state.studyLogs[logDates[li]], logDates[li]);
      studyLogs.push({
        date: lg.date,
        m: lg.minutesByDevice,
        c: lg.cardsByDevice,
        s: lg.sessionsByDevice,
        fa: [lg.firstAttemptRight || 0, lg.firstAttemptTotal || 0],
        bp: lg.byPart
      });
    }

    // 5. annotations
    var annIds = Object.keys(state.annotations).sort();
    var annotations = [];
    for (var ai = 0; ai < annIds.length; ai++) {
      var an = state.annotations[annIds[ai]];
      if (!an || !an.id) continue;
      var ah = Math.floor(Number(an.hlc) || 0);
      trackHlc(ah);
      var aEnc = {
        id: an.id,
        k: an.kind,
        r: an.refId,
        b: an.bookmarked ? 1 : 0,
        n: String(an.note || '').slice(0, 2000),
        h: ah
      };
      if (an.deviceId && an.deviceId !== devId) aEnc.dv = an.deviceId;
      annotations.push(aEnc);
    }

    // 6. tombstones
    var tombIds = Object.keys(state.tombstones).sort();
    var tombstones = [];
    for (var ti = 0; ti < tombIds.length; ti++) {
      var ts = state.tombstones[tombIds[ti]];
      if (!ts || !ts.id) continue;
      trackHlc(ts.hlc);
      tombstones.push({
        id: ts.id,
        h: Math.floor(Number(ts.hlc) || 0),
        ca: typeof ts.createdAt === 'number' ? ts.createdAt : Date.now()
      });
    }

    // 7. settings (exclude per-device lastBackupPromptDate & warmupDoneDate)
    var settings = {};
    Object.keys(ALLOWED_SETTINGS_KEYS).sort().forEach(function (sk) {
      if (sk === 'lastBackupPromptDate' || sk === 'warmupDoneDate') return;
      var sh = Math.floor(Number(state.settingsHlc[sk]) || 0);
      trackHlc(sh);
      settings[sk] = {
        v: state.settings[sk] !== undefined ? state.settings[sk] : DEFAULT_SETTINGS[sk],
        h: sh
      };
    });

    trackHlc(state.profile.nameHlc);
    trackHlc(state.profile.themeHlc);

    return {
      app: 'english-learning-app',
      schemaVersion: 3,
      resetEpoch: Math.max(0, Math.floor(Number(state.syncMeta.resetEpoch) || 0)),
      deviceId: devId,
      maxHlc: maxHlc,
      exportedAt: new Date().toISOString(),
      profile: {
        name: state.profile.name || '',
        nameHlc: Math.floor(Number(state.profile.nameHlc) || 0),
        theme: state.profile.theme === 'dark' ? 'dark' : 'light',
        themeHlc: Math.floor(Number(state.profile.themeHlc) || 0),
        skippedStages: getSkippedStages(),
        lastDay: state.profile.lastDay || 0
      },
      dayScores: dayScores,
      vocabSrs: vocabTuples,
      mistakes: mistakes,
      studyLogs: studyLogs,
      annotations: annotations,
      tombstones: tombstones,
      settings: settings
    };
  }

  function validateSyncEnvelope(rawObj) {
    if (!isPlainSafeObject(rawObj) || hasForbiddenKeysDeep(rawObj, 0)) {
      return { ok: false, error: 'Gói đồng bộ không hợp lệ hoặc chứa khoá nguy hiểm.' };
    }
    if (rawObj.app !== 'english-learning-app') {
      return { ok: false, error: 'Gói đồng bộ không thuộc English Learning App.' };
    }
    if (rawObj.schemaVersion !== 3) {
      return { ok: false, error: 'Phiên bản gói đồng bộ không được hỗ trợ (yêu cầu schemaVersion = 3).' };
    }
    var allowedRoot = {
      app: true, schemaVersion: true, resetEpoch: true, deviceId: true, maxHlc: true, exportedAt: true,
      profile: true, dayScores: true, vocabSrs: true, mistakes: true,
      studyLogs: true, annotations: true, tombstones: true, settings: true
    };
    if (!onlyAllowedKeys(rawObj, allowedRoot)) {
      return { ok: false, error: 'Gói đồng bộ chứa trường không hợp lệ.' };
    }
    if (!isIntInRange(rawObj.resetEpoch, 0, 1000000000)) {
      return { ok: false, error: 'resetEpoch không hợp lệ.' };
    }
    if (!isSafeString(rawObj.deviceId, 1, 64)) {
      return { ok: false, error: 'deviceId không hợp lệ.' };
    }
    if (!isFiniteNumInRange(rawObj.maxHlc, 0, 1e16)) {
      return { ok: false, error: 'maxHlc không hợp lệ.' };
    }

    // Validate profile
    var p = rawObj.profile;
    if (!isPlainSafeObject(p) || !onlyAllowedKeys(p, { name: true, nameHlc: true, theme: true, themeHlc: true, skippedStages: true, lastDay: true })) {
      return { ok: false, error: 'profile trong gói đồng bộ không hợp lệ.' };
    }
    if (!isSafeString(p.name == null ? '' : p.name, 0, 120)) return { ok: false, error: 'profile.name không hợp lệ.' };
    if (p.theme !== undefined && p.theme !== 'light' && p.theme !== 'dark') return { ok: false, error: 'profile.theme không hợp lệ.' };
    if (!isIntInRange(p.lastDay == null ? 0 : p.lastDay, 0, TOTAL_DAYS_MAX)) return { ok: false, error: 'profile.lastDay không hợp lệ.' };
    var cleanSkipped = {};
    if (p.skippedStages !== undefined) {
      if (!isPlainSafeObject(p.skippedStages)) return { ok: false, error: 'profile.skippedStages không hợp lệ.' };
      var skKeys = Object.keys(p.skippedStages);
      if (skKeys.length > 6) return { ok: false, error: 'skippedStages vượt quá 6 chặng.' };
      for (var ski = 0; ski < skKeys.length; ski++) {
        var sk = skKeys[ski];
        var stNum = parseInt(sk, 10);
        var sv = p.skippedStages[sk];
        if (!/^[1-6]$/.test(sk) || !isPlainSafeObject(sv) || !isIntInRange(sv.total, 1, 500) || !isIntInRange(sv.score, 0, sv.total) || !isFiniteNumInRange(sv.pct, 0, 100)) {
          return { ok: false, error: 'skippedStages[' + sk + '] không hợp lệ.' };
        }
        cleanSkipped[stNum] = {
          stage: stNum,
          score: sv.score,
          total: sv.total,
          pct: Math.round(sv.pct),
          passed: sv.passed !== undefined ? !!sv.passed : Math.round(sv.pct) >= 80,
          skippedAt: isValidIsoOrEmpty(sv.skippedAt || '') ? (sv.skippedAt || '') : ''
        };
      }
    }

    // Validate dayScores
    if (!Array.isArray(rawObj.dayScores) || rawObj.dayScores.length > TOTAL_DAYS_MAX) {
      return { ok: false, error: 'dayScores trong gói đồng bộ không hợp lệ.' };
    }
    var cleanDayScores = {};
    for (var di = 0; di < rawObj.dayScores.length; di++) {
      var ds = rawObj.dayScores[di];
      if (!isPlainSafeObject(ds) || !isIntInRange(ds.d, 1, TOTAL_DAYS_MAX) || !isIntInRange(ds.t, 1, 500) || !isIntInRange(ds.s, 0, ds.t) || !isFiniteNumInRange(ds.p, 0, 100)) {
        return { ok: false, error: 'dayScores[' + di + '] không hợp lệ.' };
      }
      var dsRec = {
        day: ds.d,
        score: ds.s,
        total: ds.t,
        pct: Math.round(ds.p),
        completed: !!ds.c,
        hlc: isFiniteNumInRange(ds.h || 0, 0, 1e16) ? Math.floor(ds.h || 0) : 0,
        updatedAt: (ds.h && ds.h > 0) ? new Date(ds.h).toISOString() : new Date().toISOString()
      };
      if (ds.faAt !== undefined) {
        if (!isValidIsoOrEmpty(ds.faAt)) return { ok: false, error: 'dayScores.faAt không hợp lệ.' };
        if (ds.faAt) dsRec.firstAttemptAt = ds.faAt;
      }
      if (ds.faT !== undefined) {
        if (!isIntInRange(ds.faT, 1, 500)) return { ok: false, error: 'dayScores.faT không hợp lệ.' };
        dsRec.firstAttemptTotal = ds.faT;
      }
      if (ds.faS !== undefined) {
        if (!isIntInRange(ds.faS, 0, dsRec.firstAttemptTotal || ds.t)) return { ok: false, error: 'dayScores.faS không hợp lệ.' };
        dsRec.firstAttemptScore = ds.faS;
      }
      if (ds.cAt !== undefined) {
        if (!isValidIsoOrEmpty(ds.cAt)) return { ok: false, error: 'dayScores.cAt không hợp lệ.' };
        if (ds.cAt) dsRec.completedAt = ds.cAt;
      }
      if (ds.cDt !== undefined) {
        if (ds.cDt !== '' && !(typeof ds.cDt === 'string' && DATE_KEY_RE.test(ds.cDt))) {
          return { ok: false, error: 'dayScores.cDt không hợp lệ.' };
        }
        if (ds.cDt) dsRec.completedDate = ds.cDt;
      }
      cleanDayScores[dsRec.day] = dsRec;
    }

    // Validate vocabSrs tuples
    if (!Array.isArray(rawObj.vocabSrs) || rawObj.vocabSrs.length > 5000) {
      return { ok: false, error: 'vocabSrs trong gói đồng bộ không hợp lệ.' };
    }
    var cleanVocab = {};
    for (var vi = 0; vi < rawObj.vocabSrs.length; vi++) {
      var tup = rawObj.vocabSrs[vi];
      if (!Array.isArray(tup) || tup.length < 8 || tup.length > 10) {
        return { ok: false, error: 'vocabSrs[' + vi + '] không đúng định dạng tuple.' };
      }
      if (!isSafeString(tup[0], 1, 120) ||
          !isIntInRange(tup[1], 0, 10) ||
          !isIntInRange(tup[2], 0, 100000) ||
          !isIntInRange(tup[3], 0, 3650) ||
          !isIntInRange(tup[4], 0, 10000) ||
          !isIntInRange(tup[5], 0, 1000000) ||
          !isFiniteNumInRange(tup[6], 0, 1e16) ||
          !isIntInRange(tup[7], 0, 31)) {
        return { ok: false, error: 'Giá trị trong vocabSrs[' + vi + '] không hợp lệ.' };
      }
      if (tup[8] !== undefined && !isSafeString(tup[8], 0, 64)) {
        return { ok: false, error: 'deviceId trong vocabSrs[' + vi + '] không hợp lệ.' };
      }
      var decodedV = decodeVocabTuple(tup, rawObj.deviceId);
      if (decodedV.word) cleanVocab[decodedV.word] = decodedV;
    }

    // Validate mistakes
    if (!Array.isArray(rawObj.mistakes) || rawObj.mistakes.length > 10000) {
      return { ok: false, error: 'mistakes trong gói đồng bộ không hợp lệ.' };
    }
    var cleanMistakes = {};
    for (var mi = 0; mi < rawObj.mistakes.length; mi++) {
      var mk = rawObj.mistakes[mi];
      if (!isPlainSafeObject(mk) || !isSafeString(mk.id, 1, 80) || !/^[A-Za-z0-9:_-]+$/.test(mk.id)) {
        return { ok: false, error: 'mistakes[' + mi + '] không hợp lệ.' };
      }
      if (!isIntInRange(mk.d, 1, TOTAL_DAYS_MAX) || VALID_CEFR.indexOf(mk.c) === -1 || VALID_PARTS.indexOf(mk.pt) === -1) {
        return { ok: false, error: 'day/cefr/part tại mistakes[' + mi + '] không hợp lệ.' };
      }
      if (!isIntInRange(mk.wc, 1, 10000) || !isIntInRange(mk.b, 0, 10) || !isIntInRange(mk.dd, 0, 100000) || !isIntInRange(mk.iv, 0, 3650) || !isIntInRange(mk.lp, 0, 10000)) {
        return { ok: false, error: 'SRS fields tại mistakes[' + mi + '] không hợp lệ.' };
      }
      var mDue = epochDayToDateKey(mk.dd);
      var mHlc = isFiniteNumInRange(mk.h || 0, 0, 1e16) ? Math.floor(mk.h || 0) : 0;
      var mQid = isSafeString(mk.qid || '', 0, 80) ? (mk.qid || '') : '';
      ensureCurriculumQidsFromGlobal();
      var curQ = (knownCurriculumQids && mQid && typeof knownCurriculumQids[mQid] === 'object') ? knownCurriculumQids[mQid] : null;
      var promptTxt = (typeof mk.p === 'string' && isSafeMultilineString(mk.p, 1, 1000)) ? mk.p : ((curQ && curQ.prompt) || 'Question');
      var ansTxt = (typeof mk.a === 'string' && isSafeMultilineString(mk.a, 1, 500)) ? mk.a : ((curQ && curQ.answer) || '-');
      var hintTxt = (typeof mk.ht === 'string' && isSafeMultilineString(mk.ht, 0, 500)) ? mk.ht : ((curQ && curQ.hint) || '');
      var uaTxt = (typeof mk.ua === 'string' && isSafeMultilineString(mk.ua, 0, 500)) ? mk.ua.slice(0, 120) : '';
      var mRec = {
        id: mk.id,
        qid: mQid,
        day: mk.d,
        cefr: mk.c,
        part: mk.pt,
        prompt: promptTxt,
        userAnswer: uaTxt,
        answer: ansTxt,
        hint: hintTxt,
        wrongCount: mk.wc,
        box: mk.b,
        dueDate: mDue,
        nextReviewAt: addDaysIso(0, mDue),
        intervalDays: mk.iv,
        lapses: mk.lp,
        resolved: !!mk.r,
        hlc: mHlc,
        deviceId: (typeof mk.dv === 'string' && isSafeString(mk.dv, 0, 64)) ? mk.dv : rawObj.deviceId,
        updatedAt: mHlc > 0 ? new Date(mHlc).toISOString() : new Date().toISOString()
      };
      if (typeof mk.lid === 'string' && isSafeString(mk.lid, 1, 80)) mRec.legacyId = mk.lid;
      if (Array.isArray(mk.o) && mk.o.length <= 8) {
        var mOpts = [];
        for (var oi = 0; oi < mk.o.length; oi++) {
          if (!isSafeString(mk.o[oi], 0, 300)) return { ok: false, error: 'mistakes.o không hợp lệ.' };
          mOpts.push(mk.o[oi]);
        }
        mRec.options = mOpts;
      } else if (curQ && Array.isArray(curQ.options)) {
        mRec.options = curQ.options.slice(0, 8);
      }
      cleanMistakes[mRec.id] = mRec;
    }

    // Validate studyLogs
    if (!Array.isArray(rawObj.studyLogs) || rawObj.studyLogs.length > 4000) {
      return { ok: false, error: 'studyLogs trong gói đồng bộ không hợp lệ.' };
    }
    var cleanLogs = {};
    for (var li = 0; li < rawObj.studyLogs.length; li++) {
      var sl = rawObj.studyLogs[li];
      if (!isPlainSafeObject(sl) || typeof sl.date !== 'string' || !DATE_KEY_RE.test(sl.date)) {
        return { ok: false, error: 'studyLogs[' + li + '] không hợp lệ.' };
      }
      var mv = validateDeviceCounterMap(sl.m, 1440, false);
      var cv = validateDeviceCounterMap(sl.c, 5000, true);
      var svCheck = validateDeviceCounterMap(sl.s, 500, true);
      if (!mv.ok || !cv.ok || !svCheck.ok) {
        return { ok: false, error: 'Bộ đếm thiết bị trong studyLogs[' + li + '] không hợp lệ.' };
      }
      var faArr = Array.isArray(sl.fa) && sl.fa.length === 2 ? sl.fa : [0, 0];
      cleanLogs[sl.date] = normalizeStudyLog({
        date: sl.date,
        minutesByDevice: mv.map || {},
        cardsByDevice: cv.map || {},
        sessionsByDevice: svCheck.map || {},
        firstAttemptRight: faArr[0] || 0,
        firstAttemptTotal: faArr[1] || 0,
        byPart: sl.bp
      }, sl.date);
    }

    // Validate annotations
    if (!Array.isArray(rawObj.annotations) || rawObj.annotations.length > 3000) {
      return { ok: false, error: 'annotations trong gói đồng bộ không hợp lệ.' };
    }
    var cleanAnns = {};
    for (var ai = 0; ai < rawObj.annotations.length; ai++) {
      var an = rawObj.annotations[ai];
      if (!isPlainSafeObject(an) || !isSafeString(an.id, 1, 100) || (an.k !== 'day' && an.k !== 'vocab') || !isSafeString(an.r, 1, 80) || !isSafeMultilineString(an.n == null ? '' : an.n, 0, 2000)) {
        return { ok: false, error: 'annotations[' + ai + '] không hợp lệ.' };
      }
      var ah = isFiniteNumInRange(an.h || 0, 0, 1e16) ? Math.floor(an.h || 0) : 0;
      cleanAnns[an.id] = {
        id: an.id,
        kind: an.k,
        refId: an.r,
        bookmarked: !!an.b,
        note: an.n || '',
        hlc: ah,
        deviceId: (typeof an.dv === 'string' && isSafeString(an.dv, 0, 64)) ? an.dv : rawObj.deviceId,
        updatedAt: ah > 0 ? new Date(ah).toISOString() : new Date().toISOString()
      };
    }

    // Validate tombstones
    if (!Array.isArray(rawObj.tombstones) || rawObj.tombstones.length > 10000) {
      return { ok: false, error: 'tombstones trong gói đồng bộ không hợp lệ.' };
    }
    var cleanTombs = {};
    var nowMs = Date.now();
    for (var ti = 0; ti < rawObj.tombstones.length; ti++) {
      var ts = rawObj.tombstones[ti];
      if (!isPlainSafeObject(ts) || !isSafeString(ts.id, 3, 140) || ts.id.indexOf(':') === -1 || !isFiniteNumInRange(ts.h || 0, 0, 1e16)) {
        return { ok: false, error: 'tombstones[' + ti + '] không hợp lệ.' };
      }
      var ca = (typeof ts.ca === 'number' && Number.isFinite(ts.ca) && ts.ca > 0) ? Math.floor(ts.ca) : (Math.floor(ts.h || 0) || nowMs);
      if (ca < nowMs - TOMBSTONE_MAX_AGE_MS) continue; // Ignore already-expired tombstones
      var colon = ts.id.indexOf(':');
      cleanTombs[ts.id] = {
        id: ts.id,
        table: ts.id.slice(0, colon),
        recordKey: ts.id.slice(colon + 1),
        hlc: Math.floor(ts.h || 0),
        createdAt: ca
      };
    }

    // Validate settings
    var cleanSettings = {};
    var cleanSettingsHlc = {};
    if (rawObj.settings !== undefined) {
      if (!isPlainSafeObject(rawObj.settings)) return { ok: false, error: 'settings trong gói đồng bộ không hợp lệ.' };
      var setKeys = Object.keys(rawObj.settings);
      for (var si = 0; si < setKeys.length; si++) {
        var skName = setKeys[si];
        if (skName === 'lastBackupPromptDate' || skName === 'warmupDoneDate') continue;
        var entry = rawObj.settings[skName];
        if (!isPlainSafeObject(entry)) return { ok: false, error: 'settings.' + skName + ' không hợp lệ.' };
        var chk = validateSettingEntry(skName, entry.v);
        if (!chk.ok) return { ok: false, error: 'Giá trị settings.' + skName + ' không hợp lệ.' };
        cleanSettings[skName] = chk.value;
        cleanSettingsHlc[skName] = isFiniteNumInRange(entry.h || 0, 0, 1e16) ? Math.floor(entry.h || 0) : 0;
      }
    }

    return {
      ok: true,
      parsed: {
        resetEpoch: rawObj.resetEpoch,
        deviceId: rawObj.deviceId,
        maxHlc: Math.floor(rawObj.maxHlc),
        profile: {
          name: (p.name || '').trim(),
          nameHlc: isFiniteNumInRange(p.nameHlc || 0, 0, 1e16) ? Math.floor(p.nameHlc || 0) : 0,
          theme: p.theme === 'dark' ? 'dark' : 'light',
          themeHlc: isFiniteNumInRange(p.themeHlc || 0, 0, 1e16) ? Math.floor(p.themeHlc || 0) : 0,
          skippedStages: cleanSkipped,
          lastDay: p.lastDay || 0
        },
        dayScores: cleanDayScores,
        vocabSrs: cleanVocab,
        mistakes: cleanMistakes,
        studyLogs: cleanLogs,
        annotations: cleanAnns,
        tombstones: cleanTombs,
        settings: cleanSettings,
        settingsHlc: cleanSettingsHlc
      }
    };
  }

  function canonicalSyncStateDigest(src) {
    function sortObj(obj) {
      var out = {};
      Object.keys(obj || {}).sort().forEach(function (k) { out[k] = obj[k]; });
      return out;
    }
    var scores = Object.keys(src.dayScores || {}).map(Number).sort(function (a, b) { return a - b; }).map(function (d) {
      var r = src.dayScores[d];
      return [r.day, r.score, r.total, r.pct, r.completed ? 1 : 0, r.firstAttemptAt || '', r.firstAttemptScore == null ? -1 : r.firstAttemptScore, r.firstAttemptTotal == null ? -1 : r.firstAttemptTotal, r.completedAt || '', r.completedDate || ''];
    });
    var vocab = Object.keys(src.vocabSrs || {}).sort().map(function (w) {
      var v = src.vocabSrs[w];
      return [v.word, v.box || 0, v.dueDate || '', typeof v.intervalDays === 'number' ? v.intervalDays : 1, v.lapses || 0, v.reviewCount || 0, Math.floor(Number(v.hlc) || 0), v.mastered ? 1 : 0, v.lowPriority ? 1 : 0, v.isCore !== false ? 1 : 0, v.deviceId || ''];
    });
    var mistakes = Object.keys(src.mistakes || {}).sort().map(function (id) {
      var m = src.mistakes[id];
      return [m.id, m.qid || '', m.day, m.cefr, m.part, m.wrongCount || 1, m.box || 1, m.dueDate || '', typeof m.intervalDays === 'number' ? m.intervalDays : 1, m.lapses || 0, m.resolved ? 1 : 0, Math.floor(Number(m.hlc) || 0), String(m.userAnswer || '').slice(0, 120)];
    });
    var logs = Object.keys(src.studyLogs || {}).sort().map(function (dk) {
      var lg = normalizeStudyLog(src.studyLogs[dk], dk);
      return [lg.date, sortObj(lg.minutesByDevice), sortObj(lg.cardsByDevice), sortObj(lg.sessionsByDevice), lg.firstAttemptRight || 0, lg.firstAttemptTotal || 0, lg.byPart];
    });
    var anns = Object.keys(src.annotations || {}).sort().map(function (id) {
      var a = src.annotations[id];
      return [a.id, a.kind, a.refId, a.bookmarked ? 1 : 0, a.note || '', Math.floor(Number(a.hlc) || 0)];
    });
    var tombs = Object.keys(src.tombstones || {}).sort().map(function (id) {
      var t = src.tombstones[id];
      return [t.id, Math.floor(Number(t.hlc) || 0)];
    });
    var sets = {};
    Object.keys(ALLOWED_SETTINGS_KEYS).sort().forEach(function (k) {
      if (k === 'lastBackupPromptDate' || k === 'warmupDoneDate') return;
      var val = (src.settings && src.settings[k] !== undefined) ? src.settings[k] : DEFAULT_SETTINGS[k];
      if (k === 'mediaPrefs') val = sortObj(val);
      sets[k] = [val, Math.floor(Number((src.settingsHlc && src.settingsHlc[k]) || 0))];
    });
    var skipped = {};
    Object.keys((src.profile && src.profile.skippedStages) || {}).sort().forEach(function (k) {
      var s = src.profile.skippedStages[k];
      skipped[k] = [s.stage, s.score, s.total, s.pct, s.passed ? 1 : 0];
    });
    return JSON.stringify({
      e: src.resetEpoch || 0,
      p: [
        (src.profile && src.profile.name) || '',
        (src.profile && src.profile.theme) || 'light',
        (src.profile && src.profile.lastDay) || 0,
        skipped
      ],
      ds: scores,
      vs: vocab,
      mk: mistakes,
      sl: logs,
      an: anns,
      tb: tombs,
      st: sets
    });
  }

  function mergeRemoteSyncEnvelope(remoteEnv, opts) {
    opts = opts || {};
    if (writeLocked) {
      return { ok: false, locked: true, changedLocal: false, differsFromRemote: false, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' };
    }
    var checked = validateSyncEnvelope(remoteEnv);
    if (!checked.ok) {
      return { ok: false, changedLocal: false, differsFromRemote: false, error: checked.error };
    }
    pruneOldTombstones();
    var remote = checked.parsed;
    var localEpoch = Math.max(0, Math.floor(Number(state.syncMeta.resetEpoch) || 0));
    var remoteEpoch = remote.resetEpoch;

    var beforeDigest = canonicalSyncStateDigest({
      resetEpoch: localEpoch,
      profile: state.profile,
      dayScores: state.dayScores,
      vocabSrs: state.vocabSrs,
      mistakes: state.mistakes,
      studyLogs: state.studyLogs,
      annotations: state.annotations,
      tombstones: state.tombstones,
      settings: state.settings,
      settingsHlc: state.settingsHlc
    });
    var remoteDigest = canonicalSyncStateDigest(remote);

    // Epoch check: local newer epoch wins (ignore stale remote records; tell caller to push!)
    if (!opts.serverWins && localEpoch > remoteEpoch) {
      return {
        ok: true,
        changedLocal: false,
        differsFromRemote: true,
        resetEpoch: localEpoch,
        persisted: Promise.resolve()
      };
    }

    // Remote newer epoch OR explicit serverWins (e.g. >90-day stale device re-baseline)
    if (opts.serverWins || remoteEpoch > localEpoch) {
      state.syncMeta.resetEpoch = remoteEpoch;
      state.profile.name = remote.profile.name;
      state.profile.nameHlc = remote.profile.nameHlc;
      state.profile.theme = remote.profile.theme;
      state.profile.themeHlc = remote.profile.themeHlc;
      state.profile.lastDay = remote.profile.lastDay;
      state.profile.skippedStages = Object.assign({}, remote.profile.skippedStages);
      state.dayScores = remote.dayScores;
      state.vocabSrs = remote.vocabSrs;
      state.mistakes = remote.mistakes;
      state.studyLogs = remote.studyLogs;
      state.tombstones = remote.tombstones;
      // Apply remote annotations minus any remote tombstones
      state.annotations = {};
      Object.keys(remote.annotations).forEach(function (aid) {
        var ts = state.tombstones['annotations:' + aid];
        var an = remote.annotations[aid];
        if (!ts || (an.hlc || 0) > (ts.hlc || 0)) {
          state.annotations[aid] = an;
        }
      });
      var nextSettings = Object.assign({}, DEFAULT_SETTINGS, {
        lastBackupPromptDate: state.settings.lastBackupPromptDate || '',
        mediaPrefs: {}
      });
      state.settingsHlc = {};
      Object.keys(remote.settings).forEach(function (sk) {
        nextSettings[sk] = remote.settings[sk];
        state.settingsHlc[sk] = remote.settingsHlc[sk] || 0;
      });
      state.settings = nextSettings;
      applyDomFontSize(state.settings.fontSize);
      syncProfileStreakCacheFromLogs(dateKey());
      advanceHlc(remote.maxHlc);
      writeLightweightPaintKeys();

      var persistAdopt = db ? persistFullStateToDexie(db, { skipDrafts: true, skipCustomMedia: true }).catch(handleWriteError) : Promise.resolve();
      broadcastUpdate();
      notify();
      return {
        ok: true,
        changedLocal: true,
        differsFromRemote: false,
        resetEpoch: remoteEpoch,
        adoptedRemoteEpoch: true,
        persisted: persistAdopt
      };
    }

    // Same epoch: deterministic CRDT + HLC merge
    // 1. studyLogs (per-device G-counter)
    Object.keys(remote.studyLogs).forEach(function (dk) {
      state.studyLogs[dk] = state.studyLogs[dk]
        ? mergeSingleStudyLog(state.studyLogs[dk], remote.studyLogs[dk])
        : normalizeStudyLog(remote.studyLogs[dk], dk);
    });

    // 2. dayScores (max score, OR completed, earliest firstAttemptAt)
    Object.keys(remote.dayScores).forEach(function (dKey) {
      var dNum = Number(dKey);
      state.dayScores[dNum] = mergeSingleDayScore(state.dayScores[dNum], remote.dayScores[dKey]);
    });

    // 3. vocabSrs keyed by word: LWW on (hlc, reviewCount, deviceId)
    Object.keys(remote.vocabSrs).forEach(function (w) {
      var localV = state.vocabSrs[w];
      var remoteV = remote.vocabSrs[w];
      if (!localV) {
        state.vocabSrs[w] = remoteV;
      } else if (compareVocabLww(remoteV, localV) > 0) {
        state.vocabSrs[w] = Object.assign({}, localV, remoteV);
      }
    });

    // 4. mistakes: LWW on (hlc, deviceId) + max wrongCount
    Object.keys(remote.mistakes).forEach(function (id) {
      state.mistakes[id] = mergeSingleMistake(state.mistakes[id], remote.mistakes[id]);
    });

    // 5. tombstones merge + 90-day GC
    Object.keys(remote.tombstones).forEach(function (tid) {
      var lt = state.tombstones[tid];
      var rt = remote.tombstones[tid];
      if (!lt || (rt.hlc || 0) > (lt.hlc || 0)) {
        state.tombstones[tid] = rt;
      }
    });
    pruneOldTombstones();

    // 6. annotations: tombstone-aware LWW by (hlc, deviceId)
    var allAnnIds = {};
    Object.keys(state.annotations).forEach(function (id) { allAnnIds[id] = true; });
    Object.keys(remote.annotations).forEach(function (id) { allAnnIds[id] = true; });
    Object.keys(allAnnIds).forEach(function (aid) {
      var la = state.annotations[aid];
      var ra = remote.annotations[aid];
      var winner = la;
      if (!la) {
        winner = ra;
      } else if (ra && compareHlcDevice(ra.hlc, ra.deviceId, la.hlc, la.deviceId) > 0) {
        winner = ra;
      }
      var tsId = 'annotations:' + aid;
      var ts = state.tombstones[tsId];
      if (ts && (ts.hlc || 0) >= (winner.hlc || 0)) {
        delete state.annotations[aid];
      } else {
        state.annotations[aid] = winner;
        if (ts && (winner.hlc || 0) > (ts.hlc || 0)) {
          delete state.tombstones[tsId];
        }
      }
    });

    // 7. settings: per-key LWW by hlc
    Object.keys(remote.settings).forEach(function (sk) {
      if (sk === 'lastBackupPromptDate') return;
      var rHlc = remote.settingsHlc[sk] || 0;
      var lHlc = state.settingsHlc[sk] || 0;
      if (rHlc > lHlc || (rHlc === lHlc && state.settings[sk] === undefined)) {
        state.settings[sk] = remote.settings[sk];
        state.settingsHlc[sk] = rHlc;
        if (sk === 'fontSize') applyDomFontSize(state.settings.fontSize);
      }
    });

    // 8. profile: LWW for name & theme, max for lastDay, set-union for skippedStages
    if (remote.profile.nameHlc > (state.profile.nameHlc || 0) ||
        (remote.profile.nameHlc === (state.profile.nameHlc || 0) && !state.profile.name && remote.profile.name)) {
      state.profile.name = remote.profile.name;
      state.profile.nameHlc = remote.profile.nameHlc;
    }
    if (remote.profile.themeHlc > (state.profile.themeHlc || 0)) {
      state.profile.theme = remote.profile.theme;
      state.profile.themeHlc = remote.profile.themeHlc;
    }
    state.profile.lastDay = Math.max(state.profile.lastDay || 0, remote.profile.lastDay || 0);
    Object.keys(remote.profile.skippedStages || {}).forEach(function (sk) {
      var cur = state.profile.skippedStages[sk];
      var inc = remote.profile.skippedStages[sk];
      if (!cur || (inc && inc.pct > cur.pct)) {
        state.profile.skippedStages[sk] = inc;
      }
    });

    // 9. Recompute streak purely from merged studyLogs (NEVER synced!)
    syncProfileStreakCacheFromLogs(dateKey());
    advanceHlc(remote.maxHlc);

    var afterDigest = canonicalSyncStateDigest({
      resetEpoch: localEpoch,
      profile: state.profile,
      dayScores: state.dayScores,
      vocabSrs: state.vocabSrs,
      mistakes: state.mistakes,
      studyLogs: state.studyLogs,
      annotations: state.annotations,
      tombstones: state.tombstones,
      settings: state.settings,
      settingsHlc: state.settingsHlc
    });

    var changedLocal = beforeDigest !== afterDigest;
    var differsFromRemote = afterDigest !== remoteDigest;

    var persistMerge = Promise.resolve();
    if (changedLocal) {
      writeLightweightPaintKeys();
      if (db) {
        persistMerge = persistFullStateToDexie(db, { skipDrafts: true, skipCustomMedia: true }).catch(handleWriteError);
      }
      broadcastUpdate();
      notify();
    }

    return {
      ok: true,
      changedLocal: changedLocal,
      differsFromRemote: differsFromRemote,
      resetEpoch: localEpoch,
      persisted: persistMerge
    };
  }

  function hasMeaningfulLocalProgress() {
    if (getCompletedDays().length > 0) return true;
    if (Object.keys(state.dayScores).length > 0) return true;
    if (Object.keys(state.mistakes).length > 0) return true;
    if (Object.keys(state.annotations).length > 0) return true;
    if (Object.keys(state.profile.skippedStages || {}).length > 0) return true;

    var totalReviews = 0;
    Object.keys(state.vocabSrs).forEach(function (w) {
      var v = state.vocabSrs[w];
      if (v) totalReviews += Math.max(v.reviewCount || 0, v.mastered ? 1 : 0);
    });
    var logReviews = 0;
    var hasActiveDay = false;
    Object.keys(state.studyLogs).forEach(function (dk) {
      var lg = normalizeStudyLog(state.studyLogs[dk], dk);
      logReviews += lg.cardsReviewed || 0;
      if (isStudyLogActive(lg)) hasActiveDay = true;
    });
    if (hasActiveDay) return true;
    return Math.max(totalReviews, logReviews) >= 10;
  }

  function wipeLocalForAccountSwitch(nextOwnerMeta) {
    if (writeLocked) {
      return Promise.resolve({ ok: false, locked: true, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' });
    }
    var prevSnap = snapshotInMemoryState();
    var keepTheme = state.profile.theme === 'dark' ? 'dark' : 'light';
    var preservedDev = getDeviceId();
    var preservedOffset = Number(state.syncMeta.clockOffset) || 0;
    var nowIso = new Date().toISOString();

    state.profile = {
      id: 'main',
      name: (nextOwnerMeta && nextOwnerMeta.displayName) ? String(nextOwnerMeta.displayName).slice(0, 120) : '',
      theme: keepTheme,
      streak: { count: 0, best: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null },
      lastDay: 0,
      syncUrl: '',
      skippedStages: {},
      nameHlc: 0,
      themeHlc: 0,
      migratedAt: nowIso,
      updatedAt: nowIso
    };
    state.dayScores = {};
    state.vocabSrs = {};
    state.mistakes = {};
    state.drafts = {};
    state.studyLogs = {};
    state.settings = Object.assign({}, DEFAULT_SETTINGS, { mediaPrefs: {} });
    state.settingsHlc = {};
    state.annotations = {};
    state.customMedia = {};
    state.tombstones = {};
    state.syncMeta = {
      ownerUserId: (nextOwnerMeta && nextOwnerMeta.ownerUserId) ? String(nextOwnerMeta.ownerUserId).slice(0, 120) : null,
      email: (nextOwnerMeta && nextOwnerMeta.email) ? String(nextOwnerMeta.email).slice(0, 200) : '',
      displayName: (nextOwnerMeta && nextOwnerMeta.displayName) ? String(nextOwnerMeta.displayName).slice(0, 120) : '',
      lastRev: 0,
      lastSyncedAt: null,
      changeSeq: 0,
      syncedSeq: 0,
      deviceId: preservedDev,
      clockOffset: preservedOffset,
      lastHlc: 0,
      resetEpoch: 0
    };
    applyDomFontSize(DEFAULT_SETTINGS.fontSize);

    var p = db ? persistFullStateToDexie(db, {}) : Promise.resolve();
    return p.then(function () {
      Object.keys(KEYS).forEach(function (k) { lsRemove(KEYS[k]); });
      lsSetStr(KEYS.theme, keepTheme);
      lsSetStr(KEYS.fontSize, DEFAULT_SETTINGS.fontSize);
      lsSetStr(KEYS.migrated, nowIso);
      if (db) lsSetStr(KEYS.idbActive, '1');
      writeLightweightPaintKeys();
      broadcastUpdate();
      notify();
      return { ok: true, syncMeta: getSyncMeta() };
    }).catch(function (err) {
      restoreInMemoryState(prevSnap);
      handleWriteError(err);
      notify();
      return {
        ok: false,
        code: (err && err.name) || 'IDBError',
        error: 'Không thể xoá dữ liệu cục bộ để chuyển tài khoản.'
      };
    });
  }

  function resetProgressEverywhere() {
    if (writeLocked) {
      return Promise.resolve({ ok: false, locked: true, error: dbStatus.message || 'Cơ sở dữ liệu đang bị khoá.' });
    }
    var prevSnap = snapshotInMemoryState();
    var keepName = state.profile.name || '';
    var keepTheme = state.profile.theme === 'dark' ? 'dark' : 'light';
    var nowIso = new Date().toISOString();
    var hlc = nextHlc();

    state.syncMeta.resetEpoch = (Number(state.syncMeta.resetEpoch) || 0) + 1;
    state.profile = {
      id: 'main',
      name: keepName,
      theme: keepTheme,
      streak: { count: 0, best: 0, last: null, freezes: 0, lastFreezeMilestone: 0, lastFreezeUsedDate: null },
      lastDay: 0,
      syncUrl: state.profile.syncUrl || '',
      skippedStages: {},
      nameHlc: hlc,
      themeHlc: hlc,
      migratedAt: state.profile.migratedAt || nowIso,
      updatedAt: nowIso
    };
    state.dayScores = {};
    state.vocabSrs = {};
    state.mistakes = {};
    state.drafts = {};
    state.studyLogs = {};
    state.annotations = {};
    state.tombstones = {};
    state.syncMeta.changeSeq = (Number(state.syncMeta.changeSeq) || 0) + 1;

    var p = db ? persistFullStateToDexie(db, { skipCustomMedia: true }) : Promise.resolve();
    return p.then(function () {
      writeLightweightPaintKeys();
      emitLocalChange();
      broadcastUpdate();
      notify();
      return { ok: true, resetEpoch: state.syncMeta.resetEpoch };
    }).catch(function (err) {
      restoreInMemoryState(prevSnap);
      handleWriteError(err);
      notify();
      return {
        ok: false,
        code: (err && err.name) || 'IDBError',
        error: 'Không thể đặt lại tiến độ trên thiết bị.'
      };
    });
  }

  return {
    MAX_BACKUP_BYTES: MAX_BACKUP_BYTES,
    MAX_CUSTOM_MEDIA_BYTES: MAX_CUSTOM_MEDIA_BYTES,
    MAX_CUSTOM_IMAGE_BYTES: MAX_CUSTOM_IMAGE_BYTES,
    TOMBSTONE_MAX_AGE_MS: TOMBSTONE_MAX_AGE_MS,
    SYNC_URL_REGEX: SYNC_URL_REGEX,
    SRS_RATINGS: SRS_RATINGS,
    STAGE_RANGES: STAGE_RANGES,
    WARMUP_CAP: WARMUP_CAP,
    WARMUP_MIN_DUE: WARMUP_MIN_DUE,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,

    ready: readyPromise,
    subscribe: subscribe,
    onLocalChange: onLocalChange,
    reload: reloadFromDexie,
    onStatusChange: onStatusChange,
    getStorageStatus: getStorageStatus,
    retryOpen: retryOpen,
    setBuildMeta: setBuildMeta,
    registerCoreVocab: registerCoreVocab,
    registerCurriculumQids: registerCurriculumQids,
    reconcileQidRevisions: reconcileQidRevisions,
    hydrateMistakesFromDayData: hydrateMistakesFromDayData,
    stageForDay: stageForDay,
    synthDaySummary: synthDaySummary,

    // Calendar helpers
    dateKey: dateKey,
    addLocalDays: addLocalDays,
    diffLocalDays: diffLocalDays,
    dateKeyToEpochDay: dateKeyToEpochDay,
    epochDayToDateKey: epochDayToDateKey,

    // Sanitizer & validators
    sanitizeCurriculumHtml: sanitizeCurriculumHtml,
    validateSyncUrl: validateSyncUrl,
    validateBackupObject: validateBackupObject,
    validateBackupJson: validateBackupJson,
    validateSyncEnvelope: validateSyncEnvelope,

    // Answer grading & diff helpers
    normalizeAnswer: normalizeAnswer,
    normalizeVariants: normalizeVariants,
    splitAlternatives: splitAlternatives,
    acceptedAnswers: acceptedAnswers,
    textMatches: textMatches,
    resolveMcExpectedOption: resolveMcExpectedOption,
    displayAnswer: displayAnswer,
    levenshtein: levenshtein,
    vocabMatches: vocabMatches,
    wordDiff: wordDiff,

    // Profile, theme, pure streak, freeze, scores, stage skip
    computeStreakFromLogs: computeStreakFromLogs,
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
    computeNextSchedule: computeNextSchedule,
    previewNextIntervals: previewNextIntervals,
    getMasteredVocab: getMasteredVocab,
    isVocabMastered: isVocabMastered,
    getVocabSrsRecord: getVocabSrsRecord,
    getVocabByBox: getVocabByBox,
    toggleVocabMastered: toggleVocabMastered,
    seedVocabItem: seedVocabItem,
    seedVocabForDay: seedVocabForDay,
    reviewVocabCard: reviewVocabCard,
    getUnifiedReviewQueue: getUnifiedReviewQueue,
    getDueVocab: getDueVocab,
    getDueVocabCount: getDueVocabCount,
    getDueSummary: getDueSummary,
    getWarmupDoneDate: getWarmupDoneDate,
    isWarmupDoneToday: isWarmupDoneToday,
    markWarmupDone: markWarmupDone,

    // Mistake Bank SRS & First-Attempt Practice Tracker
    mistakeId: mistakeId,
    recordMistake: recordMistake,
    recordPracticeAttempt: recordPracticeAttempt,
    promoteMistakeFromLesson: promoteMistakeFromLesson,
    submitMistakeReview: submitMistakeReview,
    reviewMistakeCard: reviewMistakeCard,
    getMistakes: getMistakes,
    getDueMistakes: getDueMistakes,
    getUnresolvedMistakeCount: getUnresolvedMistakeCount,
    getDueMistakeCount: getDueMistakeCount,
    migrateLegacyMistakes: migrateLegacyMistakes,

    // v2 Tables: Drafts, Study Logs (G-Counter), Settings, mediaPrefs, Annotations
    getDraft: getDraft,
    saveDraft: saveDraft,
    clearDraft: clearDraft,
    getAllDrafts: getAllDrafts,
    getLessonProgress: getLessonProgress,
    markLessonStep: markLessonStep,
    getStudyLog: getStudyLog,
    getTodayStudyLog: getTodayStudyLog,
    getStudyLogs: getStudyLogs,
    getCumulativeStudyDays: getCumulativeStudyDays,
    logStudyMinutes: logStudyMinutes,
    logReviewedCards: logReviewedCards,
    getHeatmapData: getHeatmapData,
    getAccuracyByPart: getAccuracyByPart,
    getVocabBoxDistribution: getVocabBoxDistribution,
    getWeeklyCadence: getWeeklyCadence,
    resolveTodayState: resolveTodayState,
    getSettings: getSettings,
    getSetting: getSetting,
    setSetting: setSetting,
    updateSettings: updateSettings,
    getMediaPrefs: getMediaPrefs,
    getMediaPref: getMediaPref,
    setMediaPref: setMediaPref,
    deleteMediaPref: deleteMediaPref,
    shouldPromptBackup: shouldPromptBackup,
    markBackupPrompted: markBackupPrompted,
    annotationId: annotationId,
    getAnnotation: getAnnotation,
    setAnnotation: setAnnotation,
    toggleBookmark: toggleBookmark,
    isBookmarked: isBookmarked,
    getAnnotations: getAnnotations,

    // v3 Table: Custom Vocab Media (Offline Learner Memory Anchors <= 80KB)
    saveCustomVocabImage: saveCustomVocabImage,
    getCustomVocabImage: getCustomVocabImage,
    deleteCustomVocabImage: deleteCustomVocabImage,
    getAllCustomVocabImages: getAllCustomVocabImages,

    // v4 Tables & HLC Offline-First 2-Way Sync Engine
    getSyncMeta: getSyncMeta,
    setSyncMeta: setSyncMeta,
    nextHlc: nextHlc,
    markLocalChange: markLocalChange,
    pruneOldTombstones: pruneOldTombstones,
    buildCompactSyncEnvelope: buildCompactSyncEnvelope,
    mergeRemoteSyncEnvelope: mergeRemoteSyncEnvelope,
    hasMeaningfulLocalProgress: hasMeaningfulLocalProgress,
    wipeLocalForAccountSwitch: wipeLocalForAccountSwitch,
    resetProgressEverywhere: resetProgressEverywhere,

    getStats: getStats,

    // Backup & Legacy Google Sheets Sync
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
