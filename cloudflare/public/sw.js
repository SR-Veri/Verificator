const cacheName = 'veri-cloudflare-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.mode !== 'navigate' || new URL(request.url).pathname !== '/') return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(cacheName);
        await cache.put('/', response.clone()).catch(() => {});
      }
      return response;
    } catch {
      const cached = await caches.match('/', { cacheName });
      return cached || Response.error();
    }
  })());
});
