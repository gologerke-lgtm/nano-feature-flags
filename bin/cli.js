#!/usr/bin/env node
const { createFlagsServer } = require("../src/flags");
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("nano-feature-flags v1.0.0\nUsage: nano-feature-flags [--port 8270]");
  process.exit(0);
}
const idx = args.indexOf("--port");
const port = Number(idx !== -1 && args[idx + 1] ? args[idx + 1] : process.env.PORT || 8270);
createFlagsServer().server.listen(port, () => console.log(`nano-feature-flags listening on :${port}`));
