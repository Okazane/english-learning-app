#!/usr/bin/env node
/**
 * Comprehensive v4.0 Offline PWA, Cloudflare Static Assets, Dexie v2 / SRS,
 * Vocab Illustration & Security Test Suite.
 *
 * Run: node scripts/test-offline-and-security.js
 *      (or: npm test)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const curriculum = require('../data/curriculum.js');
const EngDB = require('../assets/db.js');
const EngVocabVisual = require('../assets/vocab-concepts.js');
const EngAudio = require('../assets/audio.js');
const EngRecorder = require('../assets/recorder.js');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error('  [FAIL]', msg);
  }
}

function section(title) {
  console.log('\n=== ' + title + ' ===');
}

function walkFiles(dir, baseDir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function isValidWebpBuffer(buf) {
  return Buffer.isBuffer(buf) &&
    buf.length > 24 &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP';
}

/* --------------------------------------------------------------------------
 * 1. Curriculum HTML Sanitizer (180 Days + XSS Vectors)
 * -------------------------------------------------------------------------- */
section('1. HTML Sanitizer (sanitizeCurriculumHtml)');

const usedTags = new Set();
let intactExplanations = 0;
let intactExamples = 0;

function extractTagSignature(html) {
  return (html.match(/<\/?[a-zA-Z0-9-]+[^>]*>/g) || []).join('');
}
function unescapeSafeTextEntities(html) {
  return html.replace(/&gt;/g, '>').replace(/&lt;/g, '<');
}

for (const d of curriculum.days) {
  const g = d.grammar || {};
  if (g.explanation) {
    const m = g.explanation.match(/<\/?([a-zA-Z0-9-]+)/g) || [];
    m.forEach(t => usedTags.add(t.replace(/^<\/?/, '').toLowerCase()));
    const sanitized = EngDB.sanitizeCurriculumHtml(g.explanation);
    const sameTags = extractTagSignature(sanitized) === extractTagSignature(g.explanation);
    const sameText = unescapeSafeTextEntities(sanitized) === g.explanation;
    if (sameTags && sameText) {
      intactExplanations++;
    } else {
      assert(false, `Day ${d.day} grammar.explanation altered by sanitizer:\nExpected: ${g.explanation}\nActual:   ${sanitized}`);
    }
  }
  for (const ex of (g.examples || [])) {
    const en = typeof ex === 'string' ? ex : (ex && ex.en) || '';
    if (en.includes('<')) {
      const m = en.match(/<\/?([a-zA-Z0-9-]+)/g) || [];
      m.forEach(t => usedTags.add(t.replace(/^<\/?/, '').toLowerCase()));
      const sanitized = EngDB.sanitizeCurriculumHtml(en);
      if (extractTagSignature(sanitized) === extractTagSignature(en) && unescapeSafeTextEntities(sanitized) === en) {
        intactExamples++;
      } else {
        assert(false, `Day ${d.day} grammar example altered by sanitizer: ${en} -> ${sanitized}`);
      }
    }
  }
}

assert(intactExplanations === 180, `All 180 grammar explanations pass sanitizeCurriculumHtml intact (got ${intactExplanations}/180)`);
assert(intactExamples > 0, `All HTML-formatted grammar examples (${intactExamples}) pass sanitizeCurriculumHtml intact`);
console.log('  Verified curriculum tags preserved intact:', [...usedTags].sort().join(', '));

const xssVectors = [
  {
    name: 'img onerror XSS',
    in: 'Hello <img src=x onerror="alert(document.cookie)"><b>world</b>',
    out: 'Hello <b>world</b>'
  },
  {
    name: 'paired script block',
    in: '<p>Safe</p><script>window.pwned=1;</script><span>ok</span>',
    out: '<p>Safe</p><span>ok</span>'
  },
  {
    name: 'unclosed trailing script block',
    in: '<b>Title</b><script>fetch("https://evil.test")',
    out: '<b>Title</b>'
  },
  {
    name: 'iframe & object injection',
    in: '<iframe src="javascript:alert(1)">bad</iframe><object data="data:text/html,xss"></object><i>clean</i>',
    out: '<i>clean</i>'
  },
  {
    name: 'svg onload & style tag',
    in: '<svg onload="alert(1)"><path/></svg><style>body{display:none}</style><code>V-ing</code>',
    out: '<code>V-ing</code>'
  },
  {
    name: 'javascript: and data: links + inline event handlers',
    in: '<a href="javascript:alert(1)" onclick="evil()">Click</a> <a href="data:text/html,<script>alert(1)</script>">Data</a>',
    out: 'Click Data'
  },
  {
    name: 'inline style and unsafe class tokens stripped while safe class kept',
    in: '<div class="eng-formula-box bad:token evil(1)" style="color:red;background:url(javascript:alert(1))" onmouseover="alert(1)">Formula</div>',
    out: '<div class="eng-formula-box">Formula</div>'
  },
  {
    name: 'unbalanced tags auto-closed safely',
    in: '<div class="formula"><b>Bold <i>italic',
    out: '<div class="formula"><b>Bold <i>italic</i></b></div>'
  },
  {
    name: 'cross-tag nested <scr<style></style>ipt> reassembly blocked',
    in: '<b>Clean</b><scr<style>body{}</style>ipt>window.pwned=1;</scr<style></style>ipt><i>Safe</i>',
    out: '<b>Clean</b><i>Safe</i>'
  },
  {
    name: 'class= inside another quoted attribute ignored',
    in: '<div title="hover class=\'fake\'" class="eng-formula-box">Formula</div>',
    out: '<div class="eng-formula-box">Formula</div>'
  }
];

for (const v of xssVectors) {
  const actual = EngDB.sanitizeCurriculumHtml(v.in);
  assert(actual === v.out, `XSS test "${v.name}": expected ${JSON.stringify(v.out)}, got ${JSON.stringify(actual)}`);
}

/* --------------------------------------------------------------------------
 * 2. Hardened syncUrl Validation
 * -------------------------------------------------------------------------- */
section('2. Hardened Google Apps Script syncUrl Validator');

for (const u of ['', '   ', 'https://script.google.com/macros/s/AKfycbx_1234567890-AbCdEfGhIjKlMnOpQrStUvWxYz/exec']) {
  assert(EngDB.validateSyncUrl(u).ok === true, `Expected valid syncUrl to pass: ${JSON.stringify(u)}`);
}

const invalidUrls = [
  'http://script.google.com/macros/s/AKfycbx123/exec',
  'https://script.google.com/macros/s/AKfycbx123/dev',
  'https://script.google.com/macros/s/AKfycbx123/exec?callback=evil',
  'https://script.google.com/macros/s/AKfycbx123/exec#frag',
  'https://script.google.com:8443/macros/s/AKfycbx123/exec',
  'https://user:pass@script.google.com/macros/s/AKfycbx123/exec',
  'https://evil.example.com/macros/s/AKfycbx123/exec',
  'https://script.google.com.evil.com/macros/s/AKfycbx123/exec',
  'http://192.168.1.50:8080/macros/s/AKfycbx123/exec',
  'https://localhost:3000/macros/s/AKfycbx123/exec',
  'https://127.0.0.1/macros/s/AKfycbx123/exec',
  'javascript:alert(1)',
  'data:text/plain,hello'
];
for (const u of invalidUrls) {
  const res = EngDB.validateSyncUrl(u);
  assert(res.ok === false && res.message.length > 10, `Expected invalid syncUrl to be rejected: ${u}`);
}

/* --------------------------------------------------------------------------
 * 3. Dexie v2 / EngDB: Grading, wordDiff, Backup v1 & v2, Prototype Pollution
 * -------------------------------------------------------------------------- */
section('3. EngDB v2: wordDiff, Contractions, Backup v1/v2 & Prototype Pollution');

// Register core vocab so EngDB knows the 1,142 core words
const allCoreVocab = [];
for (const d of curriculum.days) {
  if (!d.isPractice && Array.isArray(d.vocab)) {
    for (const v of d.vocab) {
      allCoreVocab.push({ ...v, day: d.day, cefr: d.cefr, stage: d.stage });
    }
  }
}
EngDB.registerCoreVocab(allCoreVocab);

// wordDiff contraction handling
{
  const d1 = EngDB.wordDiff("I won't go to school.", ['I will not go to school']);
  assert(
    d1 && Array.isArray(d1.tokens) && d1.tokens.length > 0 && d1.tokens.every(t => t.kind === 'same'),
    `wordDiff treats contraction "I won't go to school." as exact match against "I will not go to school" (got ${JSON.stringify(d1 && d1.tokens)})`
  );

  const d2 = EngDB.wordDiff("She doesn't like coffee", ["She does not like coffee"]);
  assert(
    d2 && d2.tokens.every(t => t.kind === 'same'),
    'wordDiff treats "She doesn\'t like coffee" as match for "She does not like coffee"'
  );

  const d3 = EngDB.wordDiff('She go to school', ['She goes to school']);
  const hasDel = d3.tokens.some(t => t.kind === 'del' && t.text.toLowerCase() === 'go');
  const hasIns = d3.tokens.some(t => t.kind === 'ins' && t.text.toLowerCase() === 'goes');
  assert(hasDel && hasIns, 'wordDiff flags wrong word ("go" -> "goes") with del/ins tokens');

  // vocabMatches Levenshtein <= 1 tolerance for single words >= 4 chars
  assert(EngDB.vocabMatches('accomlish', 'accomplish').ok === true, 'vocabMatches accepts distance=1 typo on >=4 char word');
  assert(EngDB.vocabMatches('accxxxlish', 'accomplish').ok === false, 'vocabMatches rejects distance>1 typo');
  assert(EngDB.vocabMatches('ca', 'cat').ok === false, 'vocabMatches enforces exact match for short <4 char words');
}

// Mistake Bank SRS, first-attempt practice, drafts, settings, annotations
EngDB.updateProfile({ name: 'Học Viên Test', theme: 'dark', lastDay: 5, syncUrl: '' });
EngDB.recordDayScore(1, 32, 35, true);
EngDB.toggleVocabMastered('accomplish', { day: 121, cefr: 'B2' });
EngDB.setSetting('fontSize', 'lg');
EngDB.setSetting('dailyGoalMinutes', 25);
EngDB.setAnnotation('day', 1, { bookmarked: true, note: 'Ôn kỹ thì hiện tại đơn.' });
EngDB.saveDraft(1, {
  contentVersion: '4.0.0',
  answers: { q_demo1234: 'goes' },
  firstAttempt: { q_demo1234: { ok: true, given: 'goes' } },
  flags: ['q_demo1234'],
  mode: 'guided'
});

const m1 = EngDB.recordMistake({
  id: 'd1-fill-0',
  day: 1,
  cefr: 'A1',
  part: 'fill',
  prompt: 'She ___ not seen him lately.',
  userAnswer: 'is',
  answer: 'has',
  hint: 'Present perfect'
});
assert(m1.box === 1 && m1.wrongCount === 1 && m1.resolved === false, 'New mistake starts at box 1, wrongCount 1, unresolved');

const m1Again = EngDB.recordMistake({
  id: 'd1-fill-0',
  day: 1,
  cefr: 'A1',
  part: 'fill',
  prompt: 'She ___ not seen him lately.',
  userAnswer: 'did',
  answer: 'has',
  hint: 'Present perfect'
});
assert(m1Again.wrongCount === 2 && m1Again.box === 1, 'Repeated wrong answer increments wrongCount to 2 and resets to box 1');

const promoted1 = EngDB.promoteMistakeFromLesson('d1-fill-0');
assert(promoted1.box === 2 && promoted1.resolved === false, 'First lesson retry promotes mistake to SRS box 2');

const wrongReview = EngDB.submitMistakeReview('d1-fill-0', 'was');
assert(wrongReview.ok === false && wrongReview.mistake.box === 1 && wrongReview.mistake.wrongCount === 3, 'Wrong modal review increments wrongCount and resets box to 1');

const rightReview = EngDB.submitMistakeReview('d1-fill-0', 'has');
assert(rightReview.ok === true && rightReview.mistake.resolved === true && rightReview.mistake.box >= 2, 'Correct modal review promotes SRS box and marks resolved');

// Contraction equivalence in mistake review
EngDB.recordMistake({
  id: 'd5-trans-1',
  day: 5,
  cefr: 'A1',
  part: 'trans',
  prompt: 'Rewrite in negative form',
  userAnswer: 'I not go',
  answer: 'I will not go',
  hint: 'Future negative'
});
const contractionReview = EngDB.submitMistakeReview('d5-trans-1', "I won't go.");
assert(contractionReview.ok === true && contractionReview.mistake.resolved === true, 'Contraction-aware grading accepts "I won\'t go." for "I will not go"');

// Export valid v2 backup JSON & validate
const validExportObj = EngDB.buildBackupObject({ appBuildId: 'testbuild1', contentVersion: '4.0.0' });
assert(validExportObj.schemaVersion === 2, 'buildBackupObject emits schemaVersion: 2');
assert(Array.isArray(validExportObj.drafts) && Array.isArray(validExportObj.studyLogs) && Array.isArray(validExportObj.annotations), 'Backup v2 includes drafts, studyLogs, annotations tables');
const validExportJson = JSON.stringify(validExportObj, null, 2);
const validCheck = EngDB.validateBackupJson(validExportJson);
assert(validCheck.ok === true, 'Valid exported v2 .json backup passes validateBackupJson');

// Valid v1 backup JSON backward-compatibility
const validV1BackupObj = {
  app: 'english-learning-app',
  schemaVersion: 1,
  exportedAt: '2026-11-15T10:00:00.000Z',
  profile: {
    name: 'Legacy User',
    theme: 'light',
    streak: { count: 3, last: '2026-11-15' },
    lastDay: 12,
    syncUrl: ''
  },
  dayScores: [{ day: 1, score: 30, total: 35, pct: 86, completed: true, updatedAt: '2026-11-15T10:00:00.000Z' }],
  vocabSrs: [{ word: 'accomplish', day: 121, cefr: 'B2', mastered: true, box: 3, nextReviewAt: '2026-11-22T10:00:00.000Z', updatedAt: '2026-11-15T10:00:00.000Z' }],
  mistakes: [{ id: 'd1-mc-0', day: 1, cefr: 'A1', part: 'mc', prompt: 'Test', userAnswer: 'a', answer: 'b', hint: '', wrongCount: 1, box: 1, nextReviewAt: '2026-11-16T10:00:00.000Z', resolved: false, updatedAt: '2026-11-15T10:00:00.000Z' }]
};
assert(EngDB.validateBackupJson(JSON.stringify(validV1BackupObj)).ok === true, 'Legacy v1 .json backup passes validateBackupJson cleanly');

// Reject prototype pollution vectors (both v1 and v2, top-level & nested)
const pollutionPayloads = [
  '{"__proto__":{"polluted":true},"app":"english-learning-app","schemaVersion":1,"profile":{"name":"A","theme":"light","streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[]}',
  '{"app":"english-learning-app","schemaVersion":2,"profile":{"name":"A","theme":"light","constructor":{"prototype":{"polluted":true}},"streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[],"drafts":[],"studyLogs":[],"settings":{},"annotations":[]}',
  '{"app":"english-learning-app","schemaVersion":2,"profile":{"name":"A","theme":"light","streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[],"drafts":[],"studyLogs":[],"settings":{"__proto__":{"polluted":true}},"annotations":[]}',
  '{"app":"english-learning-app","schemaVersion":1,"profile":{"name":"A","theme":"light","prototype":{"polluted":true},"streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[]}'
];
for (const raw of pollutionPayloads) {
  const res = EngDB.validateBackupJson(raw);
  assert(res.ok === false, 'Prototype pollution JSON payload rejected');
  assert(({}).polluted === undefined, 'Object.prototype remains completely unpolluted');
}
const craftedObj = JSON.parse('{"__proto__":{"polluted":1},"app":"english-learning-app","schemaVersion":2}');
assert(EngDB.validateBackupObject(craftedObj).ok === false, 'Direct object with own __proto__ rejected');

// Reject malformed / out-of-range / invalid type backups
const badBackups = [
  { name: 'empty string', raw: '' },
  { name: 'broken JSON', raw: '{bad json' },
  { name: 'oversized > 5MB', raw: '{"a":"' + 'x'.repeat(5 * 1024 * 1024 + 100) + '"}' },
  {
    name: 'day out of range 181',
    obj: Object.assign({}, validExportObj, {
      dayScores: [{ day: 181, score: 10, total: 10, pct: 100, completed: true, updatedAt: new Date().toISOString() }]
    })
  },
  {
    name: 'day out of range 0',
    obj: Object.assign({}, validExportObj, {
      dayScores: [{ day: 0, score: 10, total: 10, pct: 100, completed: true, updatedAt: new Date().toISOString() }]
    })
  },
  {
    name: 'score greater than total',
    obj: Object.assign({}, validExportObj, {
      dayScores: [{ day: 2, score: 36, total: 35, pct: 100, completed: true, updatedAt: new Date().toISOString() }]
    })
  },
  {
    name: 'non-boolean completed',
    obj: Object.assign({}, validExportObj, {
      dayScores: [{ day: 2, score: 30, total: 35, pct: 86, completed: 'yes', updatedAt: new Date().toISOString() }]
    })
  },
  {
    name: 'http syncUrl inside backup profile',
    obj: Object.assign({}, validExportObj, {
      profile: Object.assign({}, validExportObj.profile, { syncUrl: 'http://evil.local/exec' })
    })
  },
  {
    name: 'annotation note > 2000 chars',
    obj: Object.assign({}, validExportObj, {
      annotations: [{ id: 'day:1', kind: 'day', refId: '1', bookmarked: true, note: 'a'.repeat(2005), updatedAt: new Date().toISOString() }]
    })
  },
  {
    name: 'unexpected root property',
    obj: Object.assign({}, validExportObj, { extraField: 123 })
  }
];

for (const b of badBackups) {
  const res = b.raw !== undefined ? EngDB.validateBackupJson(b.raw) : EngDB.validateBackupJson(JSON.stringify(b.obj));
  assert(res.ok === false, `Bad backup "${b.name}" rejected (${res.error || 'no error'})`);
}

/* --------------------------------------------------------------------------
 * 4. Offline-First HTML, Strict CSP (Zero Inline style=/on*=), Fonts & Icons
 * -------------------------------------------------------------------------- */
section('4. Strict CSP (Zero Inline style=/on*=), Offline Assets, Fonts & Icons');

const INLINE_EVENT_RE = /\bon[a-z]+\s*=/i;
const INLINE_STYLE_ATTR_RE = /\bstyle\s*=\s*["'`]/i;

const htmlAuditTargets = [
  { file: 'index.html', root: ROOT, isDist: false },
  { file: 'lesson.html', root: ROOT, isDist: false },
  { file: '404.html', root: ROOT, isDist: false }
];
if (fs.existsSync(DIST)) {
  htmlAuditTargets.push(
    { file: 'index.html', root: DIST, isDist: true },
    { file: 'lesson.html', root: DIST, isDist: true },
    { file: '404.html', root: DIST, isDist: true }
  );
}

for (const target of htmlAuditTargets) {
  const label = (target.isDist ? 'dist/' : '') + target.file;
  const fullPath = path.join(target.root, target.file);
  assert(fs.existsSync(fullPath), `${label} exists on disk`);
  if (!fs.existsSync(fullPath)) continue;
  const html = fs.readFileSync(fullPath, 'utf8');

  assert(!/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(html), `${label} has zero Google Fonts links`);
  const htmlWithoutSvgNsAndPlaceholder = html
    .replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')
    .replace(/placeholder="https:\/\/script\.google\.com[^"]*"/g, '');
  assert(!/https?:\/\//i.test(htmlWithoutSvgNsAndPlaceholder), `${label} has zero external HTTP(S) resource URLs`);
  assert(!INLINE_EVENT_RE.test(html), `${label} has zero inline event handler attributes (onclick/onerror/etc.)`);
  assert(!INLINE_STYLE_ATTR_RE.test(html), `${label} has zero inline style= attributes (strict style-src 'self')`);

  // Verify no synchronous data/curriculum.js tag in v4 HTML
  assert(!/src="data\/curriculum\.js/i.test(html), `${label} does not synchronously load monolithic data/curriculum.js`);

  // Verify every <script> tag has external src and empty body
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  let scriptCount = 0;
  while ((sm = scriptRe.exec(html)) !== null) {
    scriptCount++;
    const attrs = sm[1];
    const body = sm[2].trim();
    const srcMatch = /\bsrc="([^"]+)"/.exec(attrs);
    assert(!!srcMatch && body === '', `${label} <script> #${scriptCount} is external with empty inline body`);
    if (srcMatch) {
      const cleanRel = srcMatch[1].split('?')[0];
      assert(fs.existsSync(path.join(target.root, cleanRel)), `${label} script exists on disk: ${cleanRel}`);
    }
  }
  if (target.file === 'index.html' || target.file === 'lesson.html') {
    assert(scriptCount >= 6, `${label} loads theme-init, dexie, data-loader, db, audio, vocab-concepts & page script (${scriptCount} scripts)`);
    assert(html.includes('<link rel="apple-touch-icon" href="assets/icons/icon-192.png">'), `${label} includes apple-touch-icon link`);
  }

  // Verify lesson.html has NO mobile bottom navigation bar
  if (target.file === 'lesson.html') {
    assert(!/class="[^"]*bottom-nav\b/i.test(html), `${label} omits mobile bottom navigation bar`);
  }

  // Verify all <link href> exist on disk
  const linkRe = /<link\b[^>]*\bhref="([^"]+)"/gi;
  let lm;
  while ((lm = linkRe.exec(html)) !== null) {
    const href = lm[1];
    if (href.startsWith('data:')) continue;
    const cleanHref = href.split('?')[0];
    assert(fs.existsSync(path.join(target.root, cleanHref)), `${label} linked asset exists on disk: ${cleanHref}`);
  }
}

// Check CSS & JS files for external CDN URLs, LAN IPs, and inline HTML style=/onclick=/onerror= templates
const codeFiles = [
  'assets/fonts.css',
  'assets/style.css',
  'assets/theme-init.js',
  'assets/data-loader.js',
  'assets/db.js',
  'assets/audio.js',
  'assets/recorder.js',
  'assets/vocab-concepts.js',
  'assets/swipe-deck.js',
  'assets/terrarium.js',
  'assets/app.js',
  'assets/lesson.js'
];
const JS_INLINE_HTML_ATTR_RE = /<[a-z][^>]*\b(?:style|onclick|onerror|onload|onchange|oninput|onmouseover)\s*=/i;

for (const rel of codeFiles) {
  const full = path.join(ROOT, rel);
  assert(fs.existsSync(full), `Core code file exists: ${rel}`);
  if (!fs.existsSync(full)) continue;
  const txt = fs.readFileSync(full, 'utf8');
  assert(!/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare/i.test(txt), `${rel} has zero external CDN/Google Fonts dependencies`);
  assert(!/\b(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/.test(txt), `${rel} has zero hardcoded LAN IPs`);
  if (rel.endsWith('.js')) {
    assert(!JS_INLINE_HTML_ATTR_RE.test(txt), `${rel} contains zero inline style=/on*= attributes in HTML templates`);
  }
}

// Verify URL.revokeObjectURL accompanies URL.createObjectURL in db.js & recorder.js
const dbSource = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
assert(dbSource.includes('URL.createObjectURL') && dbSource.includes('URL.revokeObjectURL'), 'assets/db.js revokes ObjectURLs after backup export');
assert(dbSource.includes('navigator.sendBeacon') && dbSource.includes('keepalive: true'), 'assets/db.js uses navigator.sendBeacon with keepalive fetch fallback');
const recSource = fs.readFileSync(path.join(ROOT, 'assets/recorder.js'), 'utf8');
assert(recSource.includes('createObjectURL') && recSource.includes('revokeObjectURL'), 'assets/recorder.js revokes MediaRecorder ObjectURLs');

// Verify fonts.css references 51 valid .woff2 files (incl. 12 Lora serif subsets) with wOF2 magic bytes
const fontsCss = fs.readFileSync(path.join(ROOT, 'assets/fonts.css'), 'utf8');
const fontUrlRe = /url\(['"]?([^'")]+)['"]?\)/g;
let fm;
const referencedFonts = new Set();
while ((fm = fontUrlRe.exec(fontsCss)) !== null) {
  const relFromAssets = path.join(ROOT, 'assets', fm[1]);
  referencedFonts.add(path.basename(fm[1]));
  assert(fs.existsSync(relFromAssets), `Font referenced in fonts.css exists: assets/${fm[1]}`);
  if (fs.existsSync(relFromAssets)) {
    const buf = fs.readFileSync(relFromAssets);
    assert(buf.slice(0, 4).toString('ascii') === 'wOF2', `Valid wOFF2 magic header on ${fm[1]}`);
  }
}
const loraFonts = [...referencedFonts].filter(f => f.startsWith('lora-'));
const interFonts = [...referencedFonts].filter(f => f.startsWith('inter-'));
const bvpFonts = [...referencedFonts].filter(f => f.startsWith('be-vietnam-pro-'));
const srcDiskFonts = fs.readdirSync(path.join(ROOT, 'assets/fonts')).filter(f => f.endsWith('.woff2'));
assert(referencedFonts.size === 30, `Expected 30 active self-hosted .woff2 subset files in fonts.css (15 Be Vietnam Pro + 15 Inter), got ${referencedFonts.size}`);
assert(bvpFonts.length === 15, `Expected 15 self-hosted Be Vietnam Pro .woff2 subsets in fonts.css, got ${bvpFonts.length}`);
assert(interFonts.length === 15, `Expected 15 self-hosted Inter .woff2 subsets in fonts.css, got ${interFonts.length}`);
assert(loraFonts.length === 0, `Expected 0 active Lora serif .woff2 subsets in v9 fonts.css, got ${loraFonts.length}`);
assert(srcDiskFonts.length === 51, `Source assets/fonts/ preserves all 51 tracked .woff2 files (0 deletions, got ${srcDiskFonts.length})`);

// Zero-AI-Slop CSS & UI copy checks (no gradients, no backdrop-filter, no decorative emoji clutter)
const styleCss = fs.readFileSync(path.join(ROOT, 'assets/style.css'), 'utf8');
assert(!/(?:linear|radial|conic)-gradient\s*\(/i.test(styleCss), 'assets/style.css has zero CSS gradients (anti-slop)');
assert(!/backdrop-filter\s*:/i.test(styleCss), 'assets/style.css has zero backdrop-filter/glassmorphism (anti-slop)');
const SLOP_EMOJI_RE = /[✨🚀🔥💡🎯🎉⭐🏆📚💪🧠⚡🌟💯👏🙌]/u;
for (const uiRel of ['index.html', 'lesson.html', '404.html', 'assets/app.js', 'assets/lesson.js', 'assets/swipe-deck.js', 'assets/terrarium.js']) {
  const uiTxt = fs.readFileSync(path.join(ROOT, uiRel), 'utf8');
  assert(!SLOP_EMOJI_RE.test(uiTxt), `${uiRel} has zero decorative AI-slop emojis`);
}

// Verify manifest.json icons exist and have exact PNG dimensions
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest.json defines PNG icons');
for (const icon of manifest.icons) {
  const iconPath = path.join(ROOT, icon.src);
  assert(fs.existsSync(iconPath), `Manifest icon exists on disk: ${icon.src}`);
  if (fs.existsSync(iconPath)) {
    const buf = fs.readFileSync(iconPath);
    const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    assert(buf.slice(0, 8).equals(pngSig), `${icon.src} has valid PNG file signature`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert(`${width}x${height}` === icon.sizes, `${icon.src} PNG dimensions (${width}x${height}) match manifest sizes (${icon.sizes})`);
  }
}

// Verify vercel.json remains intact during migration window
assert(fs.existsSync(path.join(ROOT, 'vercel.json')), 'vercel.json remains tracked during Cloudflare migration window');

/* --------------------------------------------------------------------------
 * 5. dist/ Integrity, Round-Trip Data Parity, _headers & sw.js Audit
 * -------------------------------------------------------------------------- */
section('5. dist/ Integrity, Round-Trip 180-Day Parity, _headers & sw.js Audit');

assert(fs.existsSync(DIST), 'dist/ build output directory exists (run npm run build first)');

const distAllFiles = walkFiles(DIST, DIST);
assert(distAllFiles.length >= 600 && distAllFiles.length < 20000, `dist/ total file count (${distAllFiles.length}) is well under Cloudflare 20,000 Free limit`);

// Forbidden leaked files check
const forbiddenDistPatterns = [
  /^\.env/i,
  /(^|\/)\.env/i,
  /^scripts(\/|$)/i,
  /^\.vercel(\/|$)/i,
  /^vercel\.json$/i,
  /^package(-lock)?\.json$/i,
  /^\.git(\/|$)/i,
  /\.map$/i
];
const leakedFiles = distAllFiles.filter(f => forbiddenDistPatterns.some(re => re.test(f)));
assert(leakedFiles.length === 0, `Zero forbidden files leaked into dist/ (found: ${leakedFiles.join(', ') || 'none'})`);

// Check index.html data-index & data-build attributes
const distIndexHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const dataIndexMatch = /\bdata-index="([^"]+)"/.exec(distIndexHtml);
const dataBuildMatch = /\bdata-build="([^"]+)"/.exec(distIndexHtml);
assert(!!dataIndexMatch && /^data\/index\.[a-f0-9]{8}\.json$/.test(dataIndexMatch[1]), `dist/index.html declares content-hashed data-index (${dataIndexMatch ? dataIndexMatch[1] : 'missing'})`);
assert(!!dataBuildMatch && dataBuildMatch[1].length >= 8, `dist/index.html declares data-build (${dataBuildMatch ? dataBuildMatch[1] : 'missing'})`);

const indexJsonRel = dataIndexMatch ? dataIndexMatch[1] : '';
const indexJsonObj = indexJsonRel && fs.existsSync(path.join(DIST, indexJsonRel))
  ? JSON.parse(fs.readFileSync(path.join(DIST, indexJsonRel), 'utf8'))
  : null;
assert(!!indexJsonObj && indexJsonObj.days && indexJsonObj.days.length === 180, 'dist/data/index.<hash>.json lists all 180 day summaries');
assert(indexJsonObj && indexJsonObj.buildId === (dataBuildMatch && dataBuildMatch[1]), 'index.json buildId matches dist/index.html data-build');

// Round-trip 180 day chunks + search-vocab + grammar + legacy-id-map against curriculum.js
const distSearchVocab = JSON.parse(fs.readFileSync(path.join(DIST, indexJsonObj.files.vocab), 'utf8'));
const distGrammar = JSON.parse(fs.readFileSync(path.join(DIST, indexJsonObj.files.grammar), 'utf8'));
const distLegacyMap = JSON.parse(fs.readFileSync(path.join(DIST, indexJsonObj.files.legacyIdMap), 'utf8'));
const srcLegacyMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/legacy-id-map.json'), 'utf8'));

assert(Array.isArray(distSearchVocab.vocab) && distSearchVocab.vocab.length === 1142, `dist/${indexJsonObj.files.vocab} has 1,142 core vocab (got ${distSearchVocab.vocab.length})`);
assert(Array.isArray(distGrammar.topics) && distGrammar.topics.length === 72, `dist/${indexJsonObj.files.grammar} has 72 core grammar topics (got ${distGrammar.topics.length})`);
assert(Object.keys(distLegacyMap).length === Object.keys(srcLegacyMap).length && Object.keys(distLegacyMap).length >= 3000, `dist/${indexJsonObj.files.legacyIdMap} matches source legacy-id-map.json (${Object.keys(distLegacyMap).length} entries)`);

let dayParityOk = 0;
let totalChunkExercises = 0;
let totalCurExercises = 0;
for (const curDay of curriculum.days) {
  const chunkRel = indexJsonObj.files.days[curDay.day];
  const chunkPath = chunkRel ? path.join(DIST, chunkRel) : '';
  if (!chunkRel || !fs.existsSync(chunkPath)) {
    assert(false, `Missing dist day chunk for Day ${curDay.day}`);
    continue;
  }
  const chunkDay = JSON.parse(fs.readFileSync(chunkPath, 'utf8'));
  const parts = ['multipleChoice', 'fillBlank', 'sentenceBuild', 'transformation', 'review'];
  let exercisesMatch = true;
  for (const p of parts) {
    const a = (curDay.exercises && curDay.exercises[p]) || [];
    const b = (chunkDay.exercises && chunkDay.exercises[p]) || [];
    totalCurExercises += a.length;
    totalChunkExercises += b.length;
    if (a.length !== b.length) {
      exercisesMatch = false;
      break;
    }
    for (let i = 0; i < a.length; i++) {
      if (a[i].qid !== b[i].qid || a[i].answer !== b[i].answer) {
        exercisesMatch = false;
        break;
      }
    }
  }
  const vocabMatch =
    (curDay.vocab || []).length === (chunkDay.vocab || []).length &&
    (curDay.vocab || []).every((v, i) => v.vid === chunkDay.vocab[i].vid && v.en === chunkDay.vocab[i].en && v.vi === chunkDay.vocab[i].vi);
  const metaMatch =
    chunkDay.day === curDay.day &&
    chunkDay.title === curDay.title &&
    !!chunkDay.isPractice === !!curDay.isPractice &&
    !!chunkDay.isExam === !!curDay.isExam &&
    ((chunkDay.grammar && chunkDay.grammar.explanation) || '') === ((curDay.grammar && curDay.grammar.explanation) || '');

  if (exercisesMatch && vocabMatch && metaMatch) {
    dayParityOk++;
  } else {
    assert(false, `Round-trip mismatch on Day ${curDay.day} (${chunkRel})`);
  }
}
assert(dayParityOk === 180 && totalChunkExercises === totalCurExercises, `Round-trip parity PASS: 180/180 day chunks & ${totalChunkExercises}/${totalCurExercises} exercises match data/curriculum.js`);

// Audit dist/_headers strictly (CSP, security headers, and ! Cache-Control non-duplication)
const headersText = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
const headerBlocks = [];
let curBlock = null;
for (const rawLine of headersText.split(/\r?\n/)) {
  const line = rawLine.trimEnd();
  if (!line.trim() || line.trim().startsWith('#')) continue;
  if (!/^\s/.test(line)) {
    curBlock = { route: line.trim(), directives: [] };
    headerBlocks.push(curBlock);
  } else if (curBlock) {
    curBlock.directives.push(line.trim());
  }
}

const globalHdrBlock = headerBlocks.find(b => b.route === '/*');
assert(!!globalHdrBlock, 'dist/_headers defines global /* header block');
const globalHdrMap = {};
for (const d of (globalHdrBlock ? globalHdrBlock.directives : [])) {
  const idx = d.indexOf(':');
  if (idx > 0) globalHdrMap[d.slice(0, idx).trim()] = d.slice(idx + 1).trim();
}
const csp = globalHdrMap['Content-Security-Policy'] || '';
assert(
  csp.includes("default-src 'self'") &&
  csp.includes("script-src 'self'") &&
  csp.includes("style-src 'self'") &&
  !csp.includes("'unsafe-inline'") &&
  csp.includes("img-src 'self' data: blob:") &&
  csp.includes("media-src 'self' blob:") &&
  csp.includes("font-src 'self'") &&
  csp.includes("worker-src 'self'") &&
  csp.includes("manifest-src 'self'") &&
  csp.includes("object-src 'none'") &&
  csp.includes("base-uri 'self'") &&
  csp.includes("form-action 'none'") &&
  csp.includes("frame-ancestors 'none'"),
  `dist/_headers enforces strict CSP without 'unsafe-inline' (got: ${csp})`
);
assert(globalHdrMap['X-Content-Type-Options'] === 'nosniff', 'dist/_headers sets X-Content-Type-Options: nosniff');
assert(globalHdrMap['Referrer-Policy'] === 'strict-origin-when-cross-origin', 'dist/_headers sets Referrer-Policy');
assert(globalHdrMap['Cross-Origin-Opener-Policy'] === 'same-origin', 'dist/_headers sets COOP same-origin');
assert((globalHdrMap['Permissions-Policy'] || '').includes('microphone=(self)'), 'dist/_headers enables microphone=(self) for offline MediaRecorder');

// Verify every sub-rule setting Cache-Control explicitly unsets prior Cache-Control with `! Cache-Control`
for (const expectedRoute of ['/assets/*', '/data/*', '/sw.js']) {
  const blk = headerBlocks.find(b => b.route === expectedRoute);
  assert(!!blk, `dist/_headers defines ${expectedRoute} rule`);
  if (!blk) continue;
  const unsetIdx = blk.directives.indexOf('! Cache-Control');
  const setIdx = blk.directives.findIndex(d => /^Cache-Control:/i.test(d));
  assert(unsetIdx !== -1 && setIdx === unsetIdx + 1, `dist/_headers ${expectedRoute} puts "! Cache-Control" immediately before Cache-Control override (no duplicate header concat)`);
}
for (const blk of headerBlocks) {
  if (blk.route === '/*') continue;
  const ccCount = blk.directives.filter(d => /^Cache-Control:/i.test(d)).length;
  if (ccCount > 0) {
    assert(ccCount === 1 && blk.directives.includes('! Cache-Control'), `dist/_headers ${blk.route} never appends duplicate Cache-Control`);
  }
}

// Audit dist/sw.js CORE_ASSETS statically
const distSwCode = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
const swSandbox = {
  URL,
  self: {
    location: { origin: 'https://example.local', href: 'https://example.local/sw.js' },
    addEventListener: function () {},
    skipWaiting: function () {},
    clients: { claim: function () {}, matchAll: function () { return Promise.resolve([]); } }
  }
};
vm.runInNewContext(distSwCode, swSandbox);
const distCoreAssets = swSandbox.CORE_ASSETS || [];
assert(swSandbox.HASHED_MODE === true, 'dist/sw.js runs in HASHED_MODE=true');
assert(distCoreAssets.length >= 220, `dist/sw.js precaches ${distCoreAssets.length} atomic core assets`);
assert(distCoreAssets.some(a => /^assets\/cloud-sync\.[a-f0-9]{8}\.js$/.test(a)), 'dist/sw.js CORE_ASSETS includes hashed assets/cloud-sync.<hash>.js');
let missingSwAssets = 0;
for (const asset of distCoreAssets) {
  if (!fs.existsSync(path.join(DIST, asset))) {
    missingSwAssets++;
    assert(false, `dist/sw.js CORE_ASSETS entry missing on disk: ${asset}`);
  }
}
assert(missingSwAssets === 0, `100% of dist/sw.js CORE_ASSETS (${distCoreAssets.length}/${distCoreAssets.length}) exist on disk`);
assert(!distCoreAssets.some(a => a.startsWith('assets/vocab-img/')), 'dist/sw.js keeps vocab-img WebPs out of CORE_ASSETS (deferred to ela-media-v1)');
assert(distCoreAssets.includes(indexJsonRel), 'dist/sw.js CORE_ASSETS includes hashed index.json');
assert(distCoreAssets.includes(indexJsonObj.files.vocab) && distCoreAssets.includes(indexJsonObj.files.grammar), 'dist/sw.js CORE_ASSETS includes hashed search-vocab & grammar JSON');
const swDayChunks = distCoreAssets.filter(a => /^data\/days\/\d{3}\.[a-f0-9]{8}\.json$/.test(a));
assert(swDayChunks.length === 180, `dist/sw.js CORE_ASSETS includes all 180 hashed day JSON chunks (got ${swDayChunks.length})`);
const diskFonts = fs.readdirSync(path.join(DIST, 'assets/fonts')).filter(f => f.endsWith('.woff2'));
const distLoraFonts = diskFonts.filter(f => f.startsWith('lora-'));
const distInterFonts = diskFonts.filter(f => f.startsWith('inter-'));
const distBvpFonts = diskFonts.filter(f => f.startsWith('be-vietnam-pro-'));
assert(diskFonts.length === 30 && distBvpFonts.length === 15 && distInterFonts.length === 15 && distLoraFonts.length === 0, `dist/assets/fonts/ contains exact 30 active .woff2 files (15 Be Vietnam Pro + 15 Inter, got ${diskFonts.length}, bvp=${distBvpFonts.length}, inter=${distInterFonts.length}, lora=${distLoraFonts.length})`);
assert(diskFonts.every(df => distCoreAssets.includes('assets/fonts/' + df)), `dist/sw.js CORE_ASSETS includes all ${diskFonts.length} self-hosted .woff2 fonts (Be Vietnam Pro + Inter)`);

/* --------------------------------------------------------------------------
 * 6. Vocabulary Image Manifest & WebP Asset Integrity
 * -------------------------------------------------------------------------- */
section('6. Vocabulary Image Manifest, WebP Hygiene & EngVocabVisual Integrity');

const vocabManifestPath = path.join(ROOT, 'data/vocab-images-manifest.json');
assert(fs.existsSync(vocabManifestPath), 'data/vocab-images-manifest.json exists');
const vocabManifest = JSON.parse(fs.readFileSync(vocabManifestPath, 'utf8'));
const manifestItems = vocabManifest.items || {};
const coreVids = new Set(allCoreVocab.map(v => v.vid));
const manifestVids = new Set(Object.keys(manifestItems));

let missingManifestVids = 0;
for (const vid of coreVids) {
  if (!manifestVids.has(vid)) missingManifestVids++;
}
let extraManifestVids = 0;
for (const vid of manifestVids) {
  if (!coreVids.has(vid)) extraManifestVids++;
}
assert(coreVids.size === 1142 && missingManifestVids === 0 && extraManifestVids === 0, `Manifest covers exact 1,142 core vocab vids (missing=${missingManifestVids}, extra=${extraManifestVids})`);

const searchVocabByVid = new Map(distSearchVocab.vocab.map(v => [v.vid, v]));
let photoCount = 0;
let validPhotoCount = 0;
let conceptCount = 0;
let validConceptCount = 0;
let diagramCount = 0;
let validDiagramCount = 0;
let visualHtmlClean = true;

for (const [vid, info] of Object.entries(manifestItems)) {
  const searchRec = searchVocabByVid.get(vid);
  if (info.kind === 'photo') {
    photoCount++;
    const srcWebp = path.join(ROOT, 'media/vocab', info.file || '');
    const distImgRel = searchRec && searchRec.img;
    const distWebp = distImgRel ? path.join(DIST, distImgRel) : '';
    const srcOk = fs.existsSync(srcWebp) && isValidWebpBuffer(fs.readFileSync(srcWebp));
    const distOk = !!distImgRel && fs.existsSync(distWebp) && isValidWebpBuffer(fs.readFileSync(distWebp));
    if (srcOk && distOk) {
      validPhotoCount++;
    } else {
      assert(false, `Photo integrity failure for ${vid} (${info.en}): srcOk=${srcOk}, distOk=${distOk}, distImgRel=${distImgRel}`);
    }
  } else if (info.kind === 'concept') {
    conceptCount++;
    if (info.concept && info.concept.category && searchRec && searchRec.concept && searchRec.concept.category === info.concept.category) {
      validConceptCount++;
    } else {
      assert(false, `Concept metadata missing or not propagated to dist search-vocab for ${vid} (${info.en})`);
    }
  } else if (info.kind === 'diagram') {
    diagramCount++;
    if (info.diagram && info.diagram.archetype && searchRec && searchRec.diagram && searchRec.diagram.archetype === info.diagram.archetype) {
      validDiagramCount++;
    } else {
      assert(false, `Diagram metadata missing or not propagated to dist search-vocab for ${vid} (${info.en})`);
    }
  }
  if (searchRec) {
    const html = EngVocabVisual.renderCardMedia(searchRec);
    if (INLINE_STYLE_ATTR_RE.test(html) || INLINE_EVENT_RE.test(html)) {
      visualHtmlClean = false;
    }
  }
}

assert(photoCount >= 400 && validPhotoCount === photoCount, `All ${photoCount} kind:"photo" vocab items have valid non-zero WebP files in media/vocab/ AND dist/assets/vocab-img/ (${validPhotoCount}/${photoCount})`);
assert(validConceptCount === conceptCount && validDiagramCount === diagramCount && photoCount + conceptCount + diagramCount === 1142, `All ${conceptCount} concept + ${diagramCount} diagram items have metadata propagated into dist/ (${validConceptCount}/${conceptCount}, ${validDiagramCount}/${diagramCount})`);
assert(visualHtmlClean, 'EngVocabVisual.renderCardMedia emits zero inline style=/on*= attributes across all 1,142 core vocab items');
assert(typeof EngAudio.getAvailableAccents === 'function' && typeof EngRecorder.isSupported === 'function', 'EngAudio & EngRecorder UMD exports load cleanly in Node');

/* --------------------------------------------------------------------------
 * 7. Deep Async Tests: Legacy Migration, 60-Day SRS Simulation, Storage Edge
 *    Cases, dist/sw.js Runtime & Split-Hashed Boot Smoke Tests
 * -------------------------------------------------------------------------- */
(async function runAsyncTests() {
  section('7. Deep Tests: Legacy Migration, 60-Day SRS Anti-Avalanche, Storage & dist/sw.js');

  // 7A. UTF-8 BOM + Multi-blank slash MC + Legacy MC heal + Export/Import round-trip + v1 import
  assert(EngDB.validateBackupJson('\uFEFF' + validExportJson).ok === true, 'UTF-8 BOM prefixed v2 .json backup passes validateBackupJson');

  let slashMcTested = 0;
  let slashMcFailed = 0;
  for (const d of curriculum.days) {
    d.exercises.multipleChoice.forEach((q, idx) => {
      if (/\s+\/\s+/.test(q.answer)) {
        slashMcTested++;
        const id = q.qid || `d${d.day}-mc-${idx}`;
        EngDB.recordMistake({
          id,
          qid: q.qid,
          day: d.day,
          cefr: d.cefr,
          part: 'mc',
          prompt: q.q || q.sentence || 'MC',
          userAnswer: '',
          answer: q.answer,
          hint: q.hint || '',
          options: q.options
        });
        const r = EngDB.submitMistakeReview(id, q.answer);
        if (!r.ok || r.expected !== q.answer) slashMcFailed++;
      }
    });
  }
  assert(slashMcTested >= 20 && slashMcFailed === 0, `All ${slashMcTested} multi-blank slash MC questions grade 100% accurately in Mistake Bank SRS`);

  EngDB.recordMistake({
    id: 'legacy-mc-heal',
    day: 1,
    cefr: 'A1',
    part: 'mc',
    prompt: 'What ___ you ___ right now?',
    userAnswer: 'is / doing',
    answer: 'are | doing',
    options: ['am / doing', 'are / doing', 'is / doing', 'do / doing']
  });
  const healedRes = EngDB.submitMistakeReview('legacy-mc-heal', 'are / doing');
  assert(healedRes.ok === true && healedRes.expected === 'are / doing', 'Legacy MC mistake with " | " heals and grades accurately against " / " option');

  // Legacy positional ID migration using real data/legacy-id-map.json
  const sampleLegacyKeys = Object.keys(srcLegacyMap).slice(0, 3);
  await EngDB.clearAllData();
  for (const legacyKey of sampleLegacyKeys) {
    EngDB.recordMistake({
      id: legacyKey,
      day: 1,
      cefr: 'A1',
      part: 'mc',
      prompt: 'Legacy migrated question ' + legacyKey,
      userAnswer: 'wrong',
      answer: 'right',
      hint: ''
    });
  }
  EngDB.recordMistake({
    id: 'd99-fill-999-unmatched',
    day: 99,
    cefr: 'B1+',
    part: 'fill',
    prompt: 'Unmatched legacy item',
    userAnswer: 'x',
    answer: 'y',
    hint: ''
  });
  const migResult = await EngDB.migrateLegacyMistakes(srcLegacyMap);
  const afterMigIds = new Set(EngDB.getMistakes().map(m => m.id));
  assert(
    migResult.migrated === 3 &&
    sampleLegacyKeys.every(k => afterMigIds.has(srcLegacyMap[k]) && !afterMigIds.has(k)) &&
    afterMigIds.has('d99-fill-999-unmatched'),
    `migrateLegacyMistakes remapped 3 positional IDs to stable qids and preserved unmatched legacy item (result=${JSON.stringify(migResult)})`
  );

  // Backup v1 import into v2 (preserving vs clearing extended tables)
  EngDB.setAnnotation('day', 5, { bookmarked: true, note: 'Keep me on v1 import' });
  const v1ImportKeep = await EngDB.importBackupFromText(JSON.stringify(validV1BackupObj), { keepExtendedOnV1Import: true });
  assert(v1ImportKeep.ok === true && EngDB.getProfile().name === 'Legacy User' && EngDB.isBookmarked('day', 5) === true, 'v1 backup imports cleanly into v2 while preserving extended tables when keepExtendedOnV1Import=true');

  const v1ImportReset = await EngDB.importBackupFromText(JSON.stringify(validV1BackupObj), { keepExtendedOnV1Import: false });
  assert(v1ImportReset.ok === true && EngDB.isBookmarked('day', 5) === false, 'v1 backup clears extended tables when keepExtendedOnV1Import=false');

  // Full v2 Export -> Import round-trip
  const rtBackup = JSON.stringify(EngDB.buildBackupObject(), null, 2);
  const rtImport = await EngDB.importBackupFromText(rtBackup);
  assert(rtImport.ok === true && rtImport.stats.completedDays >= 1, 'v2 .json Export -> Import round-trip restores all state cleanly');

  // 7B. 60-Day SRS Anti-Avalanche Simulation + Post-3-Day Break Catch-Up + Streak Freeze + Stage Skip
  {
    const dbSrc = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
    const simCtx = {
      console, setTimeout, clearTimeout, queueMicrotask,
      Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL, TextEncoder,
      document: { documentElement: { setAttribute() {}, getAttribute() { return 'light'; } } },
      navigator: {},
      location: { protocol: 'https:', search: '', hash: '' },
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {}
    };
    simCtx.window = simCtx; simCtx.self = simCtx; simCtx.globalThis = simCtx;
    vm.createContext(simCtx);
    vm.runInContext(dbSrc, simCtx);
    await simCtx.EngDB.ready;
    simCtx.EngDB.registerCoreVocab(allCoreVocab);

    const startDate = '2026-01-01';
    const dailyCards = [];
    const dailyMinutes = [];
    let deterministicSeed = 1337;
    function nextRand() {
      deterministicSeed = (deterministicSeed * 16807) % 2147483647;
      return (deterministicSeed - 1) / 2147483646;
    }

    // Simulate 60 days of study (1 curriculum day/day, seeding odd-day core vocab + realistic mistakes)
    for (let dayIdx = 0; dayIdx < 60; dayIdx++) {
      const today = simCtx.EngDB.addLocalDays(startDate, dayIdx);
      const curDay = curriculum.days[dayIdx];

      // Seed new core vocab on odd days
      if (!curDay.isPractice && Array.isArray(curDay.vocab) && curDay.vocab.length) {
        simCtx.EngDB.seedVocabForDay(curDay.vocab, curDay.day, curDay.cefr, { today });
      }
      // Simulate 2 first-attempt practice mistakes per day
      const mc0 = curDay.exercises.multipleChoice[0];
      const fill0 = curDay.exercises.fillBlank[0];
      if (mc0) {
        simCtx.EngDB.recordPracticeAttempt(curDay.day, 'mc', mc0.qid, true, false, {
          id: mc0.qid, qid: mc0.qid, day: curDay.day, cefr: curDay.cefr, part: 'mc',
          prompt: mc0.q, userAnswer: 'wrong', answer: mc0.answer, options: mc0.options
        }, { today });
      }
      if (fill0) {
        simCtx.EngDB.recordPracticeAttempt(curDay.day, 'fill', fill0.qid, true, false, {
          id: fill0.qid, qid: fill0.qid, day: curDay.day, cefr: curDay.cefr, part: 'fill',
          prompt: fill0.sentence, userAnswer: 'wrong', answer: fill0.answer
        }, { today });
      }

      // Run unified review queue (cap 40)
      const q = simCtx.EngDB.getUnifiedReviewQueue({ cap: 40, catchUp: true, today });
      dailyCards.push(q.items.length);
      dailyMinutes.push(q.estimatedMinutes);

      // Grade every card in today's session with realistic learner outcomes
      for (const item of q.items) {
        const r = nextRand();
        const rating = r < 0.12 ? 1 : (r < 0.30 ? 2 : (r < 0.85 ? 3 : 4));
        if (item.kind === 'vocab') {
          simCtx.EngDB.reviewVocabCard(item.record, rating, { today });
        } else {
          simCtx.EngDB.reviewMistakeCard(item.id, rating, { today });
        }
      }

      // Log active study minutes to exercise streak & freeze earnings
      simCtx.EngDB.logStudyMinutes(15, { sessionComplete: true, today });
    }

    const maxCards = Math.max(...dailyCards);
    const sortedMins = [...dailyMinutes].sort((a, b) => a - b);
    const p95Minutes = sortedMins[Math.min(sortedMins.length - 1, Math.floor(sortedMins.length * 0.95))];
    assert(maxCards <= 40, `60-day SRS simulation enforces hard cap <= 40 cards/day (maxCards=${maxCards})`);
    assert(p95Minutes <= 10, `60-day SRS simulation keeps p95 daily review <= 10 min (p95Minutes=${p95Minutes})`);

    // Post-3-day break catch-up test (skip 3 full days: dayIdx 60, 61, 62 -> return on dayIdx 63)
    const returnDay = simCtx.EngDB.addLocalDays(startDate, 63);
    const catchUpQueue = simCtx.EngDB.getUnifiedReviewQueue({ cap: 40, catchUp: true, today: returnDay });
    assert(
      catchUpQueue.totalDue > 40 && catchUpQueue.items.length <= 40 && catchUpQueue.catchUpActive === true && catchUpQueue.estimatedMinutes <= 15 && catchUpQueue.deferred > 0,
      `Post-3-day break catch-up caps storm cleanly (due=${catchUpQueue.totalDue}, capped=${catchUpQueue.items.length}, deferred=${catchUpQueue.deferred}, estMin=${catchUpQueue.estimatedMinutes}, catchUp=${catchUpQueue.catchUpActive})`
    );

    // Streak & Streak Freeze check (after 60 consecutive days, learner earned max 2 freezes; missing 1 day consumes 1 freeze!)
    const day60 = simCtx.EngDB.addLocalDays(startDate, 59);
    const day62 = simCtx.EngDB.addLocalDays(startDate, 61); // 1 day missed (day61)
    const beforeMiss = simCtx.EngDB.getStreakInfo(day60);
    assert(beforeMiss.count === 60 && beforeMiss.freezes === 2, `60-day streak earns max 2 Streak Freezes (count=${beforeMiss.count}, freezes=${beforeMiss.freezes})`);
    simCtx.EngDB.logStudyMinutes(12, { today: day62 });
    const afterMiss = simCtx.EngDB.getStreakInfo(day62);
    assert(afterMiss.count === 61 && afterMiss.freezes === 1, `Streak Freeze auto-protects 1 missed day cleanly (count=${afterMiss.count}, freezes=${afterMiss.freezes})`);

    // Stage Skip Challenge (>= 80% marks skipped & seeds unstudied stage vocab at box 4 low priority spread 14-45 days)
    const stage6Vocab = allCoreVocab.filter(v => v.stage === 6);
    const skipFail = simCtx.EngDB.markStageSkipped(6, 35, 50, stage6Vocab, { today: day62 });
    assert(skipFail.skipped === false, 'Stage Skip below 80% (70%) does not mark stage skipped');
    const skipPass = simCtx.EngDB.markStageSkipped(6, 42, 50, stage6Vocab, { today: day62 });
    assert(skipPass.skipped === true && simCtx.EngDB.getSkippedStages()[6].pct === 84, 'Stage Skip >= 80% marks stage 6 skipped');
    const seededSample = simCtx.EngDB.getVocabSrsRecord(stage6Vocab[0].en);
    const seededGap = seededSample ? simCtx.EngDB.diffLocalDays(seededSample.dueDate, day62) : -1;
    assert(seededSample && seededSample.box >= 4 && seededSample.lowPriority === true && seededGap >= 14 && seededGap <= 45, `Stage Skip seeds unstudied stage vocab at low-priority box >= 4 spread 14-45 days (box=${seededSample && seededSample.box}, gap=${seededGap})`);

    console.log(`  60-Day SRS Simulation: maxCards=${maxCards}/40, p95Minutes=${p95Minutes}m/10m, post-3d-break due=${catchUpQueue.totalDue} -> capped=${catchUpQueue.items.length} (catchUp=${catchUpQueue.catchUpActive})`);
  }

  // 7C. Blocked Storage, Slow Dexie Startup Race, No Large-Table LS Mirror & versionchange Lock
  const dexieSrc = fs.readFileSync(path.join(ROOT, 'assets/vendor/dexie.min.js'), 'utf8');
  const dbFileSrc = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');

  async function runBlockedStorageScenario(mode) {
    const ctx = {
      console, setTimeout, clearTimeout, queueMicrotask,
      Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL, TextEncoder,
      document: { documentElement: { setAttribute() {}, getAttribute() { return 'light'; } } },
      navigator: {},
      location: { protocol: 'https:', search: '?day=1', hash: '' },
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {}
    };
    ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
    if (mode === 'both-security-error') {
      Object.defineProperty(ctx, 'indexedDB', { get() { throw new Error('SecurityError'); } });
      Object.defineProperty(ctx, 'localStorage', { get() { throw new Error('SecurityError'); } });
    } else if (mode === 'ls-quota-exceeded') {
      Object.defineProperty(ctx, 'indexedDB', { get() { throw new Error('SecurityError'); } });
      ctx.localStorage = {
        getItem: () => null,
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => {}
      };
    }
    vm.createContext(ctx);
    vm.runInContext(dexieSrc, ctx);
    vm.runInContext(dbFileSrc, ctx);
    await ctx.EngDB.ready;
    ctx.EngDB.recordDayScore(3, 33, 35, true);
    ctx.EngDB.recordMistake({ id: 'q_test1234', day: 3, cefr: 'A1', part: 'fill', prompt: 'They ___ here.', userAnswer: 'is', answer: 'are' });
    const exported = JSON.stringify(ctx.EngDB.buildBackupObject());
    await ctx.EngDB.reload();
    const st = ctx.EngDB.getStats();
    assert(st.storageMode === 'In-Memory', `Scenario "${mode}" reports storageMode="In-Memory" (got ${st.storageMode})`);
    assert(st.completedDays === 1 && st.totalMistakes === 1, `Scenario "${mode}" preserves in-memory progress & mistakes across reload()`);
    await ctx.EngDB.clearAllData();
    assert(ctx.EngDB.getStats().completedDays === 0, `Scenario "${mode}" clearAllData works in-memory`);
    const reimp = await ctx.EngDB.importBackupFromText(exported);
    assert(reimp.ok === true && ctx.EngDB.getStats().completedDays === 1, `Scenario "${mode}" .json import works in-memory`);
  }

  await runBlockedStorageScenario('both-security-error');
  await runBlockedStorageScenario('ls-quota-exceeded');

  // Slow async Dexie open race + zero large-table LS serialization + versionchange lock
  {
    const idbTables = {
      profile: { main: { id: 'main', name: 'Existing', theme: 'light', streak: { count: 4, last: '2026-11-20', freezes: 0 }, lastDay: 2, syncUrl: '', skippedStages: {}, migratedAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z' } },
      dayScores: [{ day: 2, score: 30, total: 35, pct: 86, completed: true, updatedAt: '2026-11-20T00:00:00Z' }],
      vocabSrs: [],
      mistakes: [],
      drafts: [],
      studyLogs: [],
      settings: [],
      annotations: []
    };
    const lsStore = {};
    const dbEvents = {};
    function makeTable(arr) {
      return {
        toArray: () => Promise.resolve(JSON.parse(JSON.stringify(arr))),
        put: v => { arr.push(JSON.parse(JSON.stringify(v))); return Promise.resolve(); },
        bulkPut: items => { items.forEach(x => arr.push(JSON.parse(JSON.stringify(x)))); return Promise.resolve(); },
        delete: () => Promise.resolve(),
        clear: () => { arr.length = 0; return Promise.resolve(); }
      };
    }
    const raceCtx = {
      console, setTimeout, clearTimeout, queueMicrotask,
      Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL, TextEncoder,
      document: { documentElement: { setAttribute() {}, getAttribute() { return 'light'; } } },
      navigator: {},
      location: { protocol: 'https:', search: '?day=7', hash: '' },
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      localStorage: {
        getItem: k => (Object.prototype.hasOwnProperty.call(lsStore, k) ? lsStore[k] : null),
        setItem: (k, v) => { lsStore[k] = String(v); },
        removeItem: k => { delete lsStore[k]; }
      },
      Dexie: function SlowDexieV2() {
        this.version = () => ({ stores: () => ({ upgrade: () => ({}) }) });
        this.on = (ev, fn) => { dbEvents[ev] = fn; };
        this.close = () => {};
        this.open = () => new Promise(r => setTimeout(r, 15));
        this.profile = {
          get: k => new Promise(r => setTimeout(() => r(idbTables.profile[k] ? JSON.parse(JSON.stringify(idbTables.profile[k])) : undefined), 10)),
          put: v => { idbTables.profile[v.id] = JSON.parse(JSON.stringify(v)); return Promise.resolve(); },
          clear: () => { idbTables.profile = {}; return Promise.resolve(); }
        };
        this.dayScores = makeTable(idbTables.dayScores);
        this.vocabSrs = makeTable(idbTables.vocabSrs);
        this.mistakes = makeTable(idbTables.mistakes);
        this.drafts = makeTable(idbTables.drafts);
        this.studyLogs = makeTable(idbTables.studyLogs);
        this.settings = makeTable(idbTables.settings);
        this.annotations = makeTable(idbTables.annotations);
        this.transaction = (_m, ...args) => Promise.resolve(args[args.length - 1]());
      }
    };
    raceCtx.window = raceCtx; raceCtx.self = raceCtx; raceCtx.globalThis = raceCtx;
    vm.createContext(raceCtx);
    vm.runInContext(dbFileSrc, raceCtx);

    raceCtx.EngDB.setLastDay(7);
    raceCtx.EngDB.setTheme('dark');
    raceCtx.EngDB.toggleVocabMastered('resilient', { day: 140, cefr: 'B2' });
    await raceCtx.EngDB.ready;

    assert(raceCtx.EngDB.getLastDay() === 7 && raceCtx.EngDB.getTheme() === 'dark', 'Slow Dexie v2 open preserves synchronous pre-ready lastDay & theme');
    assert(raceCtx.EngDB.isVocabMastered('resilient') === true, 'Slow Dexie v2 open preserves synchronous pre-ready vocab mastery');
    assert(raceCtx.EngDB.getCompletedDays().includes(2), 'Slow Dexie v2 open retains existing IndexedDB dayScores');

    // Verify large tables are NEVER serialized into localStorage
    raceCtx.EngDB.recordMistake({ id: 'q_nols1234', day: 7, cefr: 'A1', part: 'mc', prompt: 'P', userAnswer: 'a', answer: 'b' });
    raceCtx.EngDB.setAnnotation('day', 7, { bookmarked: true, note: 'No LS mirror' });
    const lsKeys = Object.keys(lsStore);
    const forbiddenLsKeys = lsKeys.filter(k => /vocab|mistake|draft|study|annotation/i.test(k));
    assert(forbiddenLsKeys.length === 0, `Large tables are never serialized into localStorage (LS keys: ${lsKeys.join(', ')})`);

    // Verify versionchange locks writes & fires onStatusChange
    let seenStatus = null;
    raceCtx.EngDB.onStatusChange(s => { seenStatus = s; });
    if (typeof dbEvents.versionchange === 'function') dbEvents.versionchange();
    assert(seenStatus && seenStatus.status === 'versionchange' && seenStatus.writeLocked === true, 'db.on("versionchange") locks writes and emits status event for UI reload banner');
  }

  // 7D. Runtime dist/sw.js Verification (Fail-fast, Waiting Lifecycle, Two-Tier Cache, Offline Routes)
  async function testDistSwRuntime(opts) {
    const swHref = opts.swHref || 'https://example.local/sw.js';
    const cacheBlocked = !!opts.cacheBlocked;
    const failPath = opts.failPath || null;
    const hasActiveClient = !!opts.hasActiveClient;

    const cachesByName = new Map();
    let networkOnline = true;
    let skipWaitingCalled = 0;
    const listeners = {};

    class MockRequest {
      constructor(input, init) {
        this.url = typeof input === 'string' ? input : input.url;
        this.method = (init && init.method) || (typeof input === 'object' && input.method) || 'GET';
        this.mode = (init && init.mode) || (typeof input === 'object' && input.mode) || 'cors';
        this.headers = { get: h => ((init && init.headers && init.headers[h.toLowerCase()]) || '') };
      }
    }
    class MockResponse {
      constructor(body, init) {
        this._body = String(body || '');
        this.status = (init && init.status) || 200;
        this.statusText = (init && init.statusText) || 'OK';
        this.ok = this.status >= 200 && this.status < 300;
        this.type = (init && init.type) || 'basic';
        this.redirected = !!(init && init.redirected);
        this.headers = (init && init.headers) || {};
      }
      clone() {
        return new MockResponse(this._body, { status: this.status, statusText: this.statusText, type: this.type, redirected: this.redirected, headers: this.headers });
      }
      blob() { return Promise.resolve(this._body); }
      text() { return Promise.resolve(this._body); }
      static error() { return new MockResponse('', { status: 0, type: 'error' }); }
    }

    function getCache(name) {
      if (!cachesByName.has(name)) cachesByName.set(name, new Map());
      const map = cachesByName.get(name);
      return {
        put(req, res) {
          const u = typeof req === 'string' ? req : req.url;
          map.set(u, res);
          return Promise.resolve();
        },
        match(req, mOpts) {
          const target = typeof req === 'string' ? new URL(req, swHref).href : req.url;
          if (map.has(target)) return Promise.resolve(map.get(target).clone());
          if (mOpts && mOpts.ignoreSearch) {
            const bare = target.split('?')[0];
            for (const [k, v] of map.entries()) {
              if (k.split('?')[0] === bare) return Promise.resolve(v.clone());
            }
          }
          return Promise.resolve(undefined);
        }
      };
    }

    if (opts.seedCaches) {
      for (const [cname, entries] of Object.entries(opts.seedCaches)) {
        const c = getCache(cname);
        for (const [u, b] of Object.entries(entries)) {
          await c.put(u, new MockResponse(b, { status: 200, type: 'basic' }));
        }
      }
    }

    const swOrigin = new URL(swHref).origin;
    const swCtx = {
      URL, Promise, RegExp, setTimeout, clearTimeout,
      Request: MockRequest,
      Response: MockResponse,
      caches: {
        open: name => cacheBlocked ? Promise.reject(new Error('SecurityError')) : Promise.resolve(getCache(name)),
        keys: () => Promise.resolve([...cachesByName.keys()]),
        delete: name => { cachesByName.delete(name); return Promise.resolve(true); }
      },
      fetch: (req) => {
        if (!networkOnline) return Promise.reject(new Error('Offline'));
        const u = typeof req === 'string' ? req : req.url;
        const cleanPath = new URL(u).pathname;
        if (failPath && cleanPath.endsWith(failPath)) {
          return Promise.resolve(new MockResponse('ERR', { status: 500, type: 'basic' }));
        }
        const isRedirectedCleanUrl = /\/index\.html$/.test(cleanPath);
        return Promise.resolve(new MockResponse('BODY:' + cleanPath, { status: 200, type: 'basic', redirected: isRedirectedCleanUrl }));
      },
      self: {
        location: { origin: swOrigin, href: swHref },
        registration: hasActiveClient ? { active: {} } : { active: null },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        skipWaiting: () => { skipWaitingCalled++; return Promise.resolve(); },
        clients: {
          claim: () => Promise.resolve(),
          matchAll: () => Promise.resolve(hasActiveClient ? [{ id: 'tab-1' }] : [])
        }
      }
    };
    vm.createContext(swCtx);
    vm.runInContext(distSwCode, swCtx);

    async function runInstall() {
      let waitP = Promise.resolve();
      listeners.install({ waitUntil: p => { waitP = p; } });
      return waitP;
    }
    async function runActivate() {
      let waitP = Promise.resolve();
      listeners.activate({ waitUntil: p => { waitP = p; } });
      return waitP;
    }
    async function postSwMessage(data) {
      let waitP = Promise.resolve();
      listeners.message({ data, waitUntil: p => { waitP = p; } });
      return waitP;
    }
    async function dispatchFetch(url, mode) {
      let resPromise = null;
      const req = new MockRequest(url, { method: 'GET', mode: mode || 'cors', headers: mode === 'navigate' ? { accept: 'text/html' } : {} });
      listeners.fetch({
        request: req,
        respondWith: p => { resPromise = p; },
        waitUntil: () => {}
      });
      return resPromise;
    }

    return {
      runInstall,
      runActivate,
      postSwMessage,
      dispatchFetch,
      setOnline: v => { networkOnline = v; },
      getSkipWaitingCalls: () => skipWaitingCalled,
      getCacheNames: () => [...cachesByName.keys()],
      getCacheMap: name => cachesByName.get(name)
    };
  }

  // Test fail-fast install rejection
  {
    const failSw = await testDistSwRuntime({ failPath: 'manifest.json' });
    let installRejected = false;
    try {
      await failSw.runInstall();
    } catch (e) {
      installRejected = true;
    }
    assert(installRejected, 'dist/sw.js install fails fast (rejects) when a core asset fails to fetch');
  }

  // Test update waiting-state lifecycle + ela-media-v1 persistence across activate
  {
    const updSw = await testDistSwRuntime({
      hasActiveClient: true,
      seedCaches: {
        'ela-core-oldbuild00': { 'https://example.local/index.html': 'OLD' },
        'ela-media-v1': { 'https://example.local/assets/vocab-img/v_demo.12345678.webp': 'WEBP_BYTES' }
      }
    });
    await updSw.runInstall();
    assert(updSw.getSkipWaitingCalls() === 0, 'dist/sw.js does NOT call skipWaiting() automatically when updating an active client');
    await updSw.postSwMessage({ type: 'SKIP_WAITING' });
    assert(updSw.getSkipWaitingCalls() === 1, 'dist/sw.js calls skipWaiting() upon receiving SKIP_WAITING message');
    await updSw.runActivate();
    const names = updSw.getCacheNames();
    assert(!names.includes('ela-core-oldbuild00') && names.includes('ela-media-v1'), 'dist/sw.js activate deletes old core cache while preserving persistent ela-media-v1');

    // Prefetch media & serve offline from ela-media-v1
    const samplePhotoRec = distSearchVocab.vocab.find(v => v.img);
    await updSw.postSwMessage({ type: 'PREFETCH_MEDIA', urls: [samplePhotoRec.img] });
    updSw.setOnline(false);

    const offlineRoot = await updSw.dispatchFetch('https://example.local/', 'navigate');
    assert((await offlineRoot.text()) === 'BODY:/index.html', 'dist/sw.js serves precached index.html for "/" offline');

    const offlineCleanLesson = await updSw.dispatchFetch('https://example.local/lesson?day=83', 'navigate');
    assert((await offlineCleanLesson.text()) === 'BODY:/lesson.html', 'dist/sw.js serves precached lesson.html for clean URL /lesson?day=83 offline');

    const offlineDayChunk = await updSw.dispatchFetch('https://example.local/' + indexJsonObj.files.days[180], 'cors');
    assert((await offlineDayChunk.text()) === 'BODY:/' + indexJsonObj.files.days[180], 'dist/sw.js serves precached hashed Day 180 JSON chunk offline');

    const offlineMedia = await updSw.dispatchFetch('https://example.local/' + samplePhotoRec.img, 'cors');
    assert(offlineMedia.ok && (await offlineMedia.text()) === 'BODY:/' + samplePhotoRec.img, 'dist/sw.js serves prefetched hashed vocab WebP offline from ela-media-v1');
  }

  // Test blocked Cache Storage fallback
  {
    const blockedSw = await testDistSwRuntime({ cacheBlocked: true });
    const res = await blockedSw.dispatchFetch('https://example.local/' + indexJsonRel, 'cors');
    assert(res.ok && (await res.text()) === 'BODY:/' + indexJsonRel, 'dist/sw.js falls back cleanly to network fetch when Cache Storage is blocked');
  }

  // 7E. Split-Hashed Runtime Boot Smoke Test (dist/index.html & dist/lesson.html)
  function makeSplitBrowserMock(search, hash) {
    const store = {};
    const els = {};
    function makeEl(id) {
      return {
        id: id || '',
        hidden: false,
        disabled: false,
        open: false,
        value: '',
        checked: false,
        textContent: '',
        innerHTML: '',
        className: '',
        style: { setProperty() {} },
        dataset: {},
        attributes: {},
        classList: { add() {}, remove() {}, toggle() { return true; }, contains() { return false; } },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; },
        removeAttribute(k) { delete this.attributes[k]; },
        addEventListener() {},
        querySelector(sel) { return makeEl(sel); },
        querySelectorAll() { return []; },
        closest() { return null; },
        focus() {},
        scrollIntoView() {},
        appendChild() {},
        removeChild() {},
        click() {}
      };
    }
    const htmlEl = makeEl('html');
    htmlEl.setAttribute('data-index', indexJsonRel);
    htmlEl.setAttribute('data-build', indexJsonObj.buildId);

    const ctx = {
      console,
      setTimeout,
      clearTimeout,
      queueMicrotask,
      setInterval: () => 1,
      clearInterval: () => {},
      requestAnimationFrame: (fn) => { try { fn(); } catch (e) {} return 1; },
      Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL, URLSearchParams, Set, Map, WeakSet,
      fetch: (url) => {
        const rel = String(url).replace(/^\/+/, '').split('?')[0];
        const full = path.join(DIST, rel);
        if (!fs.existsSync(full)) {
          return Promise.resolve({ ok: false, status: 404, json: () => Promise.reject(new Error('404')) });
        }
        const txt = fs.readFileSync(full, 'utf8');
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(JSON.parse(txt)), text: () => Promise.resolve(txt) });
      },
      localStorage: {
        getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; }
      },
      document: {
        readyState: 'complete',
        visibilityState: 'visible',
        title: '',
        documentElement: htmlEl,
        body: makeEl('body'),
        activeElement: null,
        getElementById: id => (els[id] || (els[id] = makeEl(id))),
        createElement: tag => makeEl(tag),
        querySelector: sel => makeEl(sel),
        querySelectorAll: () => [],
        addEventListener: () => {}
      },
      navigator: {
        onLine: true,
        storage: { persist: () => Promise.resolve(true) },
        sendBeacon: () => true,
        serviceWorker: {
          controller: { postMessage() {} },
          register: () => Promise.resolve({ update() {}, addEventListener() {} }),
          addEventListener: () => {}
        }
      },
      location: { protocol: 'https:', host: 'example.local', origin: 'https://example.local', pathname: '/', search: search || '', hash: hash || '' },
      history: { replaceState() {}, pushState() {} },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener: () => {},
      confirm: () => true
    };
    ctx.window = ctx;
    ctx.self = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    return { ctx, els };
  }

  function extractDistScriptFiles(distHtmlName) {
    const html = fs.readFileSync(path.join(DIST, distHtmlName), 'utf8');
    const out = [];
    const re = /<script\b[^>]*\bsrc="([^"]+)"/gi;
    let m;
    while ((m = re.exec(html)) !== null) out.push(m[1]);
    return out;
  }

  // Boot dist/index.html scripts
  {
    const deskBoot = makeSplitBrowserMock('', '#/today');
    for (const rel of extractDistScriptFiles('index.html')) {
      vm.runInContext(fs.readFileSync(path.join(DIST, rel), 'utf8'), deskBoot.ctx);
    }
    await new Promise(r => setTimeout(r, 40));
    const idxLoaded = await deskBoot.ctx.EngData.getIndex();
    assert(!!deskBoot.ctx.Dexie && !!deskBoot.ctx.EngData && !!deskBoot.ctx.EngDB && !!deskBoot.ctx.EngVocabVisual && !!deskBoot.ctx.EngApp, 'dist/index.html split-hashed runtime scripts boot cleanly');
    assert(idxLoaded && idxLoaded.days.length === 180, 'EngData.getIndex() loads all 180 days from hashed dist/data/index.<hash>.json');
  }

  // Boot dist/lesson.html?day=83 scripts
  {
    const lessonBoot = makeSplitBrowserMock('?day=83', '');
    for (const rel of extractDistScriptFiles('lesson.html')) {
      vm.runInContext(fs.readFileSync(path.join(DIST, rel), 'utf8'), lessonBoot.ctx);
    }
    await new Promise(r => setTimeout(r, 50));
    assert(!!lessonBoot.ctx.EngLesson && !!lessonBoot.ctx.EngRecorder, 'dist/lesson.html split-hashed runtime scripts boot cleanly on ?day=83');
    assert(
      lessonBoot.els['grammar-explanation'] && lessonBoot.els['grammar-explanation'].innerHTML.includes('<s>which emit</s>'),
      'dist/lesson.html?day=83 preserves <s> strikethrough grammar formatting via sanitizeCurriculumHtml'
    );
  }

  /* --------------------------------------------------------------------------
   * 8. v5 Upgrade Assertions: SW /api Bypass, 404 Paths, Slash MC, Streak 2-Freeze,
   *    SRS Hard/Again/Preview, Sync Merge, SVG hideWord 0/206 Leaks, CloudSync
   * -------------------------------------------------------------------------- */
  section('8. v5 Upgrade Assertions: SW /api Bypass, 404, Slash MC, SRS/Streak, Sync & hideWord');

  // 8a. dist/sw.js & root sw.js bypass /api/* BEFORE any respondWith & refuse no-store/private caching
  for (const swPath of [path.join(ROOT, 'sw.js'), path.join(DIST, 'sw.js')]) {
    const swSrc = fs.readFileSync(swPath, 'utf8');
    const apiBypassIdx = swSrc.search(/pathname\s*===\s*['"]\/api['"]|pathname\.startsWith\(\s*['"]\/api\//);
    const firstRespondIdx = swSrc.indexOf('event.respondWith(');
    assert(apiBypassIdx > -1 && firstRespondIdx > -1 && apiBypassIdx < firstRespondIdx, `${path.relative(ROOT, swPath)} bypasses /api/* before any event.respondWith()`);
    assert(swSrc.includes('no-store') && swSrc.includes('private') && swSrc.includes('GET_VERSION'), `${path.relative(ROOT, swPath)} refuses caching no-store/private responses & supports GET_VERSION`);
  }

  // 8b. dist/404.html uses root-absolute paths so nested 404s (/foo/bar) never break
  const dist404Html = fs.readFileSync(path.join(DIST, '404.html'), 'utf8');
  assert(!/(?:href|src)="(?:assets\/|manifest\.json|index\.html|lesson\.html)/.test(dist404Html), 'dist/404.html has zero relative asset/page links');
  assert(/href="\/assets\/style\.[a-f0-9]{8}\.css"/.test(dist404Html) && dist404Html.includes('href="/"') && dist404Html.includes('href="/lesson?day=1"'), 'dist/404.html uses root-absolute hashed CSS and navigation links');

  // 8c. All 20+ multi-blank slash MC questions in curriculum.js resolve to their exact option
  let slashMcTotal = 0;
  let slashMcMatched = 0;
  for (const d of curriculum.days) {
    for (const q of ((d.exercises && d.exercises.multipleChoice) || [])) {
      if (typeof q.answer === 'string' && q.answer.includes('/')) {
        slashMcTotal++;
        const resolved = EngDB.resolveMcExpectedOption(q);
        if (Array.isArray(q.options) && q.options.includes(resolved)) {
          slashMcMatched++;
        }
      }
    }
  }
  assert(slashMcTotal >= 20 && slashMcMatched === slashMcTotal, `DB.resolveMcExpectedOption matches 100% of slash MC items (${slashMcMatched}/${slashMcTotal})`);

  // 8d. SRS previewNextIntervals, Hard floor (>1 day), Again persisted due today
  const prevBox2 = EngDB.previewNextIntervals({ box: 2, intervalDays: 3, ease: 2.3 });
  assert(
    prevBox2 && prevBox2[1] && prevBox2[2] && prevBox2[3] && prevBox2[4] &&
    prevBox2[1].days === 0 && prevBox2[1].label === 'Hôm nay' &&
    prevBox2[2].days >= 4 && prevBox2[3].days >= prevBox2[2].days && prevBox2[4].days >= prevBox2[3].days,
    `DB.previewNextIntervals returns monotonic intervals with Hard floor >=4d (got ${JSON.stringify(prevBox2)})`
  );
  const prevBox1 = EngDB.previewNextIntervals({ box: 1, intervalDays: 1, ease: 2.1 });
  assert(prevBox1 && prevBox1[2] && prevBox1[2].days >= 2, `DB.previewNextIntervals Hard on 1d card is >= 2d (got ${prevBox1 && prevBox1[2] && prevBox1[2].days})`);

  // 8e. computeStreakFromLogs: 2 freezes preserve gap === 3; 1 freeze resets gap === 3
  const logs2Freezes = {
    '2026-01-01': { minutes: 10 }, '2026-01-02': { minutes: 10 }, '2026-01-03': { minutes: 10 },
    '2026-01-04': { minutes: 10 }, '2026-01-05': { minutes: 10 }, '2026-01-06': { minutes: 10 },
    '2026-01-07': { minutes: 10 }, '2026-01-08': { minutes: 10 }, '2026-01-09': { minutes: 10 },
    '2026-01-10': { minutes: 10 }, '2026-01-11': { minutes: 10 }, '2026-01-12': { minutes: 10 },
    '2026-01-13': { minutes: 10 }, '2026-01-14': { minutes: 10 },
    // 2 missed days (Jan 15 & Jan 16 => gap === 3 to Jan 17), covered by 2 earned freezes!
    '2026-01-17': { minutes: 10 }
  };
  const streak2 = EngDB.computeStreakFromLogs(logs2Freezes, '2026-01-17');
  assert(streak2.current === 15 && streak2.freezes === 0, `computeStreakFromLogs preserves 14->15 streak across gap===3 using 2 freezes (got current=${streak2.current}, freezes=${streak2.freezes})`);
  const logs1Freeze = {
    '2026-01-01': { minutes: 10 }, '2026-01-02': { minutes: 10 }, '2026-01-03': { minutes: 10 },
    '2026-01-04': { minutes: 10 }, '2026-01-05': { minutes: 10 }, '2026-01-06': { minutes: 10 },
    '2026-01-07': { minutes: 10 },
    // Only 1 freeze earned, gap === 3 (missed Jan 8 & 9) -> must reset to 1!
    '2026-01-10': { minutes: 10 }
  };
  const streak1 = EngDB.computeStreakFromLogs(logs1Freeze, '2026-01-10');
  assert(streak1.current === 1, `computeStreakFromLogs resets streak across gap===3 when only 1 freeze earned (got current=${streak1.current})`);

  // 8f. SVG hideWord: true leaks 0 / 206 target words across all manifest diagrams
  const EngVocabVisualMod = require(path.join(ROOT, 'assets/vocab-concepts.js'));
  let diagramHideChecked = 0;
  let diagramHideLeaks = [];
  for (const [vid, info] of Object.entries(manifestItems)) {
    if (info.kind !== 'diagram') continue;
    const vRec = searchVocabByVid.get(vid);
    if (!vRec) continue;
    diagramHideChecked++;
    const svg = EngVocabVisualMod.renderConceptSvg(vRec, info, { hideWord: true });
    const textContent = svg.replace(/<[^>]+>/g, ' ').toLowerCase();
    const rawWord = String(vRec.en || '').toLowerCase().replace(/\([^)]*\)/g, '').trim();
    const tokens = rawWord.split(/[^a-z]+/).filter(t => t.length >= 3);
    const leaked = tokens.some(tok => new RegExp('\\b' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(textContent));
    if (leaked) diagramHideLeaks.push(vRec.en);
  }
  assert(diagramHideChecked === 206 && diagramHideLeaks.length === 0, `renderConceptSvg({ hideWord: true }) leaks 0/206 target words (checked=${diagramHideChecked}, leaks=${diagramHideLeaks.join(', ') || 'none'})`);

  // 8g. EngCloudSync PBKDF2 + gzip roundtrip & 401 invalid_recovery_code error mapping
  const EngCloudSyncMod = require(path.join(ROOT, 'assets/cloud-sync.js'));
  const derivedKey = await EngCloudSyncMod.deriveClientKey('User@Example.COM', 'StrongPass99!');
  assert(typeof derivedKey === 'string' && derivedKey.length === 43 && /^[A-Za-z0-9_-]{43}$/.test(derivedKey), `EngCloudSync.deriveClientKey returns 32B base64url (len=${derivedKey.length})`);
  const packedSync = await EngCloudSyncMod.compressJsonToBase64({ schema: 3, hello: 'tiếng Việt', count: 42 });
  const unpackedSync = await EngCloudSyncMod.decompressBase64ToJson(packedSync.payloadBase64);
  assert(unpackedSync && unpackedSync.schema === 3 && unpackedSync.hello === 'tiếng Việt' && unpackedSync.count === 42, 'EngCloudSync gzip base64 round-trip preserves UTF-8 JSON');

  // Verify dist/index.html & dist/lesson.html reference hashed cloud-sync.js
  assert(/assets\/cloud-sync\.[a-f0-9]{8}\.js/.test(distIndexHtml), 'dist/index.html loads content-hashed assets/cloud-sync.<hash>.js');
  const distLessonHtml = fs.readFileSync(path.join(DIST, 'lesson.html'), 'utf8');
  assert(/assets\/cloud-sync\.[a-f0-9]{8}\.js/.test(distLessonHtml), 'dist/lesson.html loads content-hashed assets/cloud-sync.<hash>.js');

  /* --------------------------------------------------------------------------
   * 9. v6 Dashboard & Visual Study-Entry Flow Assertions (Opus Guardrails)
   * -------------------------------------------------------------------------- */
  section('9. v6 Dashboard: CSP CSSOM Guard, 0 SVG Gradients, 5-State Flow & Telemetry');

  // 9a. Zero setAttribute('style'), zero .style.cssText, and zero inline SVG gradients
  const jsFilesToAudit = ['assets/app.js', 'assets/lesson.js', 'assets/db.js', 'assets/cloud-sync.js', 'assets/vocab-concepts.js'];
  for (const rel of jsFilesToAudit) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert(!/setAttribute\s*\(\s*['"]style['"]/i.test(src), `${rel} has zero setAttribute('style', ...) calls`);
    assert(!/\.style\.cssText\b/.test(src), `${rel} has zero .style.cssText assignments`);
    assert(!/<(?:linear|radial)Gradient\b/i.test(src), `${rel} has zero inline SVG <linearGradient>/<radialGradient>`);
  }
  for (const htmlRel of ['index.html', 'lesson.html', '404.html']) {
    const hSrc = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
    assert(!/<(?:linear|radial)Gradient\b/i.test(hSrc), `${htmlRel} has zero inline SVG <linearGradient>/<radialGradient>`);
  }

  // 9b. v6 EngDB state machine (NEW > DONE_TODAY > RESUME > WARMUP > READY) & telemetry
  {
    const dbSrc = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
    const makeIsolatedDb = () => {
      const store = {};
      const ctx = {
        window: {},
        self: {},
        console,
        setTimeout, clearTimeout,
        localStorage: {
          getItem: (k) => (k in store ? store[k] : null),
          setItem: (k, v) => { store[k] = String(v); },
          removeItem: (k) => { delete store[k]; }
        }
      };
      ctx.window = ctx; ctx.self = ctx;
      vm.runInNewContext(dbSrc, ctx);
      return ctx.EngDB;
    };

    const days = curriculum.days;
    const stages = curriculum.stages;

    // State 1: NEW (computed dynamically via EngDB local calendar helpers so clock rollovers never break assertions)
    const dbNew = makeIsolatedDb();
    const todayStr = dbNew.dateKey();
    const sNew = dbNew.resolveTodayState(days, stages, todayStr);
    assert(sNew && sNew.state === 'NEW' && sNew.day && sNew.day.day === 1, `resolveTodayState fresh profile -> NEW Day 1 (got ${sNew && sNew.state} day=${sNew && sNew.day && sNew.day.day})`);

    // State 2: RESUME beats WARMUP when draft has progress
    const dbRes = makeIsolatedDb();
    dbRes.markLessonStep(1, 'vocab', { lastTab: 'dialogue' });
    dbRes.reviewVocabCard({ word: 'leisure activity', en: 'leisure activity', vi: 'hoạt động rảnh rỗi', day: 1 }, 1, { today: todayStr });
    const prog1 = dbRes.getLessonProgress(1);
    assert(prog1 && prog1.hasProgress && prog1.steps.vocab === true && prog1.lastTab === 'dialogue', `getLessonProgress tracks steps.vocab & lastTab=dialogue`);
    const sRes = dbRes.resolveTodayState(days, stages, todayStr);
    assert(sRes && sRes.state === 'RESUME' && sRes.day && sRes.day.day === 1, `resolveTodayState with draft + due vocab -> RESUME beats WARMUP (got ${sRes && sRes.state})`);

    // State 3: DONE_TODAY after first pass today (immutable completedAt/completedDate)
    const dbDone = makeIsolatedDb();
    dbDone.recordDayScore(1, 9, 10, { isPractice: false });
    const score1 = dbDone.getDayScoresMap()[1];
    assert(score1 && typeof score1.completedAt === 'string' && typeof score1.completedDate === 'string', `recordDayScore persists completedAt & completedDate on first pass`);
    const passDateStr = score1.completedDate;
    const tomorrowStr = dbDone.addLocalDays(passDateStr, 1);
    const yesterdayStr = dbDone.addLocalDays(passDateStr, -1);
    assert(yesterdayStr < passDateStr && passDateStr < tomorrowStr, `Dynamic local date helpers order yesterday (${yesterdayStr}) < today (${passDateStr}) < tomorrow (${tomorrowStr})`);
    const sDone = dbDone.resolveTodayState(days, stages, passDateStr);
    assert(sDone && sDone.state === 'DONE_TODAY' && sDone.completedTodayDay === 1 && sDone.day && sDone.day.day === 1, `resolveTodayState on pass day -> DONE_TODAY Day 1 (got ${sDone && sDone.state}, completedTodayDay=${sDone && sDone.completedTodayDay})`);

    // State 4: WARMUP on next calendar day when due SRS >= WARMUP_MIN_DUE (3)
    const sWarm = dbDone.resolveTodayState(days, stages, tomorrowStr);
    assert(sWarm && sWarm.state === 'READY' && sWarm.day && sWarm.day.day === 2, `resolveTodayState next day with 0 due -> READY Day 2 (got ${sWarm && sWarm.state} day=${sWarm && sWarm.day && sWarm.day.day})`);
    dbDone.reviewVocabCard({ word: 'craft kit', en: 'craft kit', vi: 'bộ làm thủ công', day: 1 }, 1, { today: passDateStr });
    const sWarmFolded = dbDone.resolveTodayState(days, stages, tomorrowStr);
    assert(sWarmFolded && sWarmFolded.state === 'READY' && sWarmFolded.dueSummary && sWarmFolded.dueSummary.totalDue === 1, `resolveTodayState next day with 1 due card (< WARMUP_MIN_DUE=3) folds silently into READY (got ${sWarmFolded && sWarmFolded.state})`);
    dbDone.reviewVocabCard({ word: 'leisure activity', en: 'leisure activity', vi: 'hoạt động rảnh rỗi', day: 1 }, 1, { today: passDateStr });
    dbDone.reviewVocabCard({ word: 'board game', en: 'board game', vi: 'trò chơi bàn cờ', day: 1 }, 1, { today: passDateStr });
    const sWarm2 = dbDone.resolveTodayState(days, stages, tomorrowStr);
    assert(sWarm2 && sWarm2.state === 'WARMUP' && sWarm2.dueSummary && sWarm2.dueSummary.totalDue >= 3, `resolveTodayState next day with >= 3 due cards -> WARMUP (got ${sWarm2 && sWarm2.state}, due=${sWarm2 && sWarm2.dueSummary && sWarm2.dueSummary.totalDue})`);

    // Telemetry: getVocabBoxDistribution & getWeeklyCadence & backup round-trip
    const distBox = dbDone.getVocabBoxDistribution();
    assert(distBox && Array.isArray(distBox.counts) && distBox.counts.length === 5 && distBox.totalTracked === 3, `getVocabBoxDistribution returns 5-box counts (totalTracked=${distBox && distBox.totalTracked})`);
    const week = dbDone.getWeeklyCadence(passDateStr);
    assert(Array.isArray(week) && week.length === 7 && week[0].label === 'T2' && week[6].label === 'CN', `getWeeklyCadence returns 7 Mon-Sun entries T2..CN`);

    // Backup validator accepts steps/lastTab on drafts and completedAt/completedDate on dayScores
    dbDone.markLessonStep(2, 'grammar', { lastTab: 'grammar' });
    const bk = dbDone.buildBackupObject();
    const vRes = dbDone.validateBackupObject(bk);
    assert(vRes && vRes.ok, `validateBackupObject accepts v6 drafts.steps/lastTab & dayScores.completedAt/completedDate (${vRes && vRes.error || 'ok'})`);
  }

  /* --------------------------------------------------------------------------
   * 10. v7 Swipe Deck, Sync-Safe Pending Buffer & Living Botanical Terrarium
   * -------------------------------------------------------------------------- */
  section('10. v7 Swipe Deck, Sync-Safe Pending Buffer & Living Botanical Terrarium');

  const EngSwipeDeck = require(path.join(ROOT, 'assets/swipe-deck.js'));
  const EngTerrarium = require(path.join(ROOT, 'assets/terrarium.js'));

  // 10.1 EngSwipeDeck.mapSwipe Truth Table
  {
    const introLeft1 = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: true, isNewWord: true, lapsedThisSession: false, leftCountThisSession: 0 });
    assert(
      introLeft1.rating === null && introLeft1.requeue === true && introLeft1.park === false && introLeft1.shouldLogCard === false,
      `mapSwipe intro-left (1st): no DB write & requeue (got ${JSON.stringify(introLeft1)})`
    );

    const introLeft2 = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: true, isNewWord: true, lapsedThisSession: false, leftCountThisSession: 1 });
    assert(
      introLeft2.rating === null && introLeft2.requeue === true && introLeft2.park === false && introLeft2.shouldLogCard === false,
      `mapSwipe intro-left (2nd): no DB write & requeue (got ${JSON.stringify(introLeft2)})`
    );

    const introLeft3 = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: true, isNewWord: true, lapsedThisSession: false, leftCountThisSession: 2 });
    assert(
      introLeft3.rating === null && introLeft3.requeue === false && introLeft3.park === true && introLeft3.shouldLogCard === false,
      `mapSwipe intro-left (3rd): parks card for tomorrow with 0 DB write & no requeue (got ${JSON.stringify(introLeft3)})`
    );

    const introRight = EngSwipeDeck.mapSwipe({ dir: 'right', isIntro: true, isNewWord: true, lapsedThisSession: false, leftCountThisSession: 0 });
    assert(
      introRight.rating === 3 && introRight.requeue === false && introRight.park === false && introRight.shouldLogCard === true,
      `mapSwipe intro-right: rating 3 Good + log card (got ${JSON.stringify(introRight)})`
    );

    const revFirstLeft = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: false, isNewWord: false, lapsedThisSession: false, leftCountThisSession: 0 });
    assert(
      revFirstLeft.rating === 1 && revFirstLeft.requeue === true && revFirstLeft.park === false && revFirstLeft.shouldLogCard === true,
      `mapSwipe review 1st left: rating 1 Again + requeue + log card (got ${JSON.stringify(revFirstLeft)})`
    );

    const revSecondLeft = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: false, isNewWord: false, lapsedThisSession: true, leftCountThisSession: 1 });
    assert(
      revSecondLeft.rating === null && revSecondLeft.requeue === true && revSecondLeft.park === false && revSecondLeft.shouldLogCard === false,
      `mapSwipe review 2nd left (already lapsed): requeue without duplicate lapse DB write (got ${JSON.stringify(revSecondLeft)})`
    );

    const revThirdLeft = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: false, isNewWord: false, lapsedThisSession: true, leftCountThisSession: 2 });
    assert(
      revThirdLeft.rating === null && revThirdLeft.requeue === false && revThirdLeft.park === true && revThirdLeft.shouldLogCard === false,
      `mapSwipe review 3rd left: parks card ("Để dành ngày mai") with no further requeue (got ${JSON.stringify(revThirdLeft)})`
    );

    const revRightAfterLapse = EngSwipeDeck.mapSwipe({ dir: 'right', isIntro: false, isNewWord: false, lapsedThisSession: true, leftCountThisSession: 1 });
    assert(
      revRightAfterLapse.rating === 2 && revRightAfterLapse.requeue === false && revRightAfterLapse.park === false && revRightAfterLapse.shouldLogCard === false,
      `mapSwipe review right after lapse: rating 2 Hard + shouldLogCard=false / skipCardLog=true (got ${JSON.stringify(revRightAfterLapse)})`
    );

    const revNormalRight = EngSwipeDeck.mapSwipe({ dir: 'right', isIntro: false, isNewWord: false, lapsedThisSession: false, leftCountThisSession: 0 });
    assert(
      revNormalRight.rating === 3 && revNormalRight.requeue === false && revNormalRight.park === false && revNormalRight.shouldLogCard === true,
      `mapSwipe normal review right: rating 3 Good + log card (got ${JSON.stringify(revNormalRight)})`
    );
  }

  // 10.2 Sync-Safe Pending-Commit Buffer Undo Test & Single Card-Log Per Session
  {
    const dbSrc = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
    const store = {};
    const undoCtx = {
      console, setTimeout, clearTimeout, queueMicrotask,
      Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL, TextEncoder,
      document: { documentElement: { setAttribute() {}, getAttribute() { return 'light'; } } },
      navigator: {},
      location: { protocol: 'https:', search: '', hash: '' },
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {},
      localStorage: {
        getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; }
      }
    };
    undoCtx.window = undoCtx; undoCtx.self = undoCtx; undoCtx.globalThis = undoCtx;
    vm.createContext(undoCtx);
    vm.runInContext(dbSrc, undoCtx);
    await undoCtx.EngDB.ready;
    undoCtx.EngDB.registerCoreVocab(allCoreVocab);

    const today = '2026-12-10';
    const seedDay = '2026-12-09';
    const sampleWords = allCoreVocab.slice(0, 4);
    undoCtx.EngDB.seedVocabForDay(sampleWords, 1, 'A1', { today: seedDay });

    const snapState = () => {
      const bk = undoCtx.EngDB.buildBackupObject();
      const sm = undoCtx.EngDB.getSyncMeta();
      return {
        vocabSrs: JSON.stringify(bk.vocabSrs),
        studyLogs: JSON.stringify(bk.studyLogs),
        changeSeq: sm.changeSeq,
        lastHlc: sm.lastHlc
      };
    };

    const liveAnnouncements = [];
    const mockContainer = {
      innerHTML: '',
      addEventListener() {},
      removeEventListener() {},
      querySelector(sel) {
        if (sel === '.swipe-live') {
          return {
            set textContent(v) { if (v) liveAnnouncements.push(String(v)); },
            get textContent() { return liveAnnouncements[liveAnnouncements.length - 1] || ''; }
          };
        }
        return null;
      }
    };

    let dbCommitCalls = 0;
    const ctrl = EngSwipeDeck.createController({
      container: mockContainer,
      items: sampleWords,
      isIntro: false,
      isNewWord: () => false,
      getBox: () => 1,
      animate: false,
      pendingDelayMs: 60000,
      flashRevealMs: 0,
      dwellMs: 0,
      onCommit: (card, decision) => {
        if (decision && decision.rating != null) {
          dbCommitCalls++;
          undoCtx.EngDB.reviewVocabCard(card, decision.rating, {
            today,
            skipCardLog: !decision.shouldLogCard
          });
        }
      }
    });

    const beforeSwipe = snapState();
    assert(ctrl.swipe('right') === true, 'ctrl.swipe("right") succeeds on Card 1');
    assert(ctrl.getState().hasPending === true && dbCommitCalls === 0, 'Pending-Commit Buffer holds swipe without touching EngDB');
    assert(ctrl.undo() === true, 'ctrl.undo() cancels buffered swipe');
    const afterUndo = snapState();
    assert(
      dbCommitCalls === 0 &&
      afterUndo.vocabSrs === beforeSwipe.vocabSrs &&
      afterUndo.studyLogs === beforeSwipe.studyLogs &&
      afterUndo.changeSeq === beforeSwipe.changeSeq &&
      afterUndo.lastHlc === beforeSwipe.lastHlc,
      'Swipe -> Undo leaves vocabSrs, studyLogs, syncMeta.changeSeq, and lastHlc 100% byte-identical (0 DB writes)'
    );

    // Swipe Card 1 -> Swipe Card 2 flushes Card 1 with exactly 1 DB write
    ctrl.swipe('right');
    assert(dbCommitCalls === 0, 'Card 1 buffered before Card 2 swipe');
    ctrl.swipe('right');
    const afterSecondSwipe = snapState();
    assert(
      dbCommitCalls === 1 && afterSecondSwipe.changeSeq === beforeSwipe.changeSeq + 1,
      `Swiping next card flushes previous card with exactly 1 DB write (dbCommitCalls=${dbCommitCalls}, seqDelta=${afterSecondSwipe.changeSeq - beforeSwipe.changeSeq})`
    );

    // Card 3 lapses (left -> rating 1 + log 1), requeues, lapses 2nd time (left -> rating null, 0 write), then recovers later (right -> rating 2 + skipCardLog: true)
    // Card 4 parks on 3rd left ("Để dành ngày mai")
    ctrl.swipe('left'); // Card 3: 1st left (flushes Card 2 -> dbCommitCalls=2; stages Card 3 rating=1, shouldLogCard=true)
    ctrl.swipe('left'); // Card 4: 1st left (flushes Card 3 -> dbCommitCalls=3; stages Card 4 rating=1, shouldLogCard=true)
    ctrl.swipe('left'); // Card 3: 2nd left (flushes Card 4 -> dbCommitCalls=4; stages Card 3 rating=null, shouldLogCard=false)
    ctrl.swipe('left'); // Card 4: 2nd left (flushes Card 3 no-op -> dbCommitCalls=4; stages Card 4 rating=null)
    ctrl.swipe('right'); // Card 3: recovery right! (flushes Card 4 no-op -> stages Card 3 rating=2 Hard, shouldLogCard=false)
    ctrl.swipe('left'); // Card 4: 3rd left -> parks "Để dành ngày mai"! (flushes Card 3 Hard -> dbCommitCalls=5; session finishes & flushes!)

    const finalLog = undoCtx.EngDB.getTodayStudyLog(today);
    const card3Rec = undoCtx.EngDB.getVocabSrsRecord(sampleWords[2].en);
    const finalState = ctrl.getState();
    assert(
      finalLog.cardsReviewed === 4,
      `logReviewedCards increments exactly once per unique card (4 cards => 4, even after lapse + requeue + Hard recovery; got ${finalLog.cardsReviewed})`
    );
    assert(
      card3Rec && card3Rec.lapses === 1 && card3Rec.intervalDays >= 1,
      `Lapsed + recovered Card 3 recorded 1 lapse and Hard recovery schedule (got ${JSON.stringify(card3Rec)})`
    );
    assert(
      finalState.completed === true && finalState.parkedCount === 1 && liveAnnouncements.some(a => a.includes('Để dành ngày mai') || a.includes('Hoàn thành')),
      `3rd left swipe parks card cleanly without infinite loop (parkedCount=${finalState.parkedCount}, completed=${finalState.completed})`
    );
    ctrl.destroy();
  }

  // 10.3 Second 60-Day SRS Simulation (Swipe-Only Rating Distribution: 1 Again, 2 Hard recovery, 3 Good — ZERO Rating 4 Easy)
  {
    const dbSrc = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
    const swipeSimCtx = {
      console, setTimeout, clearTimeout, queueMicrotask,
      Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL, TextEncoder,
      document: { documentElement: { setAttribute() {}, getAttribute() { return 'light'; } } },
      navigator: {},
      location: { protocol: 'https:', search: '', hash: '' },
      matchMedia: () => ({ matches: false }),
      addEventListener: () => {}
    };
    swipeSimCtx.window = swipeSimCtx; swipeSimCtx.self = swipeSimCtx; swipeSimCtx.globalThis = swipeSimCtx;
    vm.createContext(swipeSimCtx);
    vm.runInContext(dbSrc, swipeSimCtx);
    await swipeSimCtx.EngDB.ready;
    swipeSimCtx.EngDB.registerCoreVocab(allCoreVocab);

    const startDate = '2026-03-01';
    let seed = 424242;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    let maxDailyDue = 0;
    let easyRatingCalls = 0;
    const ratingsUsed = { 1: 0, 2: 0, 3: 0, 4: 0 };

    for (let dayIdx = 0; dayIdx < 60; dayIdx++) {
      const today = swipeSimCtx.EngDB.addLocalDays(startDate, dayIdx);
      const curDay = curriculum.days[dayIdx];

      // Step 1 Intro swipe on odd days: new words introduced via swipe deck (intro-left has 0 DB write, intro-right commits rating 3 Good)
      if (!curDay.isPractice && Array.isArray(curDay.vocab) && curDay.vocab.length) {
        for (const v of curDay.vocab) {
          const introDecision = EngSwipeDeck.mapSwipe({
            dir: 'right',
            isIntro: true,
            isNewWord: true,
            lapsedThisSession: false,
            leftCountThisSession: 0
          });
          if (introDecision.rating === 4) easyRatingCalls++;
          ratingsUsed[introDecision.rating]++;
          swipeSimCtx.EngDB.reviewVocabCard({ ...v, day: curDay.day, cefr: curDay.cefr }, introDecision.rating, {
            today,
            skipCardLog: !introDecision.shouldLogCard
          });
        }
      }

      // Daily SRS review queue (cap 40) graded strictly with swipe outcomes (left -> 1 Again + same-session recovery right -> 2 Hard; or direct right -> 3 Good)
      const q = swipeSimCtx.EngDB.getUnifiedReviewQueue({ cap: 40, catchUp: true, today });
      if (q.items.length > maxDailyDue) maxDailyDue = q.items.length;

      for (const item of q.items) {
        const recalledFirstTry = rand() >= 0.16;
        if (recalledFirstTry) {
          const dRight = EngSwipeDeck.mapSwipe({ dir: 'right', isIntro: false, isNewWord: false, lapsedThisSession: false, leftCountThisSession: 0 });
          if (dRight.rating === 4) easyRatingCalls++;
          ratingsUsed[dRight.rating]++;
          swipeSimCtx.EngDB.reviewVocabCard(item.record, dRight.rating, { today, skipCardLog: !dRight.shouldLogCard });
        } else {
          // 1st swipe left -> Again (rating 1)
          const dLeft = EngSwipeDeck.mapSwipe({ dir: 'left', isIntro: false, isNewWord: false, lapsedThisSession: false, leftCountThisSession: 0 });
          ratingsUsed[dLeft.rating]++;
          swipeSimCtx.EngDB.reviewVocabCard(item.record, dLeft.rating, { today, skipCardLog: !dLeft.shouldLogCard });

          // Requeued in same session: 85% recover with right -> Hard (rating 2, skipCardLog: true), 15% park after 3rd left
          if (rand() < 0.85) {
            const dRecover = EngSwipeDeck.mapSwipe({ dir: 'right', isIntro: false, isNewWord: false, lapsedThisSession: true, leftCountThisSession: 1 });
            if (dRecover.rating === 4) easyRatingCalls++;
            ratingsUsed[dRecover.rating]++;
            swipeSimCtx.EngDB.reviewVocabCard(item.record, dRecover.rating, { today, skipCardLog: !dRecover.shouldLogCard });
          }
        }
      }
      swipeSimCtx.EngDB.logStudyMinutes(18, { sessionComplete: true, today });
    }

    const boxDist = swipeSimCtx.EngDB.getVocabBoxDistribution();
    const box1Count = boxDist.counts[0];
    const graduatedCount = boxDist.counts[1] + boxDist.counts[2] + boxDist.counts[3] + boxDist.counts[4];
    const box3PlusCount = boxDist.counts[2] + boxDist.counts[3] + boxDist.counts[4];
    assert(easyRatingCalls === 0 && ratingsUsed[4] === 0, `Swipe 60-day SRS simulation uses ZERO rating-4 Easy calls (ratings=${JSON.stringify(ratingsUsed)})`);
    assert(maxDailyDue <= 40, `Swipe 60-day SRS simulation keeps maxDailyDue <= 40 without Easy button (maxDailyDue=${maxDailyDue})`);
    assert(
      graduatedCount > box1Count && box3PlusCount >= 120,
      `Swipe 60-day SRS simulation graduates cards steadily out of Box 1 with no Box-1 trap (boxes=${JSON.stringify(boxDist.counts)})`
    );
    console.log(`  60-Day Swipe-Only SRS Simulation: maxDailyDue=${maxDailyDue}/40, boxes=${JSON.stringify(boxDist.counts)}, ratings=${JSON.stringify(ratingsUsed)}`);
  }

  // 10.4 Static CSP & Anti-Slop Checks on assets/swipe-deck.js and assets/terrarium.js
  for (const v7Rel of ['assets/swipe-deck.js', 'assets/terrarium.js']) {
    const v7Path = path.join(ROOT, v7Rel);
    assert(fs.existsSync(v7Path), `${v7Rel} exists on disk`);
    const src = fs.readFileSync(v7Path, 'utf8');
    assert(!/setAttribute\s*\(\s*['"]style['"]/i.test(src), `${v7Rel} has 0 setAttribute('style', ...)`);
    assert(!/\.style\.cssText\b/.test(src), `${v7Rel} has 0 .style.cssText`);
    assert(!/\.style\.transform\b/.test(src), `${v7Rel} has 0 .style.transform`);
    assert(!/\.style\.width\b/.test(src), `${v7Rel} has 0 .style.width`);
    assert(!/<linearGradient\b/i.test(src), `${v7Rel} has 0 <linearGradient`);
    assert(!/<radialGradient\b/i.test(src), `${v7Rel} has 0 <radialGradient`);
    assert(!/\bcreateLinearGradient\b/.test(src), `${v7Rel} has 0 createLinearGradient`);
    assert(!/\bcreateRadialGradient\b/.test(src), `${v7Rel} has 0 createRadialGradient`);
    assert(!/backdrop-filter/i.test(src), `${v7Rel} has 0 backdrop-filter`);
    assert(!SLOP_EMOJI_RE.test(src), `${v7Rel} has 0 banned AI-slop emojis`);
    assert(!/<[a-z][^>]*\b(?:style|on[a-z]+)\s*=/i.test(src), `${v7Rel} has 0 inline style= or on*= attributes in HTML templates`);
  }

  // 10.5 Build & Service Worker Precache Check for swipe-deck.<hash>.js and terrarium.<hash>.js
  {
    const distAssetNames = fs.readdirSync(path.join(DIST, 'assets'));
    const hashedSwipe = distAssetNames.find(f => /^swipe-deck\.[a-f0-9]{8}\.js$/.test(f));
    const hashedTerrarium = distAssetNames.find(f => /^terrarium\.[a-f0-9]{8}\.js$/.test(f));
    assert(!!hashedSwipe, `dist/assets/ emits content-hashed swipe-deck.<hash>.js (${hashedSwipe || 'missing'})`);
    assert(!!hashedTerrarium, `dist/assets/ emits content-hashed terrarium.<hash>.js (${hashedTerrarium || 'missing'})`);
    assert(hashedSwipe && distCoreAssets.includes('assets/' + hashedSwipe), `dist/sw.js CORE_ASSETS includes assets/${hashedSwipe}`);
    assert(hashedTerrarium && distCoreAssets.includes('assets/' + hashedTerrarium), `dist/sw.js CORE_ASSETS includes assets/${hashedTerrarium}`);
    assert(hashedSwipe && distIndexHtml.includes('assets/' + hashedSwipe) && distLessonHtml.includes('assets/' + hashedSwipe), 'Both dist/index.html and dist/lesson.html load hashed swipe-deck.js');
    assert(hashedTerrarium && distIndexHtml.includes('assets/' + hashedTerrarium), 'dist/index.html loads hashed terrarium.js');
  }

  // 10.6 EngTerrarium Decoupled Growth & Privacy Checks
  {
    // Exact monotonic mapping: 0 -> 0, 1-2 -> 1, 3-6 -> 2, 7-13 -> 3, 14-29 -> 4, 30+ -> 5
    const expectedPairs = [
      [0, 0], [1, 1], [2, 1], [3, 2], [6, 2],
      [7, 3], [13, 3], [14, 4], [29, 4], [30, 5], [90, 5], [180, 5]
    ];
    for (const [days, expStage] of expectedPairs) {
      assert(EngTerrarium.stageForDays(days) === expStage, `EngTerrarium.stageForDays(${days}) === ${expStage} (got ${EngTerrarium.stageForDays(days)})`);
    }
    let monotonicOk = true;
    for (let d = 0; d <= 200; d++) {
      if (EngTerrarium.stageForDays(d) > EngTerrarium.stageForDays(d + 1)) monotonicOk = false;
    }
    assert(monotonicOk, 'EngTerrarium.stageForDays(d) is strictly non-decreasing (tree NEVER shrinks)');

    // 30-day cumulative learner who lapses 3 days (streak = 0) stays Stage 5 with vitality = 'dry'
    const makeTerrariumDomEl = () => {
      const attrs = {};
      const childrenBySel = {
        '.terrarium-scene': { setAttribute(k, v) { this[k] = v; }, querySelector() { return null; } },
        '.terrarium-stage-label': { textContent: '' },
        '.terrarium-hint': { textContent: '', classList: { add() {}, remove() {} } },
        '.terrarium-svg': {}
      };
      return {
        className: 'terrarium-stage',
        innerHTML: '',
        isConnected: true,
        classList: { add() {}, remove() {}, toggle() {} },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        removeAttribute(k) { delete attrs[k]; },
        querySelector(sel) { return childrenBySel[sel] || null; },
        _attrs: attrs,
        _children: childrenBySel
      };
    };

    const terrEl = makeTerrariumDomEl();
    EngTerrarium.mount(terrEl, {
      cumulativeDays: 30,
      streak: 0,
      freezes: 0,
      lapsedDays: 3,
      protectedByFreeze: false,
      sky: 'day',
      skipWeatherFetch: true
    });
    assert(
      terrEl.getAttribute('data-stage') === '5' && terrEl.getAttribute('data-vitality') === 'dry',
      `30-day cumulative learner after 3-day lapse (streak=0) stays Stage 5 with vitality="dry" (stage=${terrEl.getAttribute('data-stage')}, vitality=${terrEl.getAttribute('data-vitality')})`
    );
    assert(
      terrEl._children['.terrarium-hint'].textContent.includes('tưới xanh lại cây'),
      `Dry terrarium displays gentle watering prompt ("${terrEl._children['.terrarium-hint'].textContent}")`
    );

    // Completing 1 lesson immediately restores vitality="fresh" at Stage 5
    EngTerrarium.update(terrEl, {
      cumulativeDays: 31,
      streak: 1,
      freezes: 0,
      lapsedDays: 0,
      sky: 'night',
      skipWeatherFetch: true
    });
    assert(
      terrEl.getAttribute('data-stage') === '5' && terrEl.getAttribute('data-vitality') === 'fresh' && terrEl.getAttribute('data-sky') === 'night',
      'Completing 1 lesson immediately restores Stage 5 terrarium to vitality="fresh"'
    );

    // DB.getCumulativeStudyDays() counts distinct active days accurately
    const cumDaysCount = EngDB.getCumulativeStudyDays({
      '2026-11-01': { minutes: 20, sessions: 1, cardsReviewed: 10 },
      '2026-11-02': { minutes: 0, sessions: 0, cardsReviewed: 0 }, // inactive row -> ignored
      '2026-11-05': { minutes: 0, sessions: 0, cardsReviewed: 6 }, // SRS review only -> active
      '2026-11-12': { minutes: 15, sessions: 0, cardsReviewed: 0 }, // study minutes -> active
      '2026-11-20': { minutes: 0, sessions: 1, cardsReviewed: 0 }  // completed session -> active
    });
    assert(cumDaysCount === 4, `EngDB.getCumulativeStudyDays counts 4 distinct active study days and ignores zero-activity rows (got ${cumDaysCount})`);

    // formatWeatherLabel NEVER outputs any city/location name even if injected into payload
    const forbiddenCities = ['Hà Nội', 'Hanoi', 'Ho Chi Minh', 'Saigon', 'Da Nang', 'Can Tho'];
    const weatherCases = [
      { ok: true, fallback: false, condition: 'rain', tempC: 27, isDay: true, city: 'Hà Nội', location: 'Hanoi' },
      { ok: true, fallback: false, condition: 'clear', tempC: 24, isDay: false, city: 'Ho Chi Minh' },
      { ok: true, fallback: true, condition: 'clear', tempC: null, isDay: null, city: 'Da Nang' }
    ];
    for (const wc of weatherCases) {
      for (const sky of ['dawn', 'day', 'dusk', 'night']) {
        const lbl = EngTerrarium.formatWeatherLabel(wc, sky);
        const leakedCity = forbiddenCities.some(c => lbl.toLowerCase().includes(c.toLowerCase()));
        assert(!leakedCity && lbl.length > 0, `formatWeatherLabel never outputs city name ("${lbl}")`);
      }
    }
  }

  /* --------------------------------------------------------------------------
   * 11. v8 DeepMind Frontend Design & Multi-Column Study Workbenches
   * -------------------------------------------------------------------------- */
  section('11. v8 DeepMind Frontend Design & Multi-Column Study Workbenches');

  {
    const indexSrc = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const lessonSrc = fs.readFileSync(path.join(ROOT, 'lesson.html'), 'utf8');
    const styleRaw = fs.readFileSync(path.join(ROOT, 'assets/style.css'), 'utf8');
    const styleClean = styleRaw.replace(/\/\*[\s\S]*?\*\//g, '');

    // 11.1 #view-today Asymmetric Bento Grid & Zero Pre-Heading Eyebrow above h1#today-title
    const viewTodayMatch = indexSrc.match(/<section[^>]*\bid="view-today"[^>]*>([\s\S]*?)<\/section>\s*<!--\s*TAB 2/i);
    const viewTodayHtml = viewTodayMatch ? viewTodayMatch[1] : indexSrc;
    assert(/\bclass="[^"]*\btoday-bento-grid\b/.test(viewTodayHtml), '#view-today contains .today-bento-grid');
    assert(/\bclass="[^"]*\btoday-primary-col\b/.test(viewTodayHtml), '#view-today contains .today-primary-col');
    assert(/\bclass="[^"]*\btoday-companion-col\b/.test(viewTodayHtml), '#view-today contains .today-companion-col');
    assert(/\bclass="[^"]*\bstage-submeta-row\b/.test(viewTodayHtml), '#view-today contains post-heading .stage-submeta-row');

    const headingBlockMatch = viewTodayHtml.match(/<div\s+class="stage-heading-block">([\s\S]*?)<\/div>/i);
    const headingBlockHtml = headingBlockMatch ? headingBlockMatch[1] : '';
    const h1Pos = headingBlockHtml.search(/<h1[^>]*\bid="today-title"/i);
    const submetaPos = headingBlockHtml.search(/\bstage-submeta-row\b/i);
    const beforeH1 = h1Pos >= 0 ? headingBlockHtml.slice(0, h1Pos) : viewTodayHtml;
    assert(
      !/stage-panel-eyebrow/.test(viewTodayHtml) && !/eyebrow|kicker/i.test(beforeH1) && h1Pos >= 0 && submetaPos > h1Pos,
      '#view-today has ZERO .stage-panel-eyebrow above h1#today-title and places .stage-submeta-row after <h1>'
    );

    // 11.2 lesson.html Unified Step 1 Control Bar & 2-Column Step 3 / Step 4 Workbenches
    assert(/\bclass="[^"]*\bvocab-workbench-bar\b/.test(lessonSrc), 'lesson.html contains .vocab-workbench-bar');
    assert(/\bid="vocab-recall-slot"/.test(lessonSrc), 'lesson.html contains #vocab-recall-slot');
    assert(/\bclass="[^"]*\bdialogue-workbench\b/.test(lessonSrc), 'lesson.html contains .dialogue-workbench');
    assert(/\bclass="[^"]*\bdialogue-rail\b/.test(lessonSrc), 'lesson.html contains .dialogue-rail');
    assert(/\bclass="[^"]*\bpractice-workbench\b/.test(lessonSrc), 'lesson.html contains .practice-workbench');
    assert(/\bclass="[^"]*\bpractice-rail\b/.test(lessonSrc), 'lesson.html contains .practice-rail');

    // 11.3 assets/style.css DeepMind Surface Tokens, Container Scale & Anti-Clutter Invariants
    const rootBlockMatch = styleClean.match(/:root\s*\{([\s\S]*?)\}/);
    const darkBlockMatch = styleClean.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\}/);
    const rootCss = rootBlockMatch ? rootBlockMatch[1] : '';
    const darkCss = darkBlockMatch ? darkBlockMatch[1] : '';

    assert(/--bg\s*:\s*#F6F4EC\b/i.test(rootCss), 'assets/style.css :root enforces Warm Sunlit Paper --bg: #F6F4EC');
    assert(/--bg\s*:\s*#111521\b/i.test(darkCss), 'assets/style.css [data-theme="dark"] enforces Warm Twilight Ink --bg: #111521');
    assert(/--container\s*:\s*1360px\b/i.test(rootCss), 'assets/style.css :root enforces --container: 1360px');

    const gradientHits = styleClean.match(/(?:repeating-)?(?:linear|radial|conic)-gradient\s*\(/gi) || [];
    assert(gradientHits.length === 0, `assets/style.css enforces 0 CSS gradients (found ${gradientHits.length})`);

    const backdropHits = styleClean.match(/(?:-webkit-)?backdrop-filter\s*:/gi) || [];
    assert(backdropHits.length === 0, `assets/style.css enforces 0 backdrop-filter declarations (found ${backdropHits.length})`);

    const transitionAllHits = styleClean.match(/transition\s*:\s*all\b/gi) || [];
    assert(transitionAllHits.length === 0, `assets/style.css enforces 0 transition: all declarations (found ${transitionAllHits.length})`);

    const uppercaseHits = styleClean.match(/text-transform\s*:\s*uppercase\b/gi) || [];
    assert(uppercaseHits.length === 0, `assets/style.css enforces 0 text-transform: uppercase declarations (found ${uppercaseHits.length})`);

    const fontSizeDecls = [...styleClean.matchAll(/font-size\s*:\s*([^;}]+)/gi)].map(m => m[1].trim());
    const sub13pxFontDecls = [];
    for (const decl of fontSizeDecls) {
      for (const rm of decl.matchAll(/([0-9]*\.?[0-9]+)\s*rem\b/gi)) {
        if (parseFloat(rm[1]) < 0.8125) sub13pxFontDecls.push(decl);
      }
      for (const pm of decl.matchAll(/([0-9]*\.?[0-9]+)\s*px\b/gi)) {
        if (parseFloat(pm[1]) < 13) sub13pxFontDecls.push(decl);
      }
    }
    assert(
      fontSizeDecls.length > 0 && sub13pxFontDecls.length === 0,
      `assets/style.css enforces 0 font-size declarations < 0.8125rem / 13px (checked ${fontSizeDecls.length}, violations: ${sub13pxFontDecls.join(', ') || 'none'})`
    );

    // 11.4 Copy hygiene: 0 em-dashes or spaced en-dashes across v8 HTML/JS surfaces
    for (const rel of ['index.html', 'lesson.html', 'assets/app.js', 'assets/lesson.js', 'assets/terrarium.js', 'assets/vocab-concepts.js']) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const stripped = rel.endsWith('.html')
        ? raw.replace(/<!--[\s\S]*?-->/g, '')
        : raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      assert(!/\u2014/.test(stripped), `${rel} contains 0 em-dashes in UI markup/code`);
      assert(!/\s\u2013\s/.test(stripped), `${rel} contains 0 spaced en-dashes in UI markup/code`);
    }
  }

  console.log('\n==================================================');
  console.log(`Test Summary: ${passed} passed, ${failed} failed`);
  console.log('==================================================');
  process.exit(failed > 0 ? 1 : 0);
})().catch(err => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
