/* Synchronous theme & font-size initializer (loaded in <head> before paint, zero inline script for strict CSP). */
(function () {
  'use strict';
  var docEl = document.documentElement;
  try {
    var t = (localStorage.getItem('eng:theme') || '').replace(/"/g, '').trim();
    if (t !== 'dark' && t !== 'light') {
      t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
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
})();
