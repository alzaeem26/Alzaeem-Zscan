/* Z.scan: static app shell and lazy cache for pinned, same-origin OCR assets. */
var CACHE = 'zscan-v4-rtl';
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.add('./index.html');
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(self.clients.claim());
});
self.addEventListener('fetch', function (e) {
  var scope = self.registration.scope;
  if (e.request.method !== 'GET' || !e.request.url.startsWith(scope)) return;
  var key = e.request.mode === 'navigate' && e.request.url === scope ? './index.html' : e.request;
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(key).then(function (hit) {
      if (hit) return hit;
      return fetch(e.request).then(function (resp) {
        if (!resp.ok) return resp;
        // Cache only the app shell and app-provided OCR model/worker files, not other input.
        var local = new URL(e.request.url).pathname.slice(new URL(scope).pathname.length);
        if (local !== 'index.html' && !/^ocr\/[\w.-]+$/.test(local)) return resp;
        return c.put(e.request, resp.clone()).catch(function () {}).then(function () { return resp; });
      });
    });
  }));
});
