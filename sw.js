const CACHE_VERSION = 5;
const CACHE = `mat-shell-v${CACHE_VERSION}`;
const ASSETS = [
  "./", "./index.html", "./styles.css", "./app.js", "./core.js", "./cloud.js", "./cloud-config.js", "./vendor/supabase.js",
  "./vendor/supabase.LICENSE.txt",
  "./manifest.webmanifest", "./assets/creature.svg", "./assets/icon.svg",
  "./assets/apple-touch-icon.png", "./assets/icon-192.png", "./assets/icon-512.png",
];
const assetURLs = new Set(ASSETS.map((path) => new URL(path, self.registration.scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(ASSETS.map((path) => new Request(new URL(path, self.registration.scope), { cache: "reload" })))));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => {
      const version = /^mat-shell-v(\d+)$/.exec(key);
      return version && Number(version[1]) < CACHE_VERSION;
    }).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match("./index.html")).then((cached) => cached ?? fetch(request)));
  } else if (assetURLs.has(request.url)) {
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(request)).then((cached) => cached ?? fetch(request)));
  }
});
