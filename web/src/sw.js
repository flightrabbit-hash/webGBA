const VERSION = "__WEBGBA_VERSION__";
const FILES = ["__WEBGBA_FILES__"];
const LAZY = ["__WEBGBA_LAZY__"];
const CACHE = `webgba-${VERSION}`;
const LIST = "/__files.json";
const LATER = new Map(LAZY);

async function reuse(cache) {
  const missing = new Map(FILES);
  const later = new Map(LAZY);
  for (const key of await caches.keys()) {
    if (!missing.size && !later.size) break;
    if (!key.startsWith("webgba-") || key === CACHE) continue;
    const old = await caches.open(key);
    let list = null;
    try {
      list = await (await old.match(LIST))?.json();
    } catch {
      list = null;
    }
    if (!list || typeof list !== "object") continue;
    for (const table of [missing, later]) {
      for (const [url, hash] of [...table]) {
        if (list[url] !== hash) continue;
        const hit = await old.match(url);
        if (!hit) continue;
        await cache.put(url, hit);
        table.delete(url);
      }
    }
  }
  return [...missing.keys()];
}

async function keep(paths) {
  const cache = await caches.open(CACHE);
  for (const path of paths) {
    if (!LATER.has(path) || (await cache.match(path))) continue;
    try {
      await cache.add(new Request(path, { cache: "no-cache" }));
    } catch {}
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const need = await reuse(cache);
      await cache.addAll(need.map((url) => new Request(url, { cache: "no-cache" })));
      await cache.put(LIST, new Response(JSON.stringify(Object.fromEntries([...FILES, ...LAZY])), { headers: { "content-type": "application/json" } }));
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("webgba-") && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skipWaiting") self.skipWaiting();
  else if (Array.isArray(event.data?.keep)) event.waitUntil(keep(event.data.keep.filter((path) => typeof path === "string")));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate" && !/\.[a-z0-9]+$/i.test(url.pathname.replace(/\/index\.html$/, "/"))) {
    event.respondWith(
      (async () => {
        const hit = await caches.match("/index.html", { cacheName: CACHE });
        if (hit) return hit;
        return fetch(request);
      })(),
    );
    return;
  }
  const work = (async () => {
    const hit = await caches.match(url.pathname, { cacheName: CACHE });
    if (hit) return { response: hit, saving: null };
    const response = await fetch(request);
    if (!LATER.has(url.pathname) || response.status !== 200 || response.type !== "basic" || request.headers.has("range")) return { response, saving: null };
    const copy = response.clone();
    return { response, saving: caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)) };
  })();
  event.respondWith(work.then((result) => result.response));
  event.waitUntil(work.then((result) => result.saving).catch(() => {}));
});
