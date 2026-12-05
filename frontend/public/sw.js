/* IRONX Service Worker — Resilient Offline & Deploy-Safe Caching (v5.0)
   - Network-First for HTML/navigation shell so newly deployed chunk hashes stay in sync (never serves stale index.html when online)
   - Cache-First ONLY for valid non-HTML hashed assets (/assets/*) and static media (/sounds/*, /fonts/*, /img/*, /gif/*) with generous mobile timeout
   - Never caches SPA HTML fallbacks into /assets/*
   - Never intercepts /api/* or MediaPipe WASM/model binaries
*/
const CACHE_NAME = 'ironx-v5.0';

const PRECACHE_ASSETS = [
  './',
  'index.html',
  'manifest.json',
  'manifest.json?v=4',
  'icon-180.png',
  'icon-512.png',
  'favicon.ico'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(PRECACHE_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil(
    self.registration.showNotification(data.title || 'IRONX', {
      body: data.body || '',
      icon: 'icon-512.png',
      badge: 'icon-180.png',
      tag: data.tag || 'ironx',
      renotify: true
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((clients) => {
      const c = clients.find((client) => 'focus' in client);
      return c ? c.focus() : self.clients.openWindow('./');
    })
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== location.origin) return;

  // Never intercept authenticated API endpoints
  if (url.pathname.startsWith('/api/')) return;

  // Never intercept large MediaPipe WASM / PoseLandmarker binaries
  if (url.pathname.includes('/mediapipe/') || url.pathname.endsWith('.wasm') || url.pathname.endsWith('.task')) return;

  const isHashedAsset = url.pathname.includes('/assets/');
  const isMedia = url.pathname.includes('/img/') || url.pathname.includes('/gif/') || url.pathname.includes('/sounds/') || url.pathname.includes('/fonts/');

  // 1. Hashed build assets & media: Cache-First, validating Content-Type so HTML 404 rewrites never poison JS caches
  if (isHashedAsset || isMedia) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 18000);
          const response = await fetch(request, { signal: controller.signal });
          clearTimeout(timer);
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          // Guard against Render/static rewrite returning index.html for an expired JS/CSS chunk URL
          if (response && response.ok && !(isHashedAsset && ct.includes('text/html'))) {
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          return cached || new Response('Asset temporarily unavailable', { status: 504 });
        }
      })
    );
    return;
  }

  // 2. Navigation / HTML App Shell: Network-First so new deploys never load stale index.html -> broken chunks;
  //    falls back seamlessly to cached shell when offline or unreachable.
  if (request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const response = await fetch(request, { signal: controller.signal, cache: 'no-cache' });
          clearTimeout(timer);
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          if (response && response.ok && ct.includes('text/html')) {
            cache.put('index.html', response.clone());
            cache.put('./', response.clone());
            return response;
          }
        } catch {}

        const cachedShell =
          (await cache.match(request)) ||
          (await cache.match('./')) ||
          (await cache.match('/')) ||
          (await cache.match('index.html'));
        if (cachedShell) return cachedShell;

        return new Response(
          '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>IRONX</title><style>body{background:#09090B;color:#FFFFFF;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}</style></head><body><div style="text-align:center"><h1>IRONX</h1><p>Offline — check your internet connection</p></div></body></html>',
          { headers: { 'Content-Type': 'text/html' } }
        );
      })
    );
    return;
  }

  // 3. Other static resources (manifest, icons): Stale-While-Revalidate
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = (async () => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6000);
          const response = await fetch(request, { signal: controller.signal });
          clearTimeout(timer);
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        } catch {
          return cached;
        }
      })();
      return cached || networkPromise;
    })
  );
});
