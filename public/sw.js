// Bump the version when changing any guide asset. Never cache the app or API.
const prefix = "rescue-offline-help-";
const version = prefix + "v4";
const assets = new Map([
  ["/offline.html", /text\/html/i],
  ["/operator-guide.html", /text\/html/i],
  ["/offline.css", /text\/css/i],
  ["/offline.js", /(?:text|application)\/javascript/i],
]);

async function installGuides() {
  const responses = await Promise.all(Array.from(assets, async ([path, type]) => {
    const response = await fetch(path, { credentials: "omit", cache: "reload", redirect: "error" });
    if (!response.ok || !type.test(response.headers.get("content-type") || "")) {
      throw new Error("Guide file unavailable: " + path);
    }
    // A missing HTML file can return the host's SPA fallback with HTTP 200.
    if (path.endsWith(".html") && !(await response.clone().text()).includes('data-guide="' + path + '"')) {
      throw new Error("Unexpected guide page: " + path);
    }
    return [path, response];
  }));
  const cache = await caches.open(version);
  await Promise.all(responses.map(([path, response]) => cache.put(path, response)));
  await self.skipWaiting();
}

self.addEventListener("install", (event) => event.waitUntil(installGuides()));
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((key) => key.startsWith(prefix) && key !== version);
    await Promise.all(old.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function saved(path) {
  return (await caches.open(version)).match(path);
}

async function openPortal(request, guide) {
  let response;
  try {
    response = await fetch(request, { cache: "no-store" });
    if (response.status < 500) return response;
  } catch {
    // Only the public reference for this portal can be substituted offline.
  }
  return await saved(guide) || response || new Response("Offline guide unavailable. Reconnect and reload.", {
    status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== self.location.origin) return;
  if (assets.has(pathname)) {
    event.respondWith(saved(pathname).then((response) => response || fetch(request)));
  } else if (request.mode === "navigate") {
    if (pathname === "/" || pathname === "/index.html") {
      event.respondWith(openPortal(request, "/offline.html"));
    } else if (pathname === "/control-room" || pathname === "/control-room/") {
      event.respondWith(openPortal(request, "/operator-guide.html"));
    }
  }
});
