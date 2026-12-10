// Service Worker notification interaction & background alert helpers for yesaya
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
      body: payload.body || 'You have a new update on yesaya.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag || 'yesaya-push',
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
