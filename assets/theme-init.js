/* Synchronous theme, font-size & stage initializer (loaded in <head> before paint, zero inline script for strict CSP). */
(function () {
  'use strict';
  var docEl = document.documentElement;
  /* Exact parity with EngDB.STAGE_RANGES (assets/db.js) */
  var STAGE_RANGES = {
    1: [1, 14],
    2: [15, 30],
    3: [31, 46],
    4: [47, 60],
    5: [61, 120],
    6: [121, 180]
  };
  function stageForDay(dayNum) {
    var d = parseInt(dayNum, 10);
    if (!(d >= 1 && d <= 180)) return 0;
    for (var s = 1; s <= 6; s++) {
      var r = STAGE_RANGES[s];
      if (d >= r[0] && d <= r[1]) return s;
    }
    return 1;
  }

  var activeTheme = 'light';
  try {
    var t = (localStorage.getItem('eng:theme') || '').replace(/"/g, '').trim();
    if (t !== 'dark' && t !== 'light') {
      t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    activeTheme = t;
    docEl.setAttribute('data-theme', t);
  } catch (e) {
    docEl.setAttribute('data-theme', 'light');
  }

  try {
    var fs = (localStorage.getItem('eng:font-size') || '').replace(/"/g, '').trim();
    if (fs !== 'sm' && fs !== 'md' && fs !== 'lg') {
      fs = 'md';
    }
    docEl.setAttribute('data-font-size', fs);
  } catch (e) {
    docEl.setAttribute('data-font-size', 'md');
  }

  var resolvedStage = 0;
  try {
    var search = (typeof window !== 'undefined' && window.location && window.location.search) || '';
    if (search) {
      var sp = new URLSearchParams(search);
      var skipStage = parseInt(sp.get('skipStage') || '0', 10);
      if (skipStage >= 1 && skipStage <= 6) {
        resolvedStage = skipStage;
      } else if (sp.has('day')) {
        resolvedStage = stageForDay(sp.get('day'));
      }
    }
  } catch (e) {}

  if (!resolvedStage) {
    try {
      var lastStage = parseInt((localStorage.getItem('ela_last_stage_v1') || '').replace(/"/g, '').trim(), 10);
      if (lastStage >= 1 && lastStage <= 6) {
        resolvedStage = lastStage;
      }
    } catch (e) {}
  }

  if (!resolvedStage) {
    try {
      var lastDay = parseInt((localStorage.getItem('eng:last-day') || '').replace(/"/g, '').trim(), 10);
      if (lastDay >= 1 && lastDay <= 180) {
        resolvedStage = stageForDay(lastDay);
      }
    } catch (e) {}
  }

  if (!(resolvedStage >= 1 && resolvedStage <= 6)) {
    resolvedStage = 1;
  }
  docEl.setAttribute('data-stage', String(resolvedStage));

  function syncBodyAndMeta() {
    try {
      if (document.body && !document.body.getAttribute('data-stage')) {
        document.body.setAttribute('data-stage', String(resolvedStage));
      }
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) {
        var m = metas[i];
        var media = m.getAttribute('media') || '';
        if (media.indexOf('dark') !== -1) {
          m.setAttribute('content', '#111521');
        } else if (media.indexOf('light') !== -1) {
          m.setAttribute('content', '#F6F4EC');
        } else {
          m.setAttribute('content', activeTheme === 'dark' ? '#111521' : '#F6F4EC');
        }
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncBodyAndMeta);
  } else {
    syncBodyAndMeta();
  }
})();
