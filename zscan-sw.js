/* Z.scan: fresh online navigation, offline shell and pinned OCR assets. */
const VERSION = 'v0.4.38';
const CACHE = 'zscan-v0438';
const PRIOR_OCR_CACHES = ['zscan-v0437', 'zscan-v0436', 'zscan-v0434', 'zscan-v0431', 'zscan-v0428', 'zscan-v0427', 'zscan-v0425', 'zscan-v0423', 'zscan-v0422', 'zscan-v0421', 'zscan-v0420', 'zscan-v0419', 'zscan-v0418', 'zscan-v0414', 'zscan-v0413', 'zscan-v0412', 'zscan-v048'];
const ROOT = new URL(self.registration.scope);
const INSTALL_FILES = ['manifest.webmanifest','zscan-icon-192.png','zscan-icon-512.png','zscan-brand.png','zscan-favicon.png'].map(file => new URL(file,ROOT).href);
const SHELL = new URL('index.html', ROOT).href;
async function fetchShell(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, {cache:'no-store', signal:controller.signal});
    if (!response.ok || response.redirected || !/text\/html/i.test(response.headers.get('Content-Type') || '')) throw new Error('App shell unavailable');
    const text = await response.clone().text();
    const match = text.match(/<bdi id="appVersion"[^>]*>(v\d+\.\d+\.\d+)<\/bdi>/);
    if (!match) throw new Error('Unrecognized app shell');
    return {response, version:match[1]};
  } finally { clearTimeout(timeout); }
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const {response, version} = await fetchShell(SHELL);
    if (version !== VERSION) throw new Error('App and worker versions do not match');
    const cache = await caches.open(CACHE);
    await cache.put(SHELL, response);
    await cache.addAll(INSTALL_FILES);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data === 'ZSCAN_VERSION' && event.ports[0]) event.ports[0].postMessage(VERSION);
});
async function appShell(request) {
  const cache = await caches.open(CACHE);
  try {
    const {response, version} = await fetchShell(request.url);
    const online = version.slice(1).split('.').map(Number);
    const current = VERSION.slice(1).split('.').map(Number);
    const firstDiff = online.findIndex((value, i) => value !== current[i]);
    if (firstDiff >= 0 && online[firstDiff] < current[firstDiff]) throw new Error('Older shell from network');
    try { if (version === VERSION) await cache.put(SHELL, response.clone()); } catch (_) { /* Allow online use if caching fails. */ }
    return response;
  } catch (_) {
    return (await cache.match(SHELL)) || Response.error();
  }
}
async function ocrAsset(request) {
  const cache = await caches.open(CACHE);
  const match = await cache.match(request);
  if (match) return match;
  // The v0.4.8 and v0.4.12 releases shipped these same pinned OCR assets.
  for (const name of PRIOR_OCR_CACHES) {
    if (!(await caches.has(name))) continue;
    const previous = await (await caches.open(name)).match(request);
    if (previous) {
      try { await cache.put(request, previous.clone()); } catch (_) {}
      return previous;
    }
  }
  const response = await fetch(request);
  if (response.ok) {
    try { await cache.put(request, response.clone()); } catch (_) {}
  }
  return response;
}
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== ROOT.origin) return;
  if (request.mode === 'navigate' && (url.pathname === ROOT.pathname || url.pathname === new URL(SHELL).pathname)) {
    event.respondWith(appShell(request));
  } else if (url.pathname.startsWith(new URL('pdf-engine/',ROOT).pathname) || INSTALL_FILES.includes(url.href) || url.href === new URL('zscan-pdf-table.mjs',ROOT).href) {
    event.respondWith(caches.open(CACHE).then(async cache => {
      const hit = await cache.match(request); if (hit) return hit;
      if (url.pathname.startsWith(new URL('pdf-engine/',ROOT).pathname)) {
        for (const old of ['zscan-v0437', 'zscan-v0436', 'zscan-v0434', 'zscan-v0431', 'zscan-v0428', 'zscan-v0427', 'zscan-v0425', 'zscan-v0423','zscan-v0422']) {
          if (!await caches.has(old)) continue;
          const previous = await (await caches.open(old)).match(request);
          if (previous) return previous; // Unchanged bundled PDF engine.
        }
      }
      const response = await fetch(request);
      if (response.ok) try { await cache.put(request,response.clone()); } catch (_) {}
      return response;
    }));
  } else if (url.pathname.startsWith(ROOT.pathname) && /^ocr\/[\w.-]+$/.test(url.pathname.slice(ROOT.pathname.length))) {
    event.respondWith(ocrAsset(request));
  }
});
