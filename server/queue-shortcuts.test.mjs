import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("Control Room shortcuts preserve queue order, skip duplicates and label resolved cases", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { QueueShortcuts } = await vite.ssrLoadModule("/src/components/QueueShortcuts.tsx");
  const expected = [
    [0, []], [1, [1]], [2, [1, 2]], [3, [1, 2, 3]], [4, [1, 2, 3, 4]],
    [5, [1, 2, 4, 5]], [6, [1, 2, 5, 6]], [10, [1, 2, 9, 10]], [100, [1, 2, 99, 100]],
  ];
  for (const [size, positions] of expected) {
    const queue = Array.from({ length: size }, (_, index) => ({
      id: `TEST-${index + 1}`, profileName: "Example", danger: "High", isUnread: true,
      status: index === size - 1 ? "resolved" : "received",
    }));
    const html = renderToStaticMarkup(createElement(QueueShortcuts, {
      queue, selectedId: "TEST-1", onOpen: () => assert.fail("Rendering must never open a case"),
    }));
    assert.deepEqual([...html.matchAll(/TEST-(\d+)/g)].map((match) => Number(match[1])), positions);
    assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, size ? 1 : 0);
    assert.equal((html.match(/View only/g) ?? []).length, size ? 1 : 0);
    assert.equal((html.match(/Open case\b/g) ?? []).length, Math.max(0, positions.length - 1));
  }
});
