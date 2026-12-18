// Pulled into the generated service worker (vite.config.ts, workbox.importScripts).
// Tapping the rest timer's "Rest over" notification closes it and brings the
// app to the front; its Dismiss button just closes it.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ('focus' in client) return client.focus();
      }
      return self.clients.openWindow('/');
    }),
  );
});
