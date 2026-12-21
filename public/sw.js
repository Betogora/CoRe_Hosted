const CACHE_NAME = "core-app-shell-v1";
const APP_SHELL = ["/", "/index.html", "/manifest.webmanifest", "/favicon.svg"];
// Asset lists of the latest and the previous build: a tab opened before the last deploy keeps its chunks offline.
const ASSET_BUILDS = "/__core-asset-builds";
// A file shared to the installed app waits here until the app takes it; `src/sharedFile.ts` reads the same names.
const SHARED_FILE_CACHE = "core-shared-file";
const SHARED_FILE_URL = "/__core-shared-file";

const isAppRoute = (url) => !/\.[^/]+$/.test(url.pathname);
const isCacheable = (response, isScript) => response.ok && (!isScript || /^(?:text|application)\/(?:javascript|ecmascript)(?:\s*;|$)/i.test(response.headers.get("Content-Type") || ""));

// The cached HTML starts the app without the network, so its start chunks must be cached before it is.
async function cacheStartAssets(cache, html) {
  await Promise.all([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(async ([, file]) => {
    const isScript = /\.m?js$/.test(file);
    const cached = await cache.match(file, { ignoreVary: true });
    if (cached && isCacheable(cached, isScript)) return;
    const response = await fetch(file);
    if (!isCacheable(response, isScript)) throw new Error(`${file}: ${response.status}`);
    await cache.put(file, response);
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then(async (cache) => {
    await cache.addAll(APP_SHELL);
    await cacheStartAssets(cache, await (await cache.match("/index.html")).text());
  }).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("core-app-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key)))),
    self.registration.navigationPreload?.enable(),
  ]).then(() => self.clients.claim()));
});

async function pruneAssets(cache) {
  const listed = await fetch("/sw-assets.json", { cache: "no-store" }).then((response) => response.ok ? response.json() : null);
  if (!Array.isArray(listed)) return;
  const stored = await cache.match(ASSET_BUILDS);
  const [latest = []] = stored ? await stored.json() : [];
  if (stored && latest.join("\n") === listed.join("\n")) return;
  const keep = new Set([...listed, ...latest]);
  const requests = await cache.keys();
  await Promise.all(requests.filter((request) => {
    const { pathname } = new URL(request.url);
    return pathname.startsWith("/assets/") && !keep.has(pathname);
  }).map((request) => cache.delete(request)));
  await cache.put(ASSET_BUILDS, new Response(JSON.stringify([listed, latest])));
}

async function refreshShell(response) {
  const cache = await caches.open(CACHE_NAME);
  const previous = await cache.match("/index.html");
  const html = await response.clone().text();
  const changed = !previous || await previous.text() !== html;
  if (changed) await cacheStartAssets(cache, html);
  await cache.put("/index.html", response);
  if (changed || !(await cache.match(ASSET_BUILDS))) await pruneAssets(cache);
}

async function receiveSharedFile(request) {
  const form = await request.formData();
  const file = form.getAll("file").find((entry) => typeof entry === "object" && entry !== null && "name" in entry);
  if (file) {
    const cache = await caches.open(SHARED_FILE_CACHE);
    await cache.put(SHARED_FILE_URL, new Response(file, { headers: { "Content-Type": file.type || "application/octet-stream", "X-Core-File-Name": encodeURIComponent(file.name) } }));
  }
  return Response.redirect(new URL("/", self.location.origin).href, 303);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === "POST" && url.origin === self.location.origin && url.pathname === "/share-target") {
    event.respondWith(receiveSharedFile(request).catch(() => Response.redirect(new URL("/", self.location.origin).href, 303)));
    return;
  }
  if (request.method !== "GET") return;
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  const isScript = request.destination === "script" || /\.(?:m?js)$/.test(url.pathname);

  if (request.mode === "navigate") {
    const network = Promise.resolve(event.preloadResponse).then((preloaded) => preloaded || fetch(request));
    // Subscribed before the page can read the body, so the clone still has it.
    event.waitUntil(network.then((response) => response.ok && isAppRoute(url) ? refreshShell(response.clone()) : undefined).catch(() => undefined));
    event.respondWith((async () => {
      // An app route starts from the cached shell without waiting for the network; the next start uses the refreshed one.
      const cached = isAppRoute(url) && await caches.match("/index.html");
      if (cached) return cached;
      try {
        return await network;
      } catch {
        return (await caches.match("/index.html")) || Response.error();
      }
    })());
    return;
  }

  // A prefetch caches a chunk without the `Origin` header a module request sends; with `Vary: Origin` it would never match.
  event.respondWith(caches.match(request, { ignoreVary: true }).then((cached) => cached && isCacheable(cached, isScript) ? cached : fetch(request).then((response) => {
    if (isCacheable(response, isScript)) {
      const copy = response.clone();
      void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
    }
    return response;
  })));
});
