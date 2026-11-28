// Service worker for the installed web app (PWA).
// - Page loads: network first, so a new deploy shows up on the next open; the cached shell is the offline fallback.
// - Hashed bundles and static files (/_expo/static/, /assets/, /icons/): cache first (their names change when the
//   content does). Exercise images (/exercise-media/) are cache first too, so one view keeps them offline.
//   Anything else (an unhashed dev bundle, an API path) always goes to the network.
// - Other origins (Supabase, the coach server) and Vercel's own paths (/_vercel/, Web Analytics) are never touched.
const CACHE = "ascend-v2";
const CACHE_FIRST = ["/_expo/static/", "/assets/", "/icons/", "/exercise-media/"];
const SHELL = "/index.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([SHELL, "/manifest.webmanifest"])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/_vercel/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(SHELL, copy));
          }
          return response;
        })
        .catch(() => caches.match(SHELL)),
    );
    return;
  }

  if (!CACHE_FIRST.some((prefix) => url.pathname.startsWith(prefix))) return;
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
