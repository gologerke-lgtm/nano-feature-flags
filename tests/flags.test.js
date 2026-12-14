const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { FeatureFlags, createFlagsServer } = require("../src/flags");

test("FeatureFlags evaluates deterministic rollouts, allow/deny lists, and variants", () => {
  const ff = new FeatureFlags({
    "new-checkout": { enabled: true, rollout: 50, allowList: ["vip_1"], denyList: ["blocked_1"], variants: ["v1", "v2"] },
    "maintenance-mode": { enabled: false }
  });

  assert.equal(ff.isEnabled("maintenance-mode", { userId: "vip_1" }), false);
  assert.equal(ff.evaluate("new-checkout", { userId: "vip_1" }).reason, "ALLOW_LIST");
  assert.equal(ff.evaluate("new-checkout", { userId: "blocked_1" }).reason, "DENY_LIST");

  const first = ff.evaluate("new-checkout", { userId: "user_42" });
  const second = ff.evaluate("new-checkout", { userId: "user_42" });
  assert.deepEqual(first, second);
});

test("HTTP server defines and evaluates flags", async () => {
  const { server } = createFlagsServer();
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const def = await fetch(`${base}/flags`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "dark-ui", enabled: true, allowList: ["alice"] })
    });
    assert.equal(def.status, 201);
    const evalRes = await (await fetch(`${base}/evaluate?key=dark-ui&userId=alice`)).json();
    assert.equal(evalRes.enabled, true);
    assert.equal(evalRes.reason, "ALLOW_LIST");
  } finally { server.close(); }
});

test("CLI --help exits 0", () => {
  assert.match(execFileSync(process.execPath, ["bin/cli.js", "--help"], { encoding: "utf8" }), /nano-feature-flags v1\.0\.0/);
});
