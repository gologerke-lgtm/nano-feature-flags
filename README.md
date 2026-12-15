# nano-feature-flags

Zero-dependency dynamic feature flag engine and server with deterministic SHA-256 percentage rollouts, allow/deny lists, attribute rules, atomic JSON disk persistence, and live SSE change streaming.

## Features

- **Zero external dependencies**: Built strictly on `node:crypto`, `node:http`, `node:fs`, `node:events`, and `node:url`.
- **Deterministic Percentage Rollouts**: Uses SHA-256 hashing (`flagKey:userId`) so rollout buckets (`0–100%`) remain sticky per user across restarts and instances.
- **Targeting & Attribute Rules**: Supports `allowList`, `denyList`, and attribute matchers (`eq`, `in`).
- **HTTP + Real-Time SSE Streaming (`--port 8150`)**: Toggle flags (`PUT /flags/:key`), evaluate single or all flags (`POST /evaluate`), and subscribe to live updates (`GET /stream`).

## Quick Start

```bash
# Start feature flag server on :8150 with disk persistence and a seeded flag
node bin/cli.js --port 8150 --flags-file ./flags.json --flag beta-ui=true:25

# Evaluate all flags for a user
curl -X POST http://127.0.0 \
  -H "Content-Type: application/json" \
  -d '{"context":{"userId":"user-42","plan":"pro"}}'

# Run unit and integration tests
npm test
