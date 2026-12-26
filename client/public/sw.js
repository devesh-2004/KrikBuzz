const SHELL_CACHE = "krikbuzz-shell-v1";
const DATA_CACHE = "krikbuzz-scorecard-v1";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icon-192.svg",
  "/icon-512.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableMatchSnapshotGet(url) {
  const path = url.pathname;
  return (
    path === "/api/matches" ||
    /^\/api\/matches\/[^/]+$/.test(path)
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Never cache non-GET requests (e.g., POST /simulate, /predictions, /chat, /ask)
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);

  // Never cache WebSocket upgrades or auth endpoints
  if (
    url.pathname.startsWith("/ws") ||
    url.pathname.startsWith("/api/auth")
  ) {
    return;
  }

  // Network-first cache strictly for GET /api/matches and GET /api/matches/:id
  if (url.pathname.startsWith("/api/")) {
    if (!isCacheableMatchSnapshotGet(url)) {
      return;
    }

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(DATA_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Same-origin static shell assets (network-first with cache fallback)
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === "navigate") {
            return caches.match("/index.html");
          }
          return Response.error();
        })
    );
  }
});
