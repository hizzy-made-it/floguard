/* FloGuard CRM service worker — new-lead push alerts only (no offline caching).
 * Payload shape: server/lib/push.js buildLeadPush(). Scope: /crm/ */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'New FloGuard lead', body: event.data && event.data.text() }; }
  const title = d.title || 'New FloGuard lead';
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: d.icon || '/crm/icons/icon-192.png',
    badge: d.badge || '/crm/icons/badge-96.png',
    tag: d.tag || undefined,
    renotify: true,
    requireInteraction: false,
    timestamp: d.ts || Date.now(),
    vibrate: [120, 60, 120],
    data: { url: d.url || '/crm/' },
    actions: [{ action: 'open', title: 'Open lead' }],
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/crm/', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.location.origin + '/crm/')) {
        await w.focus();
        w.postMessage({ type: 'fg-open-lead', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
