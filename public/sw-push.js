// Custom Service Worker handlers for mobile & desktop Push Notifications
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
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
  let title = 'Хронометр Адена';
  let body = 'Новое уведомление';
  let url = '/';
  let tag = 'aden-push';

  if (event.data) {
    try {
      const payload = event.data.json();
      if (payload && typeof payload.title === 'string') title = payload.title;
      if (payload && typeof payload.body === 'string') body = payload.body;
      if (payload && typeof payload.url === 'string') url = payload.url;
      if (payload && typeof payload.tag === 'string') tag = payload.tag;
    } catch {
      const text = event.data.text();
      if (text) body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag,
      renotify: true,
      data: { url },
    }),
  );
});
