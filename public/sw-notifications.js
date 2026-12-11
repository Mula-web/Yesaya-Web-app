// Service Worker for yesaya: background Web Push, periodic suggestions, notification navigation & offline shell cache
const OFFLINE_SHELL_CACHE = 'yesaya-shell-v2';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(OFFLINE_SHELL_CACHE).then((cache) => {
      return Promise.allSettled(
        CORE_ASSETS.map((asset) =>
          fetch(asset, { cache: 'no-cache' })
            .then((resp) => {
              if (resp.ok) return cache.put(asset, resp);
              return undefined;
            })
            .catch(() => undefined),
        ),
      );
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('yesaya-shell-') && k !== OFFLINE_SHELL_CACHE)
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

// Provide offline app-shell & navigation fallback when running outside Workbox precache (dev / preview)
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/@')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(OFFLINE_SHELL_CACHE).then((cache) => cache.put('/', copy)).catch(() => {});
          }
          return resp;
        })
        .catch(async () => {
          const cached =
            (await caches.match(req)) ||
            (await caches.match('/')) ||
            (await caches.match('/index.html'));
          return cached || Response.error();
        }),
    );
    return;
  }

  if (/\.(png|svg|ico|woff2|css|js|webmanifest)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((resp) => {
            if (resp.ok) {
              const copy = resp.clone();
              caches.open(OFFLINE_SHELL_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return resp;
          })
          .catch(() => cached || Response.error());
        return cached || networkFetch;
      }),
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.focus();
            if (targetUrl && 'postMessage' in client) {
              client.postMessage({ type: 'YESAYA_NAVIGATE', url: targetUrl });
            }
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  try {
    const payload = event.data.json();
    const title = payload.title || 'yesaya';
    const options = {
      body: payload.body || 'You have a new suggestion on yesaya.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag || 'yesaya-push',
      renotify: true,
      data: { url: payload.url || '/' },
    };
    event.waitUntil(self.registration.showNotification(title, options));
  } catch {
    const text = event.data.text();
    event.waitUntil(
      self.registration.showNotification('yesaya', {
        body: text,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
      }),
    );
  }
});

// Background periodic sync for Android/Desktop PWAs even when app is closed
self.addEventListener('periodicsync', (event) => {
  if (event.tag !== 'yesaya-suggestions-sync') return;
  event.waitUntil(
    (async () => {
      try {
        const sub = await self.registration.pushManager.getSubscription();
        const endpoint = sub ? sub.endpoint : '';
        const resp = await fetch(
          `/api/push/suggestions${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`,
        );
        if (!resp.ok) return;
        const data = await resp.json();
        const items = Array.isArray(data.suggestions) ? data.suggestions.slice(0, 2) : [];
        for (const item of items) {
          await self.registration.showNotification(item.title || 'yesaya suggestion', {
            body: item.body || 'Tap to check out this match on yesaya.',
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: item.tag || `yesaya-sug-${Date.now()}`,
            data: { url: item.url || '/?tab=discover' },
          });
        }
      } catch {
        // Ignore offline periodic sync attempts
      }
    })(),
  );
});
