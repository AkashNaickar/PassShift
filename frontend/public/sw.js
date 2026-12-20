/* Increment the cache revision whenever a fallback asset changes. */
const CACHE = "passshift-offline-v5";
const SHELL = ["/offline.html", "/offline-shell.js", "/offline.css", "/pass.svg", "/manifest.webmanifest", "/pass-192.png", "/pass-512.png"];
const PRECACHE_CONCURRENCY = 2;

async function precache(cache) {
  const queue = SHELL.slice();
  const worker = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const response = await fetch(new Request(path, { cache: "reload", credentials: "omit" }));
      if (!response.ok) throw new Error(`Precache failed: ${path} (${response.status})`);
      await cache.put(path, response);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PRECACHE_CONCURRENCY, queue.length) }, worker));
}

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(precache));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith("passshift-offline-") && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Only fixed public assets may be served from the cache. API and OAuth requests bypass it.
  if (SHELL.includes(url.pathname) && !url.search) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match(url.pathname) ?? fetch(request)));
    return;
  }
  if (request.mode !== "navigate" || !["/", "/index.html"].includes(url.pathname)) return;
  if (url.searchParams.has("code") || url.searchParams.has("state") || url.searchParams.has("error")) return;
  event.respondWith(fetch(request).then(response => {
    if (response.status >= 500) throw new Error("Site unavailable");
    return response;
  }).catch(async () => {
    const cache = await caches.open(CACHE);
    return await cache.match("/offline.html") ?? Response.error();
  }));
});
