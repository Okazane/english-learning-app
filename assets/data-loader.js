/* English Learning App — Asynchronous Split-Data Loader & Media Prefetcher
 * Reads content-hashed data chunks (data/index.<hash>.json, data/days/001.<hash>.json,
 * search-vocab, grammar, legacy-id-map) with graceful fallback to window.ENGLISH_CURRICULUM.
 * Works both in the browser (window.EngData) and in Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root || globalThis);
  } else {
    root.EngData = factory(root);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var TOTAL_DAYS_MAX = 180;
  var SAFE_MEDIA_URL_RE = /^assets\/vocab-img\/[A-Za-z0-9._-]+$/;
  var SW_PREFETCH_BATCH_SIZE = 100; // sw.js enforces max 120 URLs per PREFETCH_MEDIA message

  var indexPromise = null;
  var indexCache = null;
  var usingSplitChunks = false;

  var dayCache = {};          // dayNum -> Promise<DayObject>
  var vocabIndexPromise = null;
  var vocabIndexCache = null;
  var vocabByVid = {};
  var vocabByWord = {};

  var grammarIndexPromise = null;
  var grammarIndexCache = null;

  var legacyMapPromise = null;
  var legacyMapCache = null;

  function vocabKey(en) {
    return String(en == null ? '' : en).trim().toLowerCase();
  }

  function getDocAttr(attr) {
    try {
      var doc = root && root.document;
      var el = doc && doc.documentElement;
      if (!el || typeof el.getAttribute !== 'function') return '';
      return String(el.getAttribute(attr) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function shallowClone(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    return Object.assign({}, obj);
  }

  function fetchJson(url, reload) {
    if (!root || typeof root.fetch !== 'function') {
      return Promise.reject(new Error('Fetch API không khả dụng.'));
    }
    var opts = reload ? { cache: 'reload' } : undefined;
    return root.fetch(url, opts).then(function (res) {
      if (!res || !res.ok) {
        var err = new Error('Không thể tải dữ liệu (' + (res ? res.status : 'network') + '): ' + url);
        err.status = res ? res.status : 0;
        err.url = url;
        throw err;
      }
      return res.json();
    });
  }

  function buildLegacyIndex(cur) {
    var days = Array.isArray(cur && cur.days) ? cur.days : [];
    var daySummaries = [];
    var dayFiles = {};
    var coreVocabCount = 0;
    var grammarTopicsCount = 0;
    var seenVocab = {};

    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      if (!d) continue;
      var ex = d.exercises || {};
      var qCount =
        (ex.multipleChoice ? ex.multipleChoice.length : 0) +
        (ex.fillBlank ? ex.fillBlank.length : 0) +
        (ex.sentenceBuild ? ex.sentenceBuild.length : 0) +
        (ex.transformation ? ex.transformation.length : 0) +
        (ex.review ? ex.review.length : 0);

      var vocabList = Array.isArray(d.vocab) ? d.vocab : [];
      if (!d.isPractice) {
        for (var j = 0; j < vocabList.length; j++) {
          var vk = vocabKey(vocabList[j] && vocabList[j].en);
          if (vk && !seenVocab[vk]) {
            seenVocab[vk] = true;
            coreVocabCount++;
          }
        }
      }
      if (!d.isPractice && !d.isExam && d.grammar && d.grammar.point) {
        grammarTopicsCount++;
      }

      daySummaries.push({
        day: d.day,
        id: d.id || ('day-' + d.day),
        cefr: d.cefr || 'A1',
        stage: d.stage || 1,
        stageName: d.stageName || '',
        isExam: !!d.isExam,
        isPractice: !!d.isPractice,
        reviewOfDay: d.reviewOfDay || null,
        estimatedMinutes: d.estimatedMinutes || 25,
        title: d.title || '',
        titleEn: d.titleEn || '',
        dailyGoal: d.dailyGoal || '',
        grammarPoint: (d.grammar && d.grammar.point) || '',
        vocabCount: d.isPractice
          ? (Array.isArray(d.reviewVocabIds) ? d.reviewVocabIds.length : 0)
          : vocabList.length,
        dialogueLines: d.dialogue && Array.isArray(d.dialogue.lines) ? d.dialogue.lines.length : 0,
        questionCount: qCount,
        file: null
      });
      dayFiles[d.day] = null;
    }

    var meta = Object.assign({}, (cur && cur.meta) || {}, {
      coreVocabCount: coreVocabCount,
      grammarTopicsCount: grammarTopicsCount
    });

    return {
      buildId: 'legacy',
      contentVersion: (meta && (meta.contentVersion || meta.version)) || '4.0.0',
      meta: meta,
      stages: Array.isArray(cur && cur.stages) ? cur.stages : [],
      files: {
        vocab: null,
        grammar: null,
        legacyIdMap: null,
        days: dayFiles
      },
      days: daySummaries
    };
  }

  function syncBuildMetaToDb(idx) {
    try {
      if (root && root.EngDB && typeof root.EngDB.setBuildMeta === 'function' && idx) {
        root.EngDB.setBuildMeta({
          appBuildId: idx.buildId || '',
          contentVersion: idx.contentVersion || '4.0.0'
        });
      }
    } catch (e) {}
  }

  function indexVocabRecords(list) {
    vocabIndexCache = Array.isArray(list) ? list : [];
    vocabByVid = {};
    vocabByWord = {};
    for (var i = 0; i < vocabIndexCache.length; i++) {
      var item = vocabIndexCache[i];
      if (!item) continue;
      if (item.vid) vocabByVid[item.vid] = item;
      var k = vocabKey(item.en || item.word);
      if (k && !vocabByWord[k]) vocabByWord[k] = item;
    }
    try {
      if (root && root.EngDB && typeof root.EngDB.registerCoreVocab === 'function') {
        root.EngDB.registerCoreVocab(vocabIndexCache);
      }
    } catch (e) {}
    return vocabIndexCache;
  }

  function getIndex() {
    if (indexPromise) return indexPromise;

    var dataIndexAttr = getDocAttr('data-index');
    var expectedBuild = getDocAttr('data-build');

    if (dataIndexAttr && root && typeof root.fetch === 'function') {
      indexPromise = fetchJson(dataIndexAttr, false)
        .then(function (idx) {
          if (expectedBuild && idx && idx.buildId && idx.buildId !== expectedBuild) {
            return fetchJson(dataIndexAttr, true).catch(function () { return idx; });
          }
          return idx;
        })
        .then(function (idx) {
          if (!idx || !Array.isArray(idx.days)) {
            throw new Error('Dữ liệu index không đúng định dạng.');
          }
          usingSplitChunks = true;
          indexCache = idx;
          syncBuildMetaToDb(idx);
          return idx;
        })
        .catch(function (err) {
          // Fallback to window.ENGLISH_CURRICULUM if available (e.g. unbuilt dev page)
          if (root && root.ENGLISH_CURRICULUM && Array.isArray(root.ENGLISH_CURRICULUM.days)) {
            usingSplitChunks = false;
            indexCache = buildLegacyIndex(root.ENGLISH_CURRICULUM);
            syncBuildMetaToDb(indexCache);
            return indexCache;
          }
          indexPromise = null;
          throw err;
        });
      return indexPromise;
    }

    if (root && root.ENGLISH_CURRICULUM && Array.isArray(root.ENGLISH_CURRICULUM.days)) {
      usingSplitChunks = false;
      indexCache = buildLegacyIndex(root.ENGLISH_CURRICULUM);
      syncBuildMetaToDb(indexCache);
      indexPromise = Promise.resolve(indexCache);
      return indexPromise;
    }

    return Promise.reject(new Error('Không tìm thấy chỉ mục giáo trình (data-index hoặc window.ENGLISH_CURRICULUM).'));
  }

  function loadRawDay(dayNum, idx) {
    var daysMap = idx && idx.files && idx.files.days;
    var chunkPath = daysMap && (daysMap[dayNum] || daysMap[String(dayNum)]);

    if (usingSplitChunks && chunkPath) {
      return fetchJson(chunkPath, false).then(function (dayObj) {
        if (!dayObj || typeof dayObj !== 'object') {
          throw new Error('Dữ liệu ngày ' + dayNum + ' không hợp lệ.');
        }
        return shallowClone(dayObj);
      });
    }

    var cur = root && root.ENGLISH_CURRICULUM;
    if (cur && Array.isArray(cur.days)) {
      var found = null;
      for (var i = 0; i < cur.days.length; i++) {
        if (cur.days[i] && Number(cur.days[i].day) === dayNum) {
          found = cur.days[i];
          break;
        }
      }
      if (found) return Promise.resolve(shallowClone(found));
    }

    return Promise.reject(new Error('Không tìm thấy dữ liệu cho ngày ' + dayNum + '.'));
  }

  function resolveReviewVocab(dayObj, currentDayNum) {
    var reviewIds = Array.isArray(dayObj.reviewVocabIds) ? dayObj.reviewVocabIds : [];
    var reviewOf = parseInt(dayObj.reviewOfDay, 10);

    function mapFromSources(baseVocab, fullVocabList) {
      var byVid = {};
      var i;
      if (Array.isArray(fullVocabList)) {
        for (i = 0; i < fullVocabList.length; i++) {
          if (fullVocabList[i] && fullVocabList[i].vid) {
            byVid[fullVocabList[i].vid] = fullVocabList[i];
          }
        }
      }
      if (Array.isArray(baseVocab)) {
        for (i = 0; i < baseVocab.length; i++) {
          if (baseVocab[i] && baseVocab[i].vid) {
            byVid[baseVocab[i].vid] = baseVocab[i];
          }
        }
      }

      if (reviewIds.length) {
        var resolved = [];
        for (i = 0; i < reviewIds.length; i++) {
          var hit = byVid[reviewIds[i]];
          if (hit) resolved.push(shallowClone(hit));
        }
        if (resolved.length) return resolved;
      }
      return Array.isArray(baseVocab) ? baseVocab.map(shallowClone) : [];
    }

    // Prefer loading reviewOfDay (lightweight single chunk, already enriched with images)
    if (Number.isInteger(reviewOf) && reviewOf >= 1 && reviewOf <= TOTAL_DAYS_MAX && reviewOf !== currentDayNum) {
      return getDay(reviewOf).then(function (baseDay) {
        var baseVocab = Array.isArray(baseDay && baseDay.vocab) ? baseDay.vocab : [];
        // Check if all reviewIds are already satisfied by baseDay.vocab
        if (!reviewIds.length) {
          return baseVocab.map(shallowClone);
        }
        var baseVidSet = {};
        for (var i = 0; i < baseVocab.length; i++) {
          if (baseVocab[i] && baseVocab[i].vid) baseVidSet[baseVocab[i].vid] = true;
        }
        var missingAny = false;
        for (var j = 0; j < reviewIds.length; j++) {
          if (!baseVidSet[reviewIds[j]]) {
            missingAny = true;
            break;
          }
        }
        if (!missingAny) {
          return mapFromSources(baseVocab, null);
        }
        return getVocabIndex()
          .then(function (allVocab) { return mapFromSources(baseVocab, allVocab); })
          .catch(function () { return mapFromSources(baseVocab, null); });
      }).catch(function () {
        if (!reviewIds.length) return [];
        return getVocabIndex()
          .then(function (allVocab) { return mapFromSources([], allVocab); })
          .catch(function () { return []; });
      });
    }

    if (reviewIds.length) {
      return getVocabIndex()
        .then(function (allVocab) { return mapFromSources([], allVocab); })
        .catch(function () { return []; });
    }

    return Promise.resolve([]);
  }

  function getDay(dayNum) {
    var n = parseInt(dayNum, 10);
    if (!Number.isInteger(n) || n < 1 || n > TOTAL_DAYS_MAX) {
      return Promise.reject(new RangeError('Số ngày học phải nằm trong khoảng 1..' + TOTAL_DAYS_MAX + ' (nhận được: ' + dayNum + ').'));
    }
    if (dayCache[n]) return dayCache[n];

    var p = getIndex()
      .then(function (idx) {
        return loadRawDay(n, idx);
      })
      .then(function (dayObj) {
        if (dayObj.isPractice) {
          return resolveReviewVocab(dayObj, n).then(function (reviewVocab) {
            dayObj.reviewVocab = reviewVocab;
            if (!Array.isArray(dayObj.vocab)) dayObj.vocab = [];
            return dayObj;
          });
        }
        if (!Array.isArray(dayObj.vocab)) dayObj.vocab = [];
        return dayObj;
      })
      .catch(function (err) {
        delete dayCache[n];
        throw err;
      });

    dayCache[n] = p;
    return p;
  }

  function getVocabIndex() {
    if (vocabIndexPromise) return vocabIndexPromise;

    vocabIndexPromise = getIndex()
      .then(function (idx) {
        var vocabPath = idx && idx.files && idx.files.vocab;
        if (usingSplitChunks && vocabPath) {
          return fetchJson(vocabPath, false).then(function (data) {
            var list = Array.isArray(data) ? data : (data && Array.isArray(data.vocab) ? data.vocab : []);
            return indexVocabRecords(list);
          });
        }

        var cur = root && root.ENGLISH_CURRICULUM;
        var list = [];
        var seen = {};
        if (cur && Array.isArray(cur.days)) {
          for (var i = 0; i < cur.days.length; i++) {
            var d = cur.days[i];
            if (!d || d.isPractice || !Array.isArray(d.vocab)) continue;
            for (var j = 0; j < d.vocab.length; j++) {
              var v = d.vocab[j];
              var k = vocabKey(v && v.en);
              if (!k || seen[k]) continue;
              seen[k] = true;
              var rec = {
                vid: v.vid || k,
                day: d.day,
                cefr: d.cefr || 'A1',
                stage: d.stage || 1,
                en: v.en,
                pos: v.pos || '',
                ipa: v.ipa || '',
                vi: v.vi || '',
                example: v.example || ''
              };
              if (v.img) {
                rec.img = v.img;
                rec.imgAlt = v.imgAlt || v.en;
                rec.imgCredit = v.imgCredit || '';
                rec.imgLicense = v.imgLicense || '';
                rec.imgSource = v.imgSource || '';
              }
              list.push(rec);
            }
          }
        }
        return indexVocabRecords(list);
      })
      .catch(function (err) {
        vocabIndexPromise = null;
        throw err;
      });

    return vocabIndexPromise;
  }

  function getGrammarIndex() {
    if (grammarIndexPromise) return grammarIndexPromise;

    grammarIndexPromise = getIndex()
      .then(function (idx) {
        var grammarPath = idx && idx.files && idx.files.grammar;
        if (usingSplitChunks && grammarPath) {
          return fetchJson(grammarPath, false).then(function (data) {
            var list = Array.isArray(data) ? data : (data && Array.isArray(data.topics) ? data.topics : []);
            grammarIndexCache = list;
            return list;
          });
        }

        var cur = root && root.ENGLISH_CURRICULUM;
        var topics = [];
        if (cur && Array.isArray(cur.days)) {
          for (var i = 0; i < cur.days.length; i++) {
            var d = cur.days[i];
            if (!d || d.isPractice || d.isExam || !d.grammar || !d.grammar.point) continue;
            topics.push({
              day: d.day,
              cefr: d.cefr || 'A1',
              stage: d.stage || 1,
              title: d.title || '',
              titleEn: d.titleEn || '',
              point: d.grammar.point,
              explanation: d.grammar.explanation || '',
              examples: d.grammar.examples || [],
              commonMistake: d.grammar.commonMistake || null,
              memoryTip: d.grammar.memoryTip || ''
            });
          }
        }
        grammarIndexCache = topics;
        return topics;
      })
      .catch(function (err) {
        grammarIndexPromise = null;
        throw err;
      });

    return grammarIndexPromise;
  }

  function getLegacyIdMap() {
    if (legacyMapPromise) return legacyMapPromise;

    legacyMapPromise = getIndex()
      .then(function (idx) {
        var mapPath = idx && idx.files && idx.files.legacyIdMap;
        if (usingSplitChunks && mapPath) {
          return fetchJson(mapPath, false)
            .then(function (data) {
              if (!data || typeof data !== 'object') return {};
              var m = (data.map && typeof data.map === 'object' && !Array.isArray(data.map)) ? data.map : data;
              legacyMapCache = m;
              return m;
            })
            .catch(function () {
              legacyMapCache = {};
              return {};
            });
        }
        legacyMapCache = {};
        return {};
      })
      .catch(function () {
        legacyMapPromise = null;
        return {};
      });

    return legacyMapPromise;
  }

  function postPrefetchUrlsToSw(urls) {
    var clean = [];
    var seen = {};
    for (var i = 0; i < urls.length; i++) {
      var u = String(urls[i] || '').replace(/^\/+/, '');
      if (SAFE_MEDIA_URL_RE.test(u) && !seen[u]) {
        seen[u] = true;
        clean.push(u);
      }
    }
    var nav = root && root.navigator;
    var controller = nav && nav.serviceWorker && nav.serviceWorker.controller;
    var batches = 0;

    if (controller && typeof controller.postMessage === 'function' && clean.length) {
      for (var start = 0; start < clean.length; start += SW_PREFETCH_BATCH_SIZE) {
        var slice = clean.slice(start, start + SW_PREFETCH_BATCH_SIZE);
        try {
          controller.postMessage({ type: 'PREFETCH_MEDIA', urls: slice });
          batches++;
        } catch (e) {}
      }
    }
    return {
      requested: clean.length,
      batches: batches,
      swActive: !!controller,
      urls: clean
    };
  }

  function prefetchDayMedia(dayNum) {
    var n = parseInt(dayNum, 10);
    if (!Number.isInteger(n) || n < 1 || n > TOTAL_DAYS_MAX) {
      return Promise.resolve({ requested: 0, batches: 0, swActive: false, urls: [] });
    }
    var targetDays = {};
    // Include reviewOfDay (n - 1) if n is an Even Practice Day so review photos load offline
    if (n % 2 === 0 && n > 1) {
      targetDays[n - 1] = true;
    }
    for (var d = n; d <= Math.min(TOTAL_DAYS_MAX, n + 3); d++) {
      targetDays[d] = true;
      if (d % 2 === 0 && d > 1) targetDays[d - 1] = true;
    }

    return getVocabIndex()
      .then(function (vocabList) {
        var urls = [];
        for (var i = 0; i < vocabList.length; i++) {
          var v = vocabList[i];
          if (v && targetDays[v.day] && v.img) {
            urls.push(v.img);
          }
        }
        return postPrefetchUrlsToSw(urls);
      })
      .catch(function () {
        return { requested: 0, batches: 0, swActive: false, urls: [] };
      });
  }

  function prefetchStageMedia(stageNo) {
    var st = parseInt(stageNo, 10);
    if (!Number.isInteger(st) || st < 1 || st > 6) {
      return Promise.resolve({ stage: st || 0, requested: 0, batches: 0, swActive: false, urls: [] });
    }
    return getVocabIndex()
      .then(function (vocabList) {
        var urls = [];
        for (var i = 0; i < vocabList.length; i++) {
          var v = vocabList[i];
          if (v && Number(v.stage) === st && v.img) {
            urls.push(v.img);
          }
        }
        var res = postPrefetchUrlsToSw(urls);
        res.stage = st;
        return res;
      })
      .catch(function () {
        return { stage: st, requested: 0, batches: 0, swActive: false, urls: [] };
      });
  }

  function usesCleanUrls() {
    try {
      var loc = root && root.location;
      if (!loc) return true;
      if (loc.protocol === 'file:') return false;
      var pathname = String(loc.pathname || '');
      if (/\.html$/i.test(pathname)) return false;
      var hasDataIndex = !!getDocAttr('data-index');
      return hasDataIndex;
    } catch (e) {
      return false;
    }
  }

  function getCleanLessonUrl(dayNum, hash, extraParams) {
    var n = parseInt(dayNum, 10);
    if (!Number.isInteger(n) || n < 1 || n > TOTAL_DAYS_MAX) n = 1;
    var base = usesCleanUrls() ? 'lesson' : 'lesson.html';
    var query = 'day=' + n;
    if (extraParams && typeof extraParams === 'object') {
      var keys = Object.keys(extraParams);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var val = extraParams[k];
        if (val !== undefined && val !== null && val !== '') {
          query += '&' + encodeURIComponent(k) + '=' + encodeURIComponent(String(val));
        }
      }
    }
    var frag = '';
    if (typeof hash === 'string' && hash.trim()) {
      frag = '#' + hash.trim().replace(/^#+/, '');
    }
    return base + '?' + query + frag;
  }

  function getCleanHomeUrl(hash) {
    var base = usesCleanUrls() ? './' : 'index.html';
    var frag = '';
    if (typeof hash === 'string' && hash.trim()) {
      frag = '#' + hash.trim().replace(/^#+/, '');
    }
    return base + frag;
  }

  function getDaySummary(dayNum) {
    if (!indexCache || !Array.isArray(indexCache.days)) return null;
    var n = parseInt(dayNum, 10);
    for (var i = 0; i < indexCache.days.length; i++) {
      if (indexCache.days[i] && indexCache.days[i].day === n) return indexCache.days[i];
    }
    return null;
  }

  function getVocabByVid(vid) {
    return (vid && vocabByVid[vid]) || null;
  }

  function getVocabByWord(word) {
    var k = vocabKey(word);
    return (k && vocabByWord[k]) || null;
  }

  function getBuildId() {
    return (indexCache && indexCache.buildId) || getDocAttr('data-build') || '';
  }

  function getContentVersion() {
    return (indexCache && indexCache.contentVersion) || '4.0.0';
  }

  function clearCache() {
    indexPromise = null;
    indexCache = null;
    usingSplitChunks = false;
    dayCache = {};
    vocabIndexPromise = null;
    vocabIndexCache = null;
    vocabByVid = {};
    vocabByWord = {};
    grammarIndexPromise = null;
    grammarIndexCache = null;
    legacyMapPromise = null;
    legacyMapCache = null;
  }

  return {
    TOTAL_DAYS_MAX: TOTAL_DAYS_MAX,
    getIndex: getIndex,
    getDay: getDay,
    getVocabIndex: getVocabIndex,
    getGrammarIndex: getGrammarIndex,
    getLegacyIdMap: getLegacyIdMap,
    prefetchDayMedia: prefetchDayMedia,
    prefetchStageMedia: prefetchStageMedia,
    getCleanLessonUrl: getCleanLessonUrl,
    getCleanHomeUrl: getCleanHomeUrl,
    getDaySummary: getDaySummary,
    getVocabByVid: getVocabByVid,
    getVocabByWord: getVocabByWord,
    getBuildId: getBuildId,
    getContentVersion: getContentVersion,
    clearCache: clearCache
  };
});
