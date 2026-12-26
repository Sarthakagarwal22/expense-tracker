self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = event.notification.data || {};
  const rawUrl =
    typeof data.url === 'string' && data.url.startsWith('/')
      ? data.url
      : Number.isInteger(Number(data.expenseId)) && Number(data.expenseId) > 0
      ? `/expenses/${Number(data.expenseId)}`
      : '/';

  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clients) => {
        for (const client of clients) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            await client.focus();
            if (data.expenseId) {
              client.postMessage({
                type: 'auto_added_expense',
                expenseId: Number(data.expenseId),
                url: rawUrl,
              });
            } else if ('navigate' in client) {
              try {
                await client.navigate(targetUrl);
              } catch {
                // Ignore if navigation is disallowed in this client state
              }
            }
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
