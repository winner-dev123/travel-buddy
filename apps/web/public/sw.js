// Travel Buddy service worker: Web Push only (NOTIF-005). No caching and no fetch handler, so it never
// changes how pages load. The backend sends { title, body, data } where data holds IDs only
// (notification_id, type, entity_type, entity_id); see backend/app/modules/notifications/webpush.py.
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = {};
  }
  const data = message.data && typeof message.data === 'object' ? message.data : {};
  const title = typeof message.title === 'string' && message.title ? message.title : 'Travel Buddy';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === 'string' ? message.body : '',
      icon: '/brand/icon-192.png',
      badge: '/brand/logo-64.png',
      // One notification per platform notification: a re-delivery replaces instead of stacking.
      tag: typeof data.notification_id === 'string' ? data.notification_id : undefined,
      data,
    }),
  );
});

const UUID = /^[0-9a-f-]{36}$/i;

/** Where a click goes: the post for post notifications, otherwise the notification centre. */
function targetPath(data) {
  if (data && data.entity_type === 'post' && UUID.test(String(data.entity_id))) return `/posts/${data.entity_id}`;
  return '/notifications';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(targetPath(event.notification.data), self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          await client.focus();
          if ('navigate' in client) await client.navigate(url).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
