/* English Learning App — 100% Offline PWA Service Worker (v8, fail-fast & waiting update).
 * - install fetches core assets with cache:'reload' and fails fast if any core file fails
 *   so an incomplete install never wipes a working offline cache.
 * - Only calls skipWaiting() automatically on initial install; updates wait for SKIP_WAITING.
 */
'use strict';

var CACHE = 'english-learning-app-v8';
var ASSETS = [
  'index.html',
  'lesson.html',
  'manifest.json',
  'assets/theme-init.js',
  'assets/fonts.css',
  'assets/style.css',
  'assets/vendor/dexie.min.js',
  'assets/db.js',
  'assets/app.js',
  'assets/lesson.js',
  'data/curriculum.js',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/fonts/be-vietnam-pro-latin-400-italic.woff2',
  'assets/fonts/be-vietnam-pro-latin-400-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-500-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-600-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-700-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-ext-400-italic.woff2',
  'assets/fonts/be-vietnam-pro-latin-ext-400-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-ext-500-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-ext-600-normal.woff2',
  'assets/fonts/be-vietnam-pro-latin-ext-700-normal.woff2',
  'assets/fonts/be-vietnam-pro-vietnamese-400-italic.woff2',
  'assets/fonts/be-vietnam-pro-vietnamese-400-normal.woff2',
  'assets/fonts/be-vietnam-pro-vietnamese-500-normal.woff2',
  'assets/fonts/be-vietnam-pro-vietnamese-600-normal.woff2',
  'assets/fonts/be-vietnam-pro-vietnamese-700-normal.woff2',
  'assets/fonts/inter-latin-400-italic.woff2',
  'assets/fonts/inter-latin-400-normal.woff2',
  'assets/fonts/inter-latin-500-normal.woff2',
  'assets/fonts/inter-latin-600-normal.woff2',
  'assets/fonts/inter-latin-700-normal.woff2',
  'assets/fonts/inter-latin-ext-400-italic.woff2',
  'assets/fonts/inter-latin-ext-400-normal.woff2',
  'assets/fonts/inter-latin-ext-500-normal.woff2',
  'assets/fonts/inter-latin-ext-600-normal.woff2',
  'assets/fonts/inter-latin-ext-700-normal.woff2',
  'assets/fonts/inter-vietnamese-400-italic.woff2',
  'assets/fonts/inter-vietnamese-400-normal.woff2',
  'assets/fonts/inter-vietnamese-500-normal.woff2',
  'assets/fonts/inter-vietnamese-600-normal.woff2',
  'assets/fonts/inter-vietnamese-700-normal.woff2',
  'assets/fonts/jetbrains-mono-latin-400-normal.woff2',
  'assets/fonts/jetbrains-mono-latin-500-normal.woff2',
  'assets/fonts/jetbrains-mono-latin-600-normal.woff2',
  'assets/fonts/jetbrains-mono-latin-ext-400-normal.woff2',
  'assets/fonts/jetbrains-mono-latin-ext-500-normal.woff2',
  'assets/fonts/jetbrains-mono-latin-ext-600-normal.woff2',
  'assets/fonts/jetbrains-mono-vietnamese-400-normal.woff2',
  'assets/fonts/jetbrains-mono-vietnamese-500-normal.woff2',
  'assets/fonts/jetbrains-mono-vietnamese-600-normal.woff2'
];

self.addEventListener('install', function (event) {
  var scopeUrl = new URL('./', self.location.href);
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) {
        return Promise.all(ASSETS.map(function (relUrl) {
          var canonicalUrl = new URL(relUrl, scopeUrl).href;
          return fetch(canonicalUrl, { cache: 'reload' })
            .then(function (res) {
              if (!res || !res.ok) throw new Error('Precache failed: ' + relUrl);
              return cleanRedirectedResponse(res).then(function (cleanRes) {
                return cache.put(new Request(canonicalUrl, { method: 'GET' }), cleanRes);
              });
            });
        }));
      })
      .then(function () {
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
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(
          keys.filter(function (k) { return k !== CACHE; })
              .map(function (k) { return caches.delete(k); })
        );
      })
      .catch(function () {})
      .then(function () { return self.clients.claim(); })
  );
});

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

function isHtmlNavigation(req, url) {
  if (req.mode === 'navigate') return true;
  if (url.pathname.slice(-1) === '/' || /\.html$/i.test(url.pathname)) return true;
  var accept = (req.headers && req.headers.get && req.headers.get('accept')) || '';
  return accept.indexOf('text/html') !== -1;
}

function normalizeCacheKey(req, url, isHtml) {
  var pathname = url.pathname;
  if (isHtml) {
    if (pathname.slice(-1) === '/') {
      pathname = pathname + 'index.html';
    } else if (!/\.[a-z0-9]+$/i.test(pathname)) {
      pathname = pathname + '.html';
    }
    return new Request(url.origin + pathname, { method: 'GET' });
  }
  return new Request(url.origin + pathname, { method: 'GET' });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/\/sw\.js$/i.test(url.pathname)) return;

  var scopeUrl = new URL('./', self.location.href);
  var isHtml = isHtmlNavigation(req, url);
  var key = normalizeCacheKey(req, url, isHtml);

  if (isHtml) {
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok && res.type === 'basic') {
            var copy = res.clone();
            cleanRedirectedResponse(copy)
              .then(function (cleanCopy) {
                return caches.open(CACHE).then(function (c) { return c.put(key, cleanCopy); });
              })
              .catch(function () {});
          }
          if (res && res.redirected && req.mode === 'navigate') {
            return cleanRedirectedResponse(res);
          }
          return res;
        })
        .catch(function () {
          return caches.open(CACHE)
            .then(function (cache) {
              return cache.match(key, { ignoreSearch: true })
                .then(function (hit) { return hit || cache.match(req, { ignoreSearch: true }); })
                .then(function (hit) {
                  if (hit) return hit;
                  var fallbackPage = /\/lesson(?:\.html)?$/i.test(url.pathname) ? 'lesson.html' : 'index.html';
                  return cache.match(new URL(fallbackPage, scopeUrl).href, { ignoreSearch: true });
                });
            })
            .then(function (hit) { return hit || Response.error(); })
            .catch(function () { return Response.error(); });
        })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE)
      .then(function (cache) {
        return cache.match(key, { ignoreSearch: true }).then(function (cached) {
          var networkFetch = fetch(req)
            .then(function (res) {
              if (res && res.ok && res.type === 'basic') {
                var copy = res.clone();
                cache.put(key, copy).catch(function () {});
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
