/* Nevarro service worker — browser notifications for new newsletter editions.
 *
 * Sends are payload-less: on a `push` we fetch the newest issue from the API
 * (its base URL is passed as `?api=...` when the page registers this worker)
 * and show it. The fetch is credentialed so the session cookie rides along even
 * with the tab closed. Works on localhost (same-site cookie); cross-site prod
 * needs the auth cookie to be SameSite=None.
 */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function apiBase() {
  return new URL(self.location).searchParams.get('api') || '';
}

self.addEventListener('push', (event) => {
  event.waitUntil(showLatest());
});

async function showLatest() {
  let title = 'New in your Nevarro inbox';
  let body = 'You have a new newsletter edition to read.';
  let url = '/inbox';

  try {
    const res = await fetch(apiBase() + '/notifications/latest', { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      if (data && data.issue) {
        title = data.issue.sender || title;
        body = data.issue.subject || body;
        url = '/issue/' + data.issue.id;
      }
    }
  } catch {
    // fall back to the generic copy above
  }

  await self.registration.showNotification(title, {
    body,
    icon: '/apple-touch-icon.png',
    badge: '/apple-touch-icon.png',
    tag: 'nevarro-new-issue',
    renotify: true,
    data: { url },
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/inbox';
  event.waitUntil(openOrFocus(target));
});

async function openOrFocus(path) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of windows) {
    if ('focus' in client) {
      if ('navigate' in client) client.navigate(path).catch(() => {});
      return client.focus();
    }
  }
  if (self.clients.openWindow) return self.clients.openWindow(path);
}
