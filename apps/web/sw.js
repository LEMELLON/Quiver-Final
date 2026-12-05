/* global self, caches, fetch, URL, Response */
const CACHE_NAME = 'quiver-offline-shell-v1';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/login.html',
  '/signup.html',
  '/repo.html',
  '/maker.html',
  '/taker.html',
  '/css/theme.css',
  '/css/components.css',
  '/css/maker.css',
  '/css/taker.css',
  '/js/ui.js',
  '/js/supabase.js',
  '/js/offline-store.js',
  '/js/quiz-share.js',
  '/js/doc-ingest.js',
  '/js/ocr-engine.js',
  '/js/ocr-preprocess.js',
  '/js/text-fixer.js',
  '/js/pdf-viewer.js',
  '/js/pptx-viewer.js',
  '/js/image-viewer.js',
  '/js/highlighter.js',
  '/js/maker-utils.js',
  '/js/taker-utils.js',
  '/js/qwen-local.js',
  '/js/qwen-worker.js',
  '/js/pages/auth.js',
  '/js/pages/repo.js',
  '/js/pages/maker.js',
  '/js/pages/taker.js',
  '/js/vendor/pdf.min.js',
  '/js/vendor/pdf.worker.min.js',
  '/js/vendor/jszip.min.js',
  '/js/vendor/compromise.mjs',
  '/js/vendor/pdf2md.mjs',
  '/ocr/tesseract.min.js',
  '/ocr/worker.min.js',
  '/ocr/lang/eng.traineddata.gz',
];

function shouldBypass(url) {
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith('/api/')) return true;
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (shouldBypass(url)) return;

  const isImmutableAsset =
    url.pathname.startsWith('/js/vendor/') || url.pathname.startsWith('/ocr/');

  if (isImmutableAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  // Network-first with offline cache fallback for app shell, HTML, CSS, JS
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        return new Response('Offline — resource not cached yet.', { status: 503 });
      })
  );
});
