#!/usr/bin/env node
/**
 * Build production static assets into dist/ for Cloudflare Workers Static Assets.
 * - Keeps scripts/, .env*, .vercel/, vercel.json, and git metadata strictly out of dist/.
 * - Supports both legacy curriculum.js (P0) and content-hashed daily JSON chunks + vocab images (P2/P5).
 * - Emits Cloudflare-compliant _headers (with explicit `! Cache-Control` overrides) and .assetsignore.
 * - Generates dist/sw.js with atomic BUILD_ID, fail-fast core precache (`cache: 'reload'`),
 *   and persistent `ela-media-v1` cache for vocabulary illustrations.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

function sha8(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function rmDirSafe(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function copyFileClean(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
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

function isSplitDataReady() {
  return fs.existsSync(path.join(ROOT, 'assets', 'data-loader.js'));
}

function extractReferencedFonts(fontsCssPath) {
  if (!fs.existsSync(fontsCssPath)) return [];
  const css = fs.readFileSync(fontsCssPath, 'utf8');
  const out = new Set();
  const re = /url\(\s*['"]?([^'")]+)['"]?\s*\)/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const raw = m[1].trim().split('?')[0].split('#')[0];
    if (!raw || raw.startsWith('data:')) continue;
    const normalized = raw.replace(/^\.?\//, '');
    if (normalized.startsWith('fonts/')) {
      out.add(normalized.slice('fonts/'.length));
    }
  }
  return Array.from(out).sort();
}

function buildHashedDataChunks(curriculum, distDir) {
  const dataOutDir = path.join(distDir, 'data');
  const daysOutDir = path.join(dataOutDir, 'days');
  ensureDir(daysOutDir);

  const dayFileMap = {};
  const daySummaries = [];
  const searchVocab = [];
  const grammarIndex = [];
  const seenVocab = new Set();

  function cleanDistText(val) {
    if (typeof val !== 'string' || !val) return val || '';
    return val
      .replace(/\s*\u2014\s*/g, ' · ')
      .replace(/\s+\u2013\s+/g, ' · ');
  }

  // Load optional vocab image/diagram manifest if generated (P5)
  const imgManifestPath = path.join(ROOT, 'data', 'vocab-images-manifest.json');
  const imgByVid = {};
  const conceptByVid = {};
  const diagramByVid = {};
  const mediaFileMap = {};
  if (fs.existsSync(imgManifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(imgManifestPath, 'utf8'));
    const mediaSrcDir = path.join(ROOT, 'media', 'vocab');
    const mediaDistDir = path.join(distDir, 'assets', 'vocab-img');
    for (const [vid, info] of Object.entries(manifest.items || manifest || {})) {
      if (!info || typeof info !== 'object') continue;
      if (info.kind === 'diagram') {
        const dObj = (info.diagram && typeof info.diagram === 'object') ? info.diagram : info;
        diagramByVid[vid] = {
          kind: 'diagram',
          diagram: {
            archetype: dObj.archetype || '',
            leftLabel: cleanDistText(dObj.leftLabel),
            rightLabel: cleanDistText(dObj.rightLabel),
            visualHint: cleanDistText(dObj.visualHint)
          }
        };
        if (info.concept && typeof info.concept === 'object') {
          diagramByVid[vid].concept = {
            category: info.concept.category || '',
            accentTone: info.concept.accentTone || '',
            iconKey: info.concept.iconKey || '',
            collocation: cleanDistText(info.concept.collocation)
          };
        }
      } else if (info.file && (!info.kind || info.kind === 'photo')) {
        const srcFile = path.join(mediaSrcDir, info.file);
        if (fs.existsSync(srcFile)) {
          const buf = fs.readFileSync(srcFile);
          const h = sha8(buf);
          const ext = path.extname(info.file) || '.webp';
          const hashedName = `${vid}.${h}${ext}`;
          copyFileClean(srcFile, path.join(mediaDistDir, hashedName));
          const relUrl = `assets/vocab-img/${hashedName}`;
          mediaFileMap[vid] = relUrl;
          imgByVid[vid] = {
            kind: 'photo',
            img: relUrl,
            imgAlt: cleanDistText(info.alt || info.en),
            imgCredit: cleanDistText(info.credit || info.author),
            imgLicense: info.license || '',
            imgSource: info.source || '',
            imgSourceUrl: info.sourceUrl || ''
          };
        }
      } else if (info.kind === 'concept' && info.concept && typeof info.concept === 'object') {
        conceptByVid[vid] = {
          kind: 'concept',
          concept: {
            category: info.concept.category || '',
            accentTone: info.concept.accentTone || '',
            iconKey: info.concept.iconKey || '',
            collocation: cleanDistText(info.concept.collocation)
          }
        };
      }
    }
  }

  function enrichVocabItem(v) {
    if (!v || !v.vid) return v;
    if (imgByVid[v.vid]) return { ...v, ...imgByVid[v.vid] };
    if (diagramByVid[v.vid]) return { ...v, ...diagramByVid[v.vid] };
    if (conceptByVid[v.vid]) return { ...v, ...conceptByVid[v.vid] };
    return v;
  }

  // Build individual day JSON files (8-19 KB each)
  for (const d of curriculum.days) {
    const dayObj = {
      ...d,
      vocab: Array.isArray(d.vocab)
        ? d.vocab.map(enrichVocabItem)
        : []
    };

    const jsonStr = JSON.stringify(dayObj);
    const h = sha8(Buffer.from(jsonStr, 'utf8'));
    const padded = String(d.day).padStart(3, '0');
    const relPath = `data/days/${padded}.${h}.json`;
    fs.writeFileSync(path.join(distDir, relPath), jsonStr, 'utf8');
    dayFileMap[d.day] = relPath;

    const ex = d.exercises || {};
    const qCount =
      (ex.multipleChoice ? ex.multipleChoice.length : 0) +
      (ex.fillBlank ? ex.fillBlank.length : 0) +
      (ex.sentenceBuild ? ex.sentenceBuild.length : 0) +
      (ex.transformation ? ex.transformation.length : 0) +
      (ex.review ? ex.review.length : 0);

    daySummaries.push({
      day: d.day,
      id: d.id,
      cefr: d.cefr,
      stage: d.stage,
      stageName: d.stageName,
      isExam: !!d.isExam,
      isPractice: !!d.isPractice,
      reviewOfDay: d.reviewOfDay || null,
      estimatedMinutes: d.estimatedMinutes || 25,
      title: d.title,
      titleShort: d.titleShort || d.title,
      titleEn: d.titleEn || '',
      dailyGoal: d.dailyGoal || '',
      grammarPoint: (d.grammar && d.grammar.point) || '',
      vocabCount: d.isPractice
        ? (Array.isArray(d.reviewVocabIds) ? d.reviewVocabIds.length : 0)
        : dayObj.vocab.length,
      dialogueLines: d.dialogue && Array.isArray(d.dialogue.lines) ? d.dialogue.lines.length : 0,
      questionCount: qCount,
      practiceCoreCount: Array.isArray(d.practiceCoreQids) ? d.practiceCoreQids.length : qCount,
      file: relPath
    });

    // Core vocab index (only non-practice days -> 1,142 core words)
    if (!d.isPractice && Array.isArray(dayObj.vocab)) {
      for (const v of dayObj.vocab) {
        const key = String(v.en || '').trim().toLowerCase();
        if (!key || seenVocab.has(key)) continue;
        seenVocab.add(key);
        const rec = {
          vid: v.vid || key,
          day: d.day,
          cefr: d.cefr,
          stage: d.stage,
          tier: v.tier || 'core',
          en: v.en,
          pos: v.pos || '',
          ipa: v.ipa || '',
          vi: v.vi || '',
          example: v.example || ''
        };
        if (v.img) {
          rec.kind = 'photo';
          rec.img = v.img;
          rec.imgAlt = v.imgAlt || v.en;
          rec.imgCredit = v.imgCredit || '';
          rec.imgLicense = v.imgLicense || '';
          rec.imgSource = v.imgSource || '';
          if (v.imgSourceUrl) rec.imgSourceUrl = v.imgSourceUrl;
        } else if (v.kind === 'diagram' || v.diagram) {
          rec.kind = 'diagram';
          rec.diagram = v.diagram || {};
          if (v.concept) rec.concept = v.concept;
        } else if (v.concept) {
          rec.kind = 'concept';
          rec.concept = v.concept;
        }
        searchVocab.push(rec);
      }
    }

    // 72 distinct core grammar topics (lesson days that are neither practice nor exam)
    if (!d.isPractice && !d.isExam && d.grammar && d.grammar.point) {
      grammarIndex.push({
        day: d.day,
        cefr: d.cefr,
        stage: d.stage,
        title: d.title,
        titleShort: d.titleShort || d.title,
        titleEn: d.titleEn || '',
        point: d.grammar.point,
        explanation: d.grammar.explanation || '',
        examples: d.grammar.examples || [],
        commonMistake: d.grammar.commonMistake || null,
        memoryTip: d.grammar.memoryTip || ''
      });
    }
  }

  // Write search-vocab.<hash>.json
  const vocabJson = JSON.stringify({ vocab: searchVocab });
  const vocabHash = sha8(Buffer.from(vocabJson, 'utf8'));
  const vocabRel = `data/search-vocab.${vocabHash}.json`;
  fs.writeFileSync(path.join(distDir, vocabRel), vocabJson, 'utf8');

  // Write grammar.<hash>.json
  const grammarJson = JSON.stringify({ topics: grammarIndex });
  const grammarHash = sha8(Buffer.from(grammarJson, 'utf8'));
  const grammarRel = `data/grammar.${grammarHash}.json`;
  fs.writeFileSync(path.join(distDir, grammarRel), grammarJson, 'utf8');

  // Optional legacy-id-map.<hash>.json for migrating old v1 positional mistake IDs
  let legacyMapRel = null;
  const legacyMapSrc = path.join(ROOT, 'data', 'legacy-id-map.json');
  if (fs.existsSync(legacyMapSrc)) {
    const legacyRaw = fs.readFileSync(legacyMapSrc, 'utf8');
    const legacyHash = sha8(Buffer.from(legacyRaw, 'utf8'));
    legacyMapRel = `data/legacy-id-map.${legacyHash}.json`;
    fs.writeFileSync(path.join(distDir, legacyMapRel), legacyRaw, 'utf8');
  }

  // v9 semantic QID revision registry (embedded in index.<hash>.json + hashed standalone chunk)
  let qidRevisionsRel = null;
  let qidRevisionsObj = {};
  const qidRevSrc = path.join(ROOT, 'data', 'qid-revisions.json');
  if (fs.existsSync(qidRevSrc)) {
    const qidRevRaw = fs.readFileSync(qidRevSrc, 'utf8');
    qidRevisionsObj = JSON.parse(qidRevRaw);
    const qidRevHash = sha8(Buffer.from(qidRevRaw, 'utf8'));
    qidRevisionsRel = `data/qid-revisions.${qidRevHash}.json`;
    fs.writeFileSync(path.join(distDir, qidRevisionsRel), qidRevRaw, 'utf8');
  }

  // Compute aggregate buildId over all generated data chunks
  const buildHash = crypto.createHash('sha256');
  buildHash.update(JSON.stringify(dayFileMap));
  buildHash.update(vocabRel);
  buildHash.update(grammarRel);
  if (legacyMapRel) buildHash.update(legacyMapRel);
  if (qidRevisionsRel) buildHash.update(qidRevisionsRel);
  const dataBuildId = buildHash.digest('hex').slice(0, 10);

  // Write index.<hash>.json
  const indexObj = {
    buildId: dataBuildId,
    contentVersion: (curriculum.meta && curriculum.meta.contentVersion) || (curriculum.meta && curriculum.meta.version) || '4.0.0',
    meta: {
      ...(curriculum.meta || {}),
      coreVocabCount: searchVocab.length,
      grammarTopicsCount: grammarIndex.length,
      illustratedVocabCount: Object.keys(mediaFileMap).length,
      diagramVocabCount: Object.keys(diagramByVid).length,
      qidRevisionCount: Object.keys(qidRevisionsObj).length
    },
    stages: curriculum.stages || [],
    qidRevisions: qidRevisionsObj,
    files: {
      vocab: vocabRel,
      grammar: grammarRel,
      legacyIdMap: legacyMapRel,
      qidRevisions: qidRevisionsRel,
      days: dayFileMap
    },
    days: daySummaries
  };
  const indexJson = JSON.stringify(indexObj);
  const indexHash = sha8(Buffer.from(indexJson, 'utf8'));
  const indexRel = `data/index.${indexHash}.json`;
  fs.writeFileSync(path.join(distDir, indexRel), indexJson, 'utf8');

  return {
    dataBuildId,
    indexRel,
    vocabRel,
    grammarRel,
    legacyMapRel,
    qidRevisionsRel,
    dayFiles: Object.values(dayFileMap),
    mediaCount: Object.keys(mediaFileMap).length,
    diagramCount: Object.keys(diagramByVid).length
  };
}

function generateCloudflareHeaders(hasHashedAssets, allowMic) {
  const micPolicy = allowMic ? 'microphone=(self)' : 'microphone=()';
  const mediaSrc = allowMic ? "media-src 'self' blob:; " : '';
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    ...(mediaSrc ? ["media-src 'self' blob:"] : []),
    "font-src 'self'",
    "connect-src 'self' https://script.google.com https://script.googleusercontent.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ');

  const lines = [
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    `  Permissions-Policy: camera=(), geolocation=(), payment=(), usb=(), ${micPolicy}`,
    '  Cross-Origin-Opener-Policy: same-origin',
    '  Cache-Control: no-cache',
    ''
  ];

  if (hasHashedAssets) {
    lines.push(
      '/assets/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
      '/assets/vocab-img/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
      '/assets/fonts/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
      '/assets/icons/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=86400',
      '',
      '/assets/vendor/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=86400',
      '',
      '/data/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=31536000, immutable',
      ''
    );
  } else {
    // Unhashed P0 mode: immutable only for fonts & vocab-img; 1-day cache for unhashed icons/vendor
    lines.push(
      '/assets/fonts/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
      '/assets/vocab-img/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
      '/assets/vendor/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=86400',
      '',
      '/assets/icons/*',
      '  ! Cache-Control',
      '  Cache-Control: public, max-age=86400',
      ''
    );
  }

  lines.push(
    '/sw.js',
    '  ! Cache-Control',
    '  Cache-Control: no-cache, no-store, must-revalidate',
    ''
  );

  return lines.join('\n');
}

function generateServiceWorker(buildId, coreAssets, isHashedMode) {
  return `/* Auto-generated by scripts/build-dist.js - BUILD_ID: ${buildId}
 * Two-tier Offline PWA Service Worker:
 * 1) Core Atomic Cache (ela-core-${buildId}): fail-fast install with cache:'reload',
 *    waiting-state update lifecycle (no unconditional skipWaiting on updates).
 * 2) Persistent Media Cache (ela-media-v1): cache-first for content-hashed vocabulary images
 *    surviving app code deploys without re-downloading media.
 */
'use strict';

var BUILD_ID = ${JSON.stringify(buildId)};
var CORE_CACHE = 'ela-core-' + BUILD_ID;
var MEDIA_CACHE = 'ela-media-v1';
var HASHED_MODE = ${JSON.stringify(!!isHashedMode)};
var CORE_ASSETS = ${JSON.stringify(coreAssets, null, 2)};

function cleanRedirectedResponse(res) {
  if (!res || !res.redirected) return Promise.resolve(res);
  return res.blob().then(function (body) {
    return new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers
    });
  });
}

function isCacheableResponse(res) {
  if (!res || !res.ok) return false;
  if (res.type !== 'basic') return false;
  var cc = '';
  if (res.headers && typeof res.headers.get === 'function') {
    cc = res.headers.get('cache-control') || res.headers.get('Cache-Control') || '';
  } else if (res.headers && typeof res.headers === 'object') {
    cc = res.headers['cache-control'] || res.headers['Cache-Control'] || '';
  }
  if (/(?:^|[,\\s])(no-store|private)(?:$|[,\\s=])/i.test(cc)) return false;
  return true;
}

function cachePutSafe(cache, key, res) {
  if (!isCacheableResponse(res)) return Promise.resolve();
  return cleanRedirectedResponse(res).then(function (cleanRes) {
    return cache.put(key, cleanRes);
  });
}

function isHtmlNavigation(req, url) {
  if (req.mode === 'navigate') return true;
  if (url.pathname.slice(-1) === '/' || /\\.html$/i.test(url.pathname)) return true;
  var accept = (req.headers && req.headers.get && req.headers.get('accept')) || '';
  return accept.indexOf('text/html') !== -1;
}

function isVocabMedia(url) {
  return /\\/assets\\/vocab-img\\//i.test(url.pathname);
}

function normalizeCacheKey(req, url, isHtml) {
  var pathname = url.pathname;
  if (isHtml) {
    if (pathname.slice(-1) === '/') {
      pathname = pathname + 'index.html';
    } else if (!/\\.[a-z0-9]+$/i.test(pathname)) {
      pathname = pathname + '.html';
    }
  }
  return new Request(url.origin + pathname, { method: 'GET' });
}

function fetchInBatches(urls, scopeUrl, cache, batchSize) {
  var idx = 0;
  function nextBatch() {
    if (idx >= urls.length) return Promise.resolve();
    var slice = urls.slice(idx, idx + batchSize);
    idx += batchSize;
    return Promise.all(slice.map(function (relUrl) {
      var canonicalUrl = new URL(relUrl, scopeUrl).href;
      return fetch(canonicalUrl, { cache: 'reload' }).then(function (res) {
        if (!res || !res.ok) {
          throw new Error('Precache failed (' + (res ? res.status : 'network') + '): ' + relUrl);
        }
        if (!isCacheableResponse(res)) {
          throw new Error('Precache refused (non-basic or no-store/private): ' + relUrl);
        }
        return cachePutSafe(cache, new Request(canonicalUrl, { method: 'GET' }), res);
      });
    })).then(nextBatch);
  }
  return nextBatch();
}

self.addEventListener('install', function (event) {
  var scopeUrl = new URL('./', self.location.href);
  event.waitUntil(
    caches.open(CORE_CACHE)
      .then(function (cache) {
        return fetchInBatches(CORE_ASSETS, scopeUrl, cache, 16);
      })
      .then(function () {
        // Only skipWaiting automatically on first install (no active controller yet)
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      })
      .then(function (clients) {
        if (!self.registration || !self.registration.active || clients.length === 0) {
          return self.skipWaiting();
        }
      })
  );
});

self.addEventListener('message', function (event) {
  var data = event && event.data;
  if (!data) return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'GET_VERSION') {
    var versionPayload = { type: 'SW_VERSION', buildId: BUILD_ID, hasApiBypass: true };
    if (event.ports && event.ports[0] && typeof event.ports[0].postMessage === 'function') {
      event.ports[0].postMessage(versionPayload);
    } else if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage(versionPayload);
    }
    return;
  }
  if (data.type === 'PREFETCH_MEDIA' && Array.isArray(data.urls) && data.urls.length) {
    var scopeUrl = new URL('./', self.location.href);
    var safeUrls = data.urls.filter(function (u) {
      return typeof u === 'string' && /^assets\\/vocab-img\\/[A-Za-z0-9._-]+$/.test(u);
    }).slice(0, 120);
    event.waitUntil(
      caches.open(MEDIA_CACHE).then(function (cache) {
        return Promise.all(safeUrls.map(function (rel) {
          var full = new URL(rel, scopeUrl).href;
          var key = new Request(full, { method: 'GET' });
          return cache.match(key).then(function (hit) {
            if (hit) return;
            return fetch(full).then(function (res) {
              if (isCacheableResponse(res)) {
                return cachePutSafe(cache, key, res);
              }
            }).catch(function () {});
          });
        }));
      }).catch(function () {})
    );
  }
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys.filter(function (k) { return k !== CORE_CACHE && k !== MEDIA_CACHE; })
              .map(function (k) { return caches.delete(k); })
        );
      })
      .catch(function () {})
      .then(function () { return self.clients.claim(); })
  );
});

function fetchWithTimeout(req, ms) {
  if (typeof AbortController === 'undefined') return fetch(req);
  var ctrl = new AbortController();
  var timer = setTimeout(function () { ctrl.abort(); }, ms);
  return fetch(req, { signal: ctrl.signal }).then(function (res) {
    clearTimeout(timer);
    return res;
  }, function (err) {
    clearTimeout(timer);
    throw err;
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req) return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') === 0) return;
  if (url.pathname === '/api') return;
  if (req.method !== 'GET') return;
  if (/\\/sw\\.js$/i.test(url.pathname)) return;

  var scopeUrl = new URL('./', self.location.href);

  // 1. Vocabulary illustrations: Cache-First in persistent MEDIA_CACHE
  if (isVocabMedia(url)) {
    var mediaKey = new Request(url.origin + url.pathname, { method: 'GET' });
    event.respondWith(
      caches.open(MEDIA_CACHE)
        .then(function (cache) {
          return cache.match(mediaKey).then(function (hit) {
            if (hit) return hit;
            return fetch(req).then(function (res) {
              if (isCacheableResponse(res)) {
                cachePutSafe(cache, mediaKey, res.clone()).catch(function () {});
              }
              return res;
            });
          });
        })
        .catch(function () { return Response.error(); })
    );
    return;
  }

  var isHtml = isHtmlNavigation(req, url);
  var key = normalizeCacheKey(req, url, isHtml);

  // 2. HTML navigation: Network-First (3s timeout) -> Atomic Core Cache fallback
  if (isHtml) {
    event.respondWith(
      fetchWithTimeout(req, 3000)
        .then(function (res) {
          if (isCacheableResponse(res)) {
            var copy = res.clone();
            caches.open(CORE_CACHE)
              .then(function (c) { return cachePutSafe(c, key, copy); })
              .catch(function () {});
          }
          if (res && res.redirected && req.mode === 'navigate') {
            return cleanRedirectedResponse(res);
          }
          return res;
        })
        .catch(function () {
          return caches.open(CORE_CACHE)
            .then(function (cache) {
              return cache.match(key, { ignoreSearch: true })
                .then(function (hit) { return hit || cache.match(req, { ignoreSearch: true }); })
                .then(function (hit) {
                  if (hit) return hit;
                  var fallbackPage = /\\/lesson(?:\\.html)?$/i.test(url.pathname) ? 'lesson.html' : 'index.html';
                  return cache.match(new URL(fallbackPage, scopeUrl).href, { ignoreSearch: true });
                });
            })
            .then(function (hit) { return hit || Response.error(); })
            .catch(function () { return Response.error(); });
        })
    );
    return;
  }

  // 3. Static JS/CSS/Fonts/JSON: Cache-First in atomic CORE_CACHE (when content-hashed)
  //    or Stale-While-Revalidate in unhashed mode.
  event.respondWith(
    caches.open(CORE_CACHE)
      .then(function (cache) {
        return cache.match(key, { ignoreSearch: !HASHED_MODE }).then(function (cached) {
          if (cached && HASHED_MODE) {
            return cached;
          }
          var networkFetch = fetch(req)
            .then(function (res) {
              if (isCacheableResponse(res)) {
                cachePutSafe(cache, key, res.clone()).catch(function () {});
              }
              return res;
            })
            .catch(function () { return null; });

          if (cached) {
            event.waitUntil(networkFetch);
            return cached;
          }
          return networkFetch.then(function (res) {
            return res || Response.error();
          });
        });
      })
      .catch(function () {
        return fetch(req).catch(function () { return Response.error(); });
      })
  );
});
`;
}

function build() {
  rmDirSafe(DIST);
  ensureDir(DIST);

  const splitMode = isSplitDataReady();
  const hashMap = {}; // relSrcPath -> relHashedDistPath

  // 1a. Copy ONLY .woff2 font files actively referenced by assets/fonts.css (keeps unused sources untouched in repo)
  const referencedFonts = extractReferencedFonts(path.join(ROOT, 'assets', 'fonts.css'));
  const srcFontsDir = path.join(ROOT, 'assets', 'fonts');
  for (const relFont of referencedFonts) {
    const fullSrc = path.join(srcFontsDir, relFont);
    if (!fs.existsSync(fullSrc)) {
      throw new Error(`Font referenced in assets/fonts.css missing on disk: assets/fonts/${relFont}`);
    }
    copyFileClean(fullSrc, path.join(DIST, 'assets', 'fonts', relFont));
  }

  // 1b. Copy static asset subdirectories (icons, vendor)
  for (const sub of ['icons', 'vendor']) {
    const srcSub = path.join(ROOT, 'assets', sub);
    if (!fs.existsSync(srcSub)) continue;
    for (const rel of walkFiles(srcSub, srcSub)) {
      const fullSrc = path.join(srcSub, rel);
      const destRel = `assets/${sub}/${rel}`;
      copyFileClean(fullSrc, path.join(DIST, destRel));
    }
  }

  // 2. Copy/hash top-level assets/*.js and assets/*.css (includes assets/cloud-sync.js whenever present)
  const assetDir = path.join(ROOT, 'assets');
  const topAssetFiles = fs.readdirSync(assetDir, { withFileTypes: true })
    .filter(e => e.isFile() && /\.(js|css)$/i.test(e.name))
    .map(e => e.name)
    .sort();
  const hasCloudSync = fs.existsSync(path.join(assetDir, 'cloud-sync.js'));
  if (hasCloudSync && !topAssetFiles.includes('cloud-sync.js')) {
    topAssetFiles.push('cloud-sync.js');
  }

  for (const name of topAssetFiles) {
    const srcPath = path.join(assetDir, name);
    const buf = fs.readFileSync(srcPath);
    if (splitMode) {
      const ext = path.extname(name);
      const base = path.basename(name, ext);
      const hashedRel = `assets/${base}.${sha8(buf)}${ext}`;
      fs.writeFileSync(path.join(DIST, hashedRel), buf);
      hashMap[`assets/${name}`] = hashedRel;
    } else {
      const rel = `assets/${name}`;
      copyFileClean(srcPath, path.join(DIST, rel));
      hashMap[rel] = rel;
    }
  }

  // 3. Build data (split daily JSON chunks in P2+, or copy curriculum.js in P0)
  let dataInfo = null;
  if (splitMode) {
    const curriculum = require(path.join(ROOT, 'data', 'curriculum.js'));
    dataInfo = buildHashedDataChunks(curriculum, DIST);
  } else {
    copyFileClean(path.join(ROOT, 'data', 'curriculum.js'), path.join(DIST, 'data', 'curriculum.js'));
    if (fs.existsSync(path.join(ROOT, 'data', 'qid-revisions.json'))) {
      copyFileClean(path.join(ROOT, 'data', 'qid-revisions.json'), path.join(DIST, 'data', 'qid-revisions.json'));
    }
  }

  // 4. Copy & rewrite HTML pages + manifest.json
  copyFileClean(path.join(ROOT, 'manifest.json'), path.join(DIST, 'manifest.json'));
  const htmlFiles = ['index.html', 'lesson.html', '404.html'].filter(f => fs.existsSync(path.join(ROOT, f)));

  for (const hf of htmlFiles) {
    let html = fs.readFileSync(path.join(ROOT, hf), 'utf8');
    // Rewrite asset paths to hashed filenames in split mode (preserving leading "/" for root-absolute paths like 404.html)
    if (splitMode) {
      for (const [origRel, hashedRel] of Object.entries(hashMap)) {
        html = html.split(`"/${origRel}"`).join(`"/${hashedRel}"`);
        html = html.split(`'/${origRel}'`).join(`'/${hashedRel}'`);
        html = html.split(`"${origRel}"`).join(`"${hashedRel}"`);
        html = html.split(`'${origRel}'`).join(`'${hashedRel}'`);
      }
      // Inject data-index attribute on <html> for DataLoader
      if (dataInfo && dataInfo.indexRel) {
        html = html.replace(/<html\b([^>]*)>/i, `<html$1 data-index="${dataInfo.indexRel}" data-build="${dataInfo.dataBuildId}">`);
      }
      // Rewrite .html links in dist/ to clean Cloudflare URLs to avoid 307 redirect hops
      html = html
        .replace(/href="index\.html"/g, 'href="./"')
        .replace(/href="lesson\.html\?/g, 'href="lesson?');
    }
    fs.writeFileSync(path.join(DIST, hf), html, 'utf8');
  }

  // 5. Compute atomic BUILD_ID over all core dist files (excluding vocab-img media)
  const allDistFiles = walkFiles(DIST, DIST).sort();
  const coreAssets = allDistFiles.filter(f =>
    f !== '_headers' &&
    f !== '.assetsignore' &&
    f !== 'sw.js' &&
    f !== '404.html' &&
    !f.startsWith('assets/vocab-img/')
  );

  const buildHash = crypto.createHash('sha256');
  for (const rel of coreAssets) {
    buildHash.update(rel);
    buildHash.update(fs.readFileSync(path.join(DIST, rel)));
  }
  const buildId = buildHash.digest('hex').slice(0, 10);

  // 6. Emit dist/sw.js, dist/_headers, dist/.assetsignore
  const allowMic = fs.existsSync(path.join(ROOT, 'assets', 'recorder.js'));
  fs.writeFileSync(path.join(DIST, 'sw.js'), generateServiceWorker(buildId, coreAssets, splitMode), 'utf8');
  fs.writeFileSync(path.join(DIST, '_headers'), generateCloudflareHeaders(splitMode, allowMic), 'utf8');
  fs.writeFileSync(path.join(DIST, '.assetsignore'), [
    '*.map',
    '.DS_Store',
    '.env*',
    '.git',
    '.vercel',
    'scripts',
    'package.json',
    'package-lock.json',
    ''
  ].join('\n'), 'utf8');

  // 7. Safety assertion: verify no sensitive/internal files leaked into dist/
  const forbidden = ['.env', '.env.local', 'vercel.json', 'package.json', 'scripts'];
  for (const bad of forbidden) {
    if (fs.existsSync(path.join(DIST, bad))) {
      throw new Error(`Security check failed: forbidden path leaked into dist/: ${bad}`);
    }
  }

  const totalDistFiles = walkFiles(DIST, DIST).length;
  console.log(`Built dist/ successfully (mode=${splitMode ? 'split-hashed' : 'p0-lift-and-shift'}, BUILD_ID=${buildId}, fonts=${referencedFonts.length}, cloudSync=${hasCloudSync})`);
  console.log(`Core precache assets: ${coreAssets.length} | Total files in dist/: ${totalDistFiles}${dataInfo ? ` | Vocab images: ${dataInfo.mediaCount}, diagrams: ${dataInfo.diagramCount}` : ''}`);
}

build();
