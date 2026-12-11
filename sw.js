// Service worker: caché de la app (funciona sin conexión) y recepción de
// imágenes compartidas desde Android ("Compartir" -> Pelis y Series JR).
const CACHE = "pelisjr-v5";
const SHARE_CACHE = "pelisjr-shared";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./js/app.js",
  "./js/db.js",
  "./js/identify.js",
  "./js/tmdb.js",
  "./js/settings.js",
  "./js/vendor/anthropic-sdk.js",
  "./js/vendor/capacitor-core.js",
  "./js/native.js",
  "./js/sync.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./favicon.ico",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);

  // Imagen compartida desde otra app (Instagram, Galería...)
  if (e.request.method === "POST" && url.pathname.endsWith("/share-target")) {
    e.respondWith(
      (async () => {
        const form = await e.request.formData();
        const files = form.getAll("image").filter((f) => f && f.size);
        const cache = await caches.open(SHARE_CACHE);
        await Promise.all(
          files.map((f, i) =>
            cache.put(`shared-${Date.now()}-${i}`, new Response(f, { headers: { "Content-Type": f.type } }))
          )
        );
        return Response.redirect("./?shared=1", 303);
      })()
    );
    return;
  }

  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;

  // Red primero (para recibir actualizaciones), caché si no hay conexión
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
