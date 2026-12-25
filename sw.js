/* 오프라인 캐시. 버전은 빌드할 때 파일 내용으로 정해집니다. */
var PREFIX = 'shift-calendar-', CACHE = PREFIX + '637457a44a';
var FILES = ["./","index.html","style.css","app.js","manifest.json","icon-192.png","icon-512.png"];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) { /* 같은 주소의 다른 앱 캐시는 건드리지 않음 */
  e.waitUntil(caches.keys().then(function (k) { return Promise.all(k.filter(function (n) { return n.indexOf(PREFIX) === 0 && n !== CACHE; }).map(function (n) { return caches.delete(n); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(e.request, { ignoreSearch: true }).then(function (r) {
      return r || fetch(e.request).catch(function (x) { if (e.request.mode === 'navigate') return c.match('./'); throw x; });
    });
  }));
});
