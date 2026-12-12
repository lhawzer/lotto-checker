// Offline support: the app shell is cached on install; the OCR engine from the CDN
// is cached the first time it is used (its language data caches itself in IndexedDB).
const VERSION = 'v7'; // keep in step with the ?v= on the script URLs
const SHELL = `shell-${VERSION}`;
const RUNTIME = `runtime-${VERSION}`;
const SHELL_FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  `js/app.js?v=7`, `js/games.js?v=7`, `js/parse.js?v=7`, `js/ocr.js?v=7`,
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png', 'images/instapay-qr.jpg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    // App files: network first so updates arrive, cache when offline.
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
    );
    return;
  }

  if (url.hostname === 'cdn.jsdelivr.net') {
    // Versioned CDN files never change: cache first.
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) caches.open(RUNTIME).then((c) => c.put(req, res.clone()));
        return res;
      })),
    );
  }
});
