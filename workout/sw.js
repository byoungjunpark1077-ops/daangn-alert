/* 운동 코치 서비스 워커: 오프라인 실행. API 요청(api.anthropic.com)은 건드리지 않음 */
const CACHE = 'workout-coach-v31';
const SHELL = [
  './', 'index.html', 'app.css', 'app.js', 'engine.js', 'ai.js', 'my-history.js', 'manifest.webmanifest',
  'vendor/anthropic-sdk.mjs', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' → 브라우저 HTTP 캐시에 남은 옛 파일을 담지 않게
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('workout-coach-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => {
      const copy = r.clone(); caches.open(CACHE).then((c) => c.put('index.html', copy)); return r;
    }).catch(() => caches.match('index.html')));
    return;
  }
  // 큰 SDK·아이콘은 캐시 우선
  if (/\/(vendor|icons)\//.test(url.pathname)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
    return;
  }
  // 앱 코드는 네트워크 우선(업데이트가 바로 보이게), 오프라인이면 캐시
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// 휴식 알림을 누르면 앱으로 돌아가기
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = list.find((x) => x.url.includes('/workout/'));
    if (c) return c.focus();
    return self.clients.openWindow('./');
  })());
});
