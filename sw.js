/* English Learning App — 100% Offline PWA Service Worker (v7).
 * - Network-First (with synchronous res.clone()) for HTML navigation so updates appear immediately online.
 * - Stale-While-Revalidate (with Response.error() fallback) for static assets, fonts, icons & curriculum.js
 *   so repeat loads are 0ms instant and 100% offline-capable.
 */
var CACHE = 'english-learning-app-v7';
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
  event.waitUntil(
    caches.open(CACHE)
      .then(function (cache) {
        return Promise.all(ASSETS.map(function (url) {
          return cache.add(url).catch(function () {});
        }));
      })
      .then(function () { return self.skipWaiting(); })
  );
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
      .then(function () { return self.clients.claim(); })
  );
});

function isHtmlNavigation(req, url) {
  if (req.mode === 'navigate') return true;
  if (url.pathname === '/' || /\.html$/i.test(url.pathname)) return true;
  var accept = (req.headers && req.headers.get && req.headers.get('accept')) || '';
  return accept.indexOf('text/html') !== -1;
}

// lesson.html?day=1 ... ?day=180 shares one cached lesson.html document; "/" maps to index.html.
function normalizeCacheKey(req, url, isHtml) {
  if (isHtml) {
    var path = url.pathname === '/' ? '/index.html' : url.pathname;
    return new Request(url.origin + path, { method: 'GET' });
  }
  if (url.search) {
    return new Request(url.origin + url.pathname, { method: 'GET' });
  }
  return req;
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (!req || req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/\/sw\.js$/i.test(url.pathname)) return;

  var isHtml = isHtmlNavigation(req, url);
  var key = normalizeCacheKey(req, url, isHtml);

  if (isHtml) {
    // Network-First for HTML navigation with synchronous res.clone() before returning res
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok && res.type === 'basic') {
            var copy = res.clone();
            caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {});
          }
          return res;
        })
        .catch(function () {
          return caches.match(key, { ignoreSearch: true })
            .then(function (hit) { return hit || caches.match(req, { ignoreSearch: true }); })
            .then(function (hit) { return hit || caches.match('index.html'); })
            .then(function (hit) { return hit || Response.error(); });
        })
    );
    return;
  }

  // Stale-While-Revalidate for static assets, fonts, icons & data/curriculum.js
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
        return Response.error();
      })
  );
});
