/**
 * Offline-first Service Worker for the HTTP Headers Explainer.
 * - Navigations (HTML): NetworkFirst with offline fallback to cached shell.
 * - Immutable web fonts (/fonts/*): CacheFirst.
 * - Static CSS & ESM modules: StaleWhileRevalidate.
 * - Skips /og.png and non-GET requests.
 */

const CACHE_VERSION = 'headers-v2';
const SHELL_ASSETS = [
  '/',
  '/styles.css',
  '/headers-app.mjs',
  '/manifest.webmanifest',
  '/fonts/jetbrains-mono.woff2',
  '/fonts/hanken-grotesk.woff2',
  '/fonts/hanken-grotesk-italic.woff2',
  '/lib/headers.mjs',
  '/lib/cache-control.mjs',
  '/lib/set-cookie.mjs',
  '/lib/csp.mjs',
  '/lib/hsts.mjs',
  '/lib/companions.mjs',
  '/lib/interplay.mjs',
  '/lib/http-parser.mjs',
  '/lib/rich-text.mjs',
  '/lib/duration.mjs',
  '/lib/redact.mjs',
  '/lib/citations.mjs',
  '/lib/url-state.mjs',
  '/lib/session-state.mjs',
  '/lib/bracket-layout.mjs',
  '/lib/quick-fixes.mjs',
  '/lib/timeline-sim.mjs',
  '/lib/response-report.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/og.png') return;

  // HTML navigations: NetworkFirst, falling back to cached page or root shell offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit || caches.match('/'))),
    );
    return;
  }

  // Immutable web fonts: CacheFirst
  if (url.pathname.startsWith('/fonts/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone)).catch(() => {});
          }
          return res;
        });
      }),
    );
    return;
  }

  // Static styles & ESM modules: StaleWhileRevalidate
  if (
    url.pathname === '/styles.css' ||
    url.pathname === '/headers-app.mjs' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/lib/')
  ) {
    event.respondWith(
      caches.open(CACHE_VERSION).then((cache) =>
        cache.match(request).then((cached) => {
          const networkPromise = fetch(request)
            .then((res) => {
              if (res.ok) cache.put(request, res.clone()).catch(() => {});
              return res;
            })
            .catch(() => cached);
          return cached || networkPromise;
        }),
      ),
    );
  }
});
