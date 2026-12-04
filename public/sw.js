/* KORG & Yamaha Pro — 100% Offline-First Service Worker */
const CACHE_NAME = 'korg-pro-offline-v1';

// Core app shell & assets (automatically enriched with all built dist/* chunks during vite build)
const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.ico',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
];

function isBypassVersionRequest(url) {
  return url.pathname.endsWith('/version.json') || url.pathname === 'version.json';
}

function isSameOriginAsset(url) {
  return url.origin === self.location.origin;
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        await Promise.all(
          PRECACHE_URLS.map(async (assetUrl) => {
            try {
              const req = new Request(assetUrl, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.ok) {
                await cache.put(assetUrl, res.clone());
              }
            } catch {
              // Ignore missing optional assets offline
            }
          })
        );
      } catch {}
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        );
      } catch {}
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (!url.protocol.startsWith('http')) return;
  if (!isSameOriginAsset(url)) return;

  // Never cache version.json — always fetch fresh from network (no-store)
  if (isBypassVersionRequest(url)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // Skip Vite dev HMR / internal endpoints so development mode never gets stale modules
  if (
    url.pathname.startsWith('/@vite') ||
    url.pathname.startsWith('/@react-refresh') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Navigation requests (SPA HTML shell): Offline-first Cache-First with network fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached =
          (await cache.match(request, { ignoreSearch: true })) ||
          (await cache.match('/index.html')) ||
          (await cache.match('/'));
        if (cached) {
          return cached;
        }
        try {
          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            await cache.put('/index.html', netRes.clone());
          }
          return netRes;
        } catch {
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })()
    );
    return;
  }

  // All other same-origin files (JS, CSS, fonts, images, icons, audio): Offline-first Cache-First
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) {
        return cached;
      }
      try {
        const netRes = await fetch(request);
        if (netRes && netRes.ok && netRes.type !== 'opaque') {
          await cache.put(request, netRes.clone());
        }
        return netRes;
      } catch {
        return cached || Response.error();
      }
    })()
  );
});

async function refreshAllAppCaches(extraUrls, reportProgress) {
  const uniqueUrls = Array.from(
    new Set([...PRECACHE_URLS, ...(Array.isArray(extraUrls) ? extraUrls : [])])
  ).filter((u) => typeof u === 'string' && !u.endsWith('/version.json'));

  const tempCacheName = CACHE_NAME + '-updating';
  const tempCache = await caches.open(tempCacheName);
  const total = Math.max(1, uniqueUrls.length);
  let done = 0;

  for (const targetUrl of uniqueUrls) {
    try {
      const freshReq = new Request(targetUrl, { cache: 'reload' });
      const freshRes = await fetch(freshReq);
      if (freshRes && freshRes.ok) {
        await tempCache.put(targetUrl, freshRes.clone());
      }
    } catch {
      // Skip non-critical asset failures cleanly
    }
    done++;
    reportProgress(Math.min(95, Math.round((done / total) * 90)));
  }

  // Promote refreshed entries into primary CACHE_NAME and wipe obsolete caches
  const mainCache = await caches.open(CACHE_NAME);
  const tempKeys = await tempCache.keys();
  for (const req of tempKeys) {
    const res = await tempCache.match(req);
    if (res) {
      await mainCache.put(req, res);
    }
  }
  const allCaches = await caches.keys();
  await Promise.all(
    allCaches
      .filter((k) => k !== CACHE_NAME)
      .map((k) => caches.delete(k))
  );
  reportProgress(100);
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'REFRESH_CACHE') {
    const port = event.ports && event.ports[0];
    const notify = (payload) => {
      if (port) {
        try {
          port.postMessage(payload);
        } catch {}
      }
    };

    event.waitUntil(
      (async () => {
        try {
          await refreshAllAppCaches(data.urls || [], (pct) => {
            notify({ type: 'CACHE_PROGRESS', progress: pct });
          });
          await self.skipWaiting();
          await self.clients.claim();
          notify({ type: 'CACHE_DONE', progress: 100 });
        } catch {
          notify({ type: 'CACHE_DONE', progress: 100 });
        }
      })()
    );
  }
});
