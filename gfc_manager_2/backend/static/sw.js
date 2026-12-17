const CACHE_NAME = "gfc2-shell-v1";
const SHELL = [
  "/gfc2/",
  "/gfc2/manifest.webmanifest",
  "/gfc2/assets/styles.css?v=20261218-pwa1",
  "/gfc2/assets/app.js?v=20261218-pwa1",
  "/gfc2/assets/js/financial-engine.js",
  "/gfc2/assets/pwa-icon.svg"
];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("gfc2-") && key !== CACHE_NAME).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/gfc2/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put("/gfc2/", response.clone()));
      return response;
    }).catch(() => caches.match("/gfc2/")));
    return;
  }
  if (url.pathname.startsWith("/gfc2/assets/") || url.pathname === "/gfc2/manifest.webmanifest") {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response.ok) caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone()));
      return response;
    })));
  }
});