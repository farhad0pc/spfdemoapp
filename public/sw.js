// Caesar Central Hub — Root Service Worker (v3.0.6)
// Lightweight installability & network-first passthrough (never caches authenticated API payloads)

const SW_VERSION = 'caesar-hub-v3.0.6';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SW_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request).catch(() => {
      if (request.mode === 'navigate') {
        return new Response(
          '<!doctype html><html><body style="background:#090d16;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h2 style="margin-bottom:8px">CAESAR CENTRAL HUB</h2><p style="opacity:.8;font-size:14px">Çevrimdışı / Offline — Lütfen internet bağlantınızı kontrol edin.</p></div></body></html>',
          {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }
        );
      }
      return new Response('', { status: 503, statusText: 'Offline' });
    })
  );
});
