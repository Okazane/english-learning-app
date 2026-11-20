#!/usr/bin/env node
/**
 * Comprehensive Offline PWA, IndexedDB/Backup Schema & Security Test Suite
 * Run: node scripts/test-offline-and-security.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const curriculum = require('../data/curriculum.js');
const EngDB = require('../assets/db.js');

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

const validUrls = [
  '',
  '   ',
  'https://script.google.com/macros/s/AKfycbx_1234567890-AbCdEfGhIjKlMnOpQrStUvWxYz/exec'
];
for (const u of validUrls) {
  const res = EngDB.validateSyncUrl(u);
  assert(res.ok === true, `Expected valid syncUrl to pass: ${JSON.stringify(u)}`);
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
  assert(res.ok === false && res.message.length > 10, `Expected invalid syncUrl to be rejected with Vietnamese message: ${u}`);
}

/* --------------------------------------------------------------------------
 * 3. Mistake Bank SRS, Contraction Grading & .json Backup Validator
 * -------------------------------------------------------------------------- */
section('3. Mistake Bank SRS & .json Backup Schema Validation');

// Exercise Mistake Bank & state mutations
EngDB.updateProfile({ name: 'Học Viên Test', theme: 'dark', lastDay: 5, syncUrl: '' });
EngDB.recordDayScore(1, 32, 35, true);
EngDB.toggleVocabMastered('accomplish', { day: 121, cefr: 'B2' });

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

// Promote once from lesson -> box 2 (still unresolved for SRS confirmation)
const promoted1 = EngDB.promoteMistakeFromLesson('d1-fill-0');
assert(promoted1.box === 2 && promoted1.resolved === false, 'First lesson retry promotes mistake to SRS box 2');

// Review wrong in modal -> resets to box 1
const wrongReview = EngDB.submitMistakeReview('d1-fill-0', 'was');
assert(wrongReview.ok === false && wrongReview.mistake.box === 1 && wrongReview.mistake.wrongCount === 3, 'Wrong modal review increments wrongCount and resets box to 1');

// Review right in modal -> promotes & resolves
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

// Export valid backup JSON & validate
const validExportObj = EngDB.buildBackupObject();
const validExportJson = JSON.stringify(validExportObj, null, 2);
const validCheck = EngDB.validateBackupJson(validExportJson);
assert(validCheck.ok === true, 'Valid exported .json backup passes validateBackupJson');

// Reject prototype pollution vectors
const pollutionPayloads = [
  '{"__proto__":{"polluted":true},"app":"english-learning-app","schemaVersion":1,"profile":{"name":"A","theme":"light","streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[]}',
  '{"app":"english-learning-app","schemaVersion":1,"profile":{"name":"A","theme":"light","constructor":{"prototype":{"polluted":true}},"streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[]}',
  '{"app":"english-learning-app","schemaVersion":1,"profile":{"name":"A","theme":"light","prototype":{"polluted":true},"streak":{"count":0,"last":null},"lastDay":0,"syncUrl":""},"dayScores":[],"vocabSrs":[],"mistakes":[]}'
];
for (const raw of pollutionPayloads) {
  const res = EngDB.validateBackupJson(raw);
  assert(res.ok === false, 'Prototype pollution JSON payload rejected');
  assert(({}).polluted === undefined, 'Object.prototype remains completely unpolluted');
}

// Also test direct object with own __proto__ property
const craftedObj = JSON.parse('{"__proto__":{"polluted":1},"app":"english-learning-app","schemaVersion":1}');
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
    name: 'unexpected root property',
    obj: Object.assign({}, validExportObj, { extraField: 123 })
  }
];

for (const b of badBackups) {
  const res = b.raw !== undefined ? EngDB.validateBackupJson(b.raw) : EngDB.validateBackupJson(JSON.stringify(b.obj));
  assert(res.ok === false, `Bad backup "${b.name}" rejected (${res.error || 'no error'})`);
}

/* --------------------------------------------------------------------------
 * 4. Offline-First HTML, Fonts, Manifest Icons, SW Precache & CSP Verification
 * -------------------------------------------------------------------------- */
section('4. 100% Offline Assets, Zero Inline Scripts, Manifest Icons & SW Audit');

for (const htmlFile of ['index.html', 'lesson.html']) {
  const fullPath = path.join(ROOT, htmlFile);
  const html = fs.readFileSync(fullPath, 'utf8');

  assert(!/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(html), `${htmlFile} has zero Google Fonts links`);
  const htmlWithoutSvgNsAndPlaceholder = html
    .replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')
    .replace(/placeholder="https:\/\/script\.google\.com[^"]*"/g, '');
  assert(!/https?:\/\//i.test(htmlWithoutSvgNsAndPlaceholder), `${htmlFile} has zero external HTTP(S) resource URLs`);
  assert(!/\bon[a-z]+\s*=/i.test(html), `${htmlFile} has zero inline event handler attributes`);

  // Verify every <script> tag has external src and empty body (zero inline script!)
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  let scriptCount = 0;
  while ((sm = scriptRe.exec(html)) !== null) {
    scriptCount++;
    const attrs = sm[1];
    const body = sm[2].trim();
    const srcMatch = /\bsrc="([^"]+)"/.exec(attrs);
    assert(!!srcMatch && body === '', `${htmlFile} <script> #${scriptCount} is external with empty inline body`);
    if (srcMatch) {
      const cleanRel = srcMatch[1].split('?')[0];
      assert(fs.existsSync(path.join(ROOT, cleanRel)), `${htmlFile} script exists on disk: ${cleanRel}`);
    }
  }
  assert(scriptCount >= 4, `${htmlFile} loads theme-init, curriculum, dexie, db & page script (${scriptCount} scripts)`);

  // Verify apple-touch-icon & manifest & stylesheets exist on disk
  assert(html.includes('<link rel="apple-touch-icon" href="assets/icons/icon-192.png">'), `${htmlFile} includes apple-touch-icon link`);
  const linkRe = /<link\b[^>]*\bhref="([^"]+)"/gi;
  let lm;
  while ((lm = linkRe.exec(html)) !== null) {
    const href = lm[1];
    if (href.startsWith('data:')) continue;
    const cleanHref = href.split('?')[0];
    assert(fs.existsSync(path.join(ROOT, cleanHref)), `${htmlFile} linked asset exists on disk: ${cleanHref}`);
  }
}

// Check CSS & JS files for external font/CDN URLs or LAN IPs
const codeFiles = [
  'assets/fonts.css',
  'assets/style.css',
  'assets/theme-init.js',
  'assets/db.js',
  'assets/app.js',
  'assets/lesson.js',
  'sw.js'
];
for (const rel of codeFiles) {
  const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert(!/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr|unpkg\.com|cdnjs\.cloudflare/i.test(txt), `${rel} has zero external CDN/Google Fonts dependencies`);
  assert(!/\b(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/.test(txt), `${rel} has zero hardcoded LAN IPs`);
}

// Verify URL.revokeObjectURL accompanies URL.createObjectURL in assets/db.js
const dbSource = fs.readFileSync(path.join(ROOT, 'assets/db.js'), 'utf8');
assert(dbSource.includes('URL.createObjectURL') && dbSource.includes('URL.revokeObjectURL'), 'assets/db.js revokes ObjectURLs after backup export');
assert(dbSource.includes('navigator.sendBeacon') && dbSource.includes('keepalive: true'), 'assets/db.js uses navigator.sendBeacon with keepalive fetch fallback');

// Verify fonts.css references valid .woff2 files with wOF2 magic bytes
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
assert(referencedFonts.size === 39, `Expected 39 self-hosted .woff2 subset files in fonts.css, got ${referencedFonts.size}`);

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

// Verify sw.js ASSETS all exist on disk and cover all fonts & core files
const swCode = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const swSandbox = {
  self: {
    location: { origin: 'https://example.local' },
    addEventListener: function () {},
    skipWaiting: function () {},
    clients: { claim: function () {} }
  }
};
vm.runInNewContext(swCode, swSandbox);
const swAssets = swSandbox.ASSETS || [];
assert(swAssets.length >= 52, `sw.js precaches ${swAssets.length} offline assets`);
for (const asset of swAssets) {
  const assetPath = path.join(ROOT, asset.split('?')[0]);
  assert(fs.existsSync(assetPath), `sw.js precache asset exists on disk: ${asset}`);
}
const diskFonts = fs.readdirSync(path.join(ROOT, 'assets/fonts')).filter(f => f.endsWith('.woff2'));
for (const df of diskFonts) {
  assert(swAssets.includes('assets/fonts/' + df), `sw.js ASSETS includes font assets/fonts/${df}`);
}
assert(swCode.includes('res.clone()') && swCode.includes('Response.error()'), 'sw.js uses synchronous res.clone() and Response.error() fallback');

// Verify vercel.json CSP & security headers
const vercel = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const globalRule = (vercel.headers || []).find(h => h.source === '/(.*)');
assert(!!globalRule, 'vercel.json defines global /(.*) security headers');
const hdrMap = {};
(globalRule ? globalRule.headers : []).forEach(h => { hdrMap[h.key] = h.value; });
assert(
  hdrMap['Content-Security-Policy'] &&
  hdrMap['Content-Security-Policy'].includes("default-src 'self'") &&
  hdrMap['Content-Security-Policy'].includes("script-src 'self'") &&
  hdrMap['Content-Security-Policy'].includes("font-src 'self'") &&
  hdrMap['Content-Security-Policy'].includes("object-src 'none'") &&
  hdrMap['Content-Security-Policy'].includes("frame-ancestors 'none'"),
  'vercel.json enforces strict Content-Security-Policy'
);
assert(hdrMap['X-Content-Type-Options'] === 'nosniff', 'vercel.json enforces X-Content-Type-Options: nosniff');
assert(hdrMap['Referrer-Policy'] === 'strict-origin-when-cross-origin', 'vercel.json enforces Referrer-Policy');
const swRule = (vercel.headers || []).find(h => h.source === '/sw.js');
assert(swRule && swRule.headers.some(h => h.key === 'Cache-Control' && h.value.includes('no-cache')), 'vercel.json keeps /sw.js no-cache');

/* --------------------------------------------------------------------------
 * 5. End-to-End Runtime Boot Smoke Test (index.html & lesson.html)
 * -------------------------------------------------------------------------- */
section('5. Runtime Boot Smoke Test (theme-init + curriculum + dexie + db + app/lesson)');

function makeBrowserMock(search) {
  const store = {};
  const els = {};
  function makeEl(id) {
    return {
      id: id || '',
      hidden: false,
      disabled: false,
      value: '',
      checked: false,
      textContent: '',
      innerHTML: '',
      className: '',
      style: {},
      attributes: {},
      classList: { add() {}, remove() {}, toggle() { return true; }, contains() { return false; } },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return this.attributes[k] || null; },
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
  const ctx = {
    console,
    setTimeout: () => 1,
    clearTimeout: () => {},
    Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise, URL,
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    document: {
      readyState: 'complete',
      visibilityState: 'visible',
      documentElement: makeEl('html'),
      body: makeEl('body'),
      activeElement: null,
      getElementById: id => (els[id] || (els[id] = makeEl(id))),
      createElement: tag => makeEl(tag),
      querySelector: sel => makeEl(sel),
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    navigator: {
      storage: { persist: () => Promise.resolve(true) },
      sendBeacon: () => true,
      serviceWorker: { register: () => Promise.resolve({ update() {} }) }
    },
    location: { protocol: 'https:', search: search || '', hash: '' },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    confirm: () => true
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  return { ctx, els };
}

const deskBoot = makeBrowserMock('');
for (const f of ['assets/theme-init.js', 'data/curriculum.js', 'assets/vendor/dexie.min.js', 'assets/db.js', 'assets/app.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), deskBoot.ctx);
}
assert(!!deskBoot.ctx.Dexie, 'Dexie UMD bundle loads cleanly onto window.Dexie');
assert(!!deskBoot.ctx.EngDB && !!deskBoot.ctx.EngApp, 'EngDB and EngApp initialize cleanly on index.html');
assert(deskBoot.els['roadmap-container'].innerHTML.length > 50000, 'index.html renders all 180 day cards cleanly');

const lessonBoot = makeBrowserMock('?day=83');
for (const f of ['assets/theme-init.js', 'data/curriculum.js', 'assets/vendor/dexie.min.js', 'assets/db.js', 'assets/lesson.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), lessonBoot.ctx);
}
assert(!!lessonBoot.ctx.EngLesson, 'EngLesson initializes cleanly on lesson.html?day=83');
assert(lessonBoot.els['grammar-explanation'].innerHTML.includes('<s>which emit</s>'), 'lesson.html preserves <s> strikethrough grammar formatting via sanitizeCurriculumHtml');

console.log(`\n==================================================`);
console.log(`Test Summary: ${passed} passed, ${failed} failed`);
console.log(`==================================================`);
process.exit(failed > 0 ? 1 : 0);
