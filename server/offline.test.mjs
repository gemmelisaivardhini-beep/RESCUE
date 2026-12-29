import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const asset = (path) => readFileSync(new URL("../public" + path, import.meta.url), "utf8");
const origin = "https://rescue.example";
const files = {
  "/offline.html": "text/html",
  "/operator-guide.html": "text/html",
  "/offline.css": "text/css",
  "/offline.js": "text/javascript",
};

function worker() {
  const listeners = {};
  const stores = new Map([["rescue-offline-help-old", new Map()], ["other-app", new Map()]]);
  const cache = {
    keys: async () => [...stores.keys()],
    delete: async (key) => stores.delete(key),
    open: async (key) => {
      if (!stores.has(key)) stores.set(key, new Map());
      const store = stores.get(key);
      return {
        put: async (path, value) => store.set(path, value),
        match: async (path) => store.get(path)?.clone(),
      };
    },
  };
  const network = {
    fetch(path, options) {
      assert.ok(Object.hasOwn(files, path));
      assert.equal(options.credentials, "omit");
      return new Response(asset(path), { headers: { "Content-Type": files[path] } });
    },
  };
  const self = {
    location: { origin },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    skipWaiting() {},
    clients: { claim() {} },
  };
  runInNewContext(asset("/sw.js"), {
    URL, Response, self, caches: cache, fetch: async (...args) => network.fetch(...args),
  });
  function trigger(event, request) {
    let result;
    const capture = (promise) => { result = promise; };
    listeners[event]({ request, respondWith: capture, waitUntil: capture });
    return result;
  }
  return {
    stores, network, trigger,
    visit: (path, options) => trigger("fetch", {
      method: "GET", url: new URL(path, origin).href, mode: "navigate", ...options,
    }),
  };
}

test("only the public guides and their assets are saved, with a distinct offline route per portal", async () => {
  const { stores, network, trigger, visit } = worker();
  await trigger("install");
  await trigger("activate");
  assert.ok(stores.has("other-app"));
  assert.ok(!stores.has("rescue-offline-help-old"));
  const stored = Array.from(stores.values()).flatMap((store) => [...store.keys()]);
  assert.deepEqual(stored.sort(), Object.keys(files).sort());
  network.fetch = () => { throw new TypeError("offline"); };
  for (const path of Object.keys(files)) {
    assert.equal(await (await visit(path, { mode: "no-cors" })).text(), asset(path));
  }
  for (const path of ["/", "/index.html", "/?from=bookmark"]) {
    const page = await (await visit(path)).text();
    assert.match(page, /href="tel:112"/);
    assert.match(page, /href="tel:181"/);
    assert.match(page, /href="\/operator-guide.html"/);
  }
  for (const path of ["/control-room", "/control-room/", "/control-room?source=test"]) {
    const guide = await (await visit(path)).text();
    assert.match(guide, /Acknowledge and assign/);
    assert.match(guide, /href="\/offline.html"/);
    assert.doesNotMatch(guide, /<form|<input|\/api\//);
  }
});

test("live portal responses pass through, and private requests are never intercepted", async () => {
  const { network, trigger, visit } = worker();
  await trigger("install");
  for (const status of [200, 401, 403, 404]) {
    network.fetch = () => new Response("online", { status });
    assert.equal((await visit("/control-room")).status, status);
  }
  network.fetch = () => new Response("", { status: 503 });
  assert.equal(await (await visit("/control-room")).text(), asset("/operator-guide.html"));
  for (const path of ["/api", "/api/auth/session?portal=operator", "/api/cases", "/api/events", "/api/auth/google/callback", "https://example.org/offline.html", "/anything-else"]) {
    assert.equal(visit(path), undefined);
  }
  assert.equal(visit("/offline.html", { method: "POST" }), undefined);
  assert.equal(visit("/control-room", { mode: "cors" }), undefined);
});

test("an SPA fallback or wrong asset type aborts installation and leaves previous guides intact", async () => {
  for (const invalid of ["/operator-guide.html", "/offline.css", "/offline.js"]) {
    const { network, stores, trigger } = worker();
    const serve = network.fetch;
    network.fetch = (path, options) => path === invalid
      ? new Response("<div id='root'></div>", { headers: { "Content-Type": "text/html" } })
      : serve(path, options);
    await assert.rejects(trigger("install"), /guide page|Guide file/);
    assert.deepEqual([...stores.keys()], ["rescue-offline-help-old", "other-app"]);
  }
});
