const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { FeatureFlagStore, createFlagServer } = require("../src");

test("evaluates allowLists, denyLists, attribute rules, and deterministic percentage rollouts", () => {
  const store = new FeatureFlagStore();

  store.setFlag("new-checkout", {
    enabled: true,
    rollout: 50,
    allowList: ["vip-user"],
    denyList: ["blocked-user"],
    rules: [{ attr: "plan", op: "eq", value: "enterprise" }]
  });

  assert.equal(store.evaluate("new-checkout", { userId: "vip-user" }).reason, "ALLOW_LIST");
  assert.equal(store.evaluate("new-checkout", { userId: "blocked-user" }).enabled, false);
  assert.equal(store.evaluate("new-checkout", { userId: "corp-1", plan: "enterprise" }).reason, "RULE:plan");

  const first = store.evaluate("new-checkout", { userId: "user-42" });
  const second = store.evaluate("new-checkout", { userId: "user-42" });
  assert.equal(first.enabled, second.enabled);
  assert.equal(first.bucket, second.bucket);

  let enabledCount = 0;
  for (let i = 0; i < 500; i++) {
    if (store.evaluate("new-checkout", { userId: `sample-${i}` }).enabled) {
      enabledCount += 1;
    }
  }
  assert.ok(enabledCount >= 200 && enabledCount <= 300, `Expected ~250 enabled, got ${enabledCount}`);
});

test("persists flags atomically to disk, serves evaluation API, and broadcasts live SSE changes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nano-flags-"));
  const flagsFile = path.join(tmpDir, "flags.json");

  const store = new FeatureFlagStore({ flagsFile });
  const srv = createFlagServer(store);
  const addr = await srv.listen(0);
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/stream`, { signal: sseController.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    await reader.read();

    const putRes = await fetch(`${baseUrl}/flags/dark-mode`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, rollout: 100, description: "Dark UI theme" })
    });
    assert.equal(putRes.status, 200);

    const chunk = await reader.read();
    const text = decoder.decode(chunk.value);
    assert.ok(text.includes("event: change"));
    assert.ok(text.includes("dark-mode"));
    sseController.abort();

    const evalRes = await (
      await fetch(`${baseUrl}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "dark-mode", context: { userId: "u1" } })
      })
    ).json();
    assert.equal(evalRes.enabled, true);

    const restored = new FeatureFlagStore({ flagsFile });
    assert.equal(restored.getFlag("dark-mode").enabled, true);
    assert.equal(restored.getFlag("dark-mode").description, "Dark UI theme");
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
