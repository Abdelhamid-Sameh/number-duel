// Service worker: keeps the site itself on the device so solo mode works offline.
// vite.config.ts fills in the two placeholders below and publishes this as /sw.js.
const CACHE = "number-duel-__VERSION__";
const FILES = __FILES__;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(FILES))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  // Every page is the same index.html, stored as "/".
  const key = event.request.mode === "navigate" ? "/" : event.request;
  // Files are served with "Vary: Origin", which would make script requests miss the stored copy.
  event.respondWith(caches.match(key, { ignoreVary: true }).then((hit) => hit ?? fetch(event.request)));
});
