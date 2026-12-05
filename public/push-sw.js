/* BrewFlow POS — Background Web Push Service Worker Handlers */

self.addEventListener('push', (event) => {
  let payload = {
    title: 'BrewFlow POS',
    body: 'Ada notifikasi operasional baru.',
    tag: 'brewflow-ops-' + Date.now(),
    targetPage: 'dashboard',
    url: '/',
    requireInteraction: false,
    notificationId: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body : payload.body,
          tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag : payload.tag,
          targetPage:
            typeof parsed.targetPage === 'string' && parsed.targetPage.trim()
              ? parsed.targetPage
              : payload.targetPage,
          url: typeof parsed.url === 'string' && parsed.url.trim() ? parsed.url : payload.url,
          requireInteraction: Boolean(parsed.requireInteraction),
          notificationId:
            typeof parsed.notificationId === 'string' ? parsed.notificationId : payload.notificationId,
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text && text.trim()) {
          payload.body = text.trim();
        }
      } catch {
        // Ignore unreadable push body
      }
    }
  }

  const targetUrl =
    payload.url && payload.url.startsWith('/')
      ? payload.url
      : '/?page=' + encodeURIComponent(payload.targetPage || 'dashboard');

  const options = {
    body: payload.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.tag,
    renotify: true,
    requireInteraction: payload.requireInteraction,
    vibrate: [180, 90, 180],
    data: {
      url: targetUrl,
      targetPage: payload.targetPage || 'dashboard',
      notificationId: payload.notificationId || payload.tag,
    },
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, options),
      (async () => {
        try {
          if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
            await self.navigator.setAppBadge();
          }
        } catch {
          // Ignore unsupported badge API
        }
      })(),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = (event.notification && event.notification.data) || {};
  const targetPage = typeof data.targetPage === 'string' ? data.targetPage : 'dashboard';
  const targetUrl =
    typeof data.url === 'string' && data.url.startsWith('/')
      ? data.url
      : '/?page=' + encodeURIComponent(targetPage);

  event.waitUntil(
    (async () => {
      try {
        if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
          await self.navigator.clearAppBadge();
        }
      } catch {
        // Ignore badge clear errors
      }

      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        try {
          const clientUrl = new URL(client.url);
          if (clientUrl.origin === self.location.origin) {
            client.postMessage({
              type: 'BREWFLOW_NOTIFICATION_CLICK',
              targetPage,
              url: targetUrl,
              notificationId: data.notificationId || '',
            });
            if ('focus' in client) {
              await client.focus();
            }
            return;
          }
        } catch {
          // Continue searching clients
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        try {
          client.postMessage({ type: 'BREWFLOW_PUSH_SUBSCRIPTION_CHANGED' });
        } catch {
          // Ignore postMessage failures
        }
      }
    })()
  );
});
