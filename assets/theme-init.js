/* Synchronous theme initializer (loaded in <head> before paint, zero inline script for strict CSP). */
(function () {
  'use strict';
  try {
    var t = (localStorage.getItem('eng:theme') || '').replace(/"/g, '').trim();
    if (t !== 'dark' && t !== 'light') {
      t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', t);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
