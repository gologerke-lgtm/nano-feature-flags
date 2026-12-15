#!/usr/bin/env node
const { FeatureFlagStore, createFlagServer } = require("../src");

const args = process.argv.slice(2);
const opts = {
  port: 8150,
  host: "127.0.0.1",
  flagsFile: null,
  seedFlags: []
};

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--port" || arg === "-p") opts.port = Number(args[++i]);
  else if (arg === "--host") opts.host = args[++i];
  else if (arg === "--flags-file" || arg === "-f") opts.flagsFile = args[++i];
  else if (arg === "--flag") {
    const spec = args[++i] || "";
    const eqIdx = spec.indexOf("=");
    if (eqIdx <= 0) {
      console.error(`Invalid --flag "${spec}". Expected key=true|false[:rollout]`);
      process.exit(1);
    }
    const key = spec.slice(0, eqIdx);
    const [boolStr, rolloutStr] = spec.slice(eqIdx + 1).split(":");
    opts.seedFlags.push({
      key,
      enabled: boolStr === "true" || boolStr === "1",
      ...(rolloutStr !== undefined ? { rollout: Number(rolloutStr) } : {})
    });
  } else if (arg === "--help" || arg === "-h") {
    console.log(`Usage: nano-feature-flags [options]

Options:
  -p, --port <num>          HTTP + SSE server port (default: 8150)
      --host <addr>         Bind address (default: 127.0.0.1)
  -f, --flags-file <path>   Persist flags atomically to JSON on disk
      --flag <spec>         Seed a flag on startup: key=true|false[:rollout] (repeatable)`);
    process.exit(0);
  }
}

const store = new FeatureFlagStore({ flagsFile: opts.flagsFile });
for (const seed of opts.seedFlags) {
  if (!store.getFlag(seed.key)) {
    store.setFlag(seed.key, seed);
  }
}

const srv = createFlagServer(store);
srv.listen(opts.port, opts.host).then((addr) => {
  console.error(`nano-feature-flags listening on http://${addr.address}:${addr.port} (${store.flags.size} flags)`);
});

const shutdown = async () => {
  await srv.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
