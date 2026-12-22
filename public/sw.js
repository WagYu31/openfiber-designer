// OpenFiber Designer Service Worker — Offline-First App Shell for Field Survey Mode

const CACHE_NAME = 'openfiber-shell-v6';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/styles.css',
  '/manifest.webmanifest',
  '/js/app.js',
  '/js/map-engine.js',
  '/js/splice-editor.js',
  '/js/panels.js',
  '/js/isp-duct-modals.js',
  '/js/suite-modals.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Network-first for API requests, cache-first with background refresh for static shell
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request)),
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fresh = fetch(event.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fresh;
    }),
  );
});
