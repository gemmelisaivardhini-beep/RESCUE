import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import stations from "../src/asr-stations.json" with { type: "json" };

test("Control Room offers the same ASR stations at login and in the shared console", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
  });
  t.after(() => vite.close());
  globalThis.window = { location: { pathname: "/control-room" } };
  t.after(() => { delete globalThis.window; });
  const { ControlRoomLogin } = await vite.ssrLoadModule("/src/pages/ControlRoomLogin.tsx");
  const { ControlRoomPage } = await vite.ssrLoadModule("/src/pages/ControlRoomPage.tsx");
  const { CaseProgress } = await vite.ssrLoadModule("/src/components/CaseProgress.tsx");
  const render = (component, props) => renderToStaticMarkup(createElement(component, props));
  const login = render(ControlRoomLogin, { initialNotice: "" });
  const consolePage = render(ControlRoomPage, {
    user: { id: "operator", role: "operator", station: "Mampa" },
    cases: [], checkIns: [], responders: [], casesSyncState: "current",
  });
  assert.equal(Object.keys(stations).length, 14);
  for (const name of Object.keys(stations)) {
    assert.ok(login.includes(`value="${name}"`));
    assert.ok(consolePage.includes(`value="${name}"`));
  }
  assert.match(login, /value="Paderu" selected/);
  assert.match(login, /id="control-email"/);
  assert.match(login, /id="control-password"/);
  assert.match(consolePage, /value="Mampa" selected/);
  assert.doesNotMatch(consolePage, /No operator login|contact only/i);

  for (const onAcknowledge of [undefined, () => {}]) {
    const progress = render(CaseProgress, { item: { status: "received", actions: [] }, onAcknowledge });
    assert.equal((progress.match(/class="case-stage/g) ?? []).length, 5);
    assert.doesNotMatch(progress, /Police\/Emergency Service Contacted|Official integration unavailable/);
    assert.equal(progress.includes(">Acknowledge</button>"), Boolean(onAcknowledge));
  }
});
