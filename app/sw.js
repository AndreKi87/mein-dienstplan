// Offline-Speicher: immer zuerst die neueste Version aus dem Netz, ohne Internet die gespeicherte.
const PREFIX = "mein-dienstplan-app-";
const CACHE = PREFIX + "v1";
const FILES = ["./", "index.html", "style.css", "app.js", "import.js", "manifest.json", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  // nur eigene alte Zwischenspeicher löschen, auf derselben Adresse können andere Apps liegen
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
        return res;
      })
      .catch(async () => (await (await caches.open(CACHE)).match(e.request, { ignoreSearch: true })) || Response.error())
  );
});
