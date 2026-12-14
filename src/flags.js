const crypto = require("node:crypto");
const http = require("node:http");

class FeatureFlags {
  constructor(initial = {}) {
    this.flags = new Map();
    for (const [key, cfg] of Object.entries(initial)) {
      this.define(key, cfg);
    }
  }

  define(key, config = {}) {
    const rule = {
      key: String(key),
      enabled: config.enabled !== false,
      rollout: typeof config.rollout === "number" ? Math.max(0, Math.min(100, config.rollout)) : 100,
      allowList: Array.isArray(config.allowList) ? [...config.allowList] : [],
      denyList: Array.isArray(config.denyList) ? [...config.denyList] : [],
      variants: Array.isArray(config.variants) ? [...config.variants] : null
    };
    this.flags.set(rule.key, rule);
    return rule;
  }

  _bucket(flagKey, subjectId) {
    const digest = crypto.createHash("sha256").update(`${flagKey}:${subjectId}`).digest();
    return (digest.readUInt32BE(0) % 10000) / 100;
  }

  evaluate(key, context = {}) {
    const rule = this.flags.get(String(key));
    if (!rule) return { key, enabled: false, reason: "MISSING_FLAG", variant: null };
    if (!rule.enabled) return { key, enabled: false, reason: "DISABLED", variant: null };

    const subject = context.userId ?? context.id ?? null;
    if (subject !== null && rule.denyList.includes(subject)) {
      return { key, enabled: false, reason: "DENY_LIST", variant: null };
    }
    if (subject !== null && rule.allowList.includes(subject)) {
      const variant = rule.variants ? rule.variants[0] : null;
      return { key, enabled: true, reason: "ALLOW_LIST", variant };
    }
    if (rule.rollout >= 100) {
      const variant = rule.variants && subject !== null
        ? rule.variants[Math.floor(this._bucket(key, subject)) % rule.variants.length]
        : (rule.variants ? rule.variants[0] : null);
      return { key, enabled: true, reason: "FULL_ROLLOUT", variant };
    }
    if (rule.rollout <= 0 || subject === null) {
      return { key, enabled: false, reason: "ROLLOUT_EXCLUDED", variant: null };
    }

    const bucket = this._bucket(key, subject);
    const active = bucket < rule.rollout;
    const variant = active && rule.variants
      ? rule.variants[Math.floor(bucket) % rule.variants.length]
      : null;
    return { key, enabled: active, reason: active ? "ROLLOUT_MATCH" : "ROLLOUT_EXCLUDED", bucket, variant };
  }

  isEnabled(key, context = {}) {
    return this.evaluate(key, context).enabled;
  }

  list() {
    return Array.from(this.flags.values());
  }
}

function createFlagsServer(options = {}) {
  const flags = options.flags || new FeatureFlags(options.initial || {});
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (code, data) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    if (req.method === "GET" && url.pathname === "/health") {
      return send(200, { ok: true, service: "nano-feature-flags", count: flags.flags.size });
    }
    if (req.method === "GET" && url.pathname === "/flags") {
      return send(200, flags.list());
    }
    if (req.method === "GET" && url.pathname === "/evaluate") {
      const key = url.searchParams.get("key");
      const userId = url.searchParams.get("userId");
      if (!key) return send(400, { error: "Missing key query parameter" });
      return send(200, flags.evaluate(key, userId ? { userId } : {}));
    }
    if (req.method === "POST" && url.pathname === "/flags") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let parsed;
        try { parsed = JSON.parse(body || "{}"); } catch { return send(400, { error: "Invalid JSON" }); }
        if (!parsed.key) return send(400, { error: "Missing flag key" });
        return send(201, flags.define(parsed.key, parsed));
      });
      return;
    }
    return send(404, { error: "Not Found" });
  });
  return { server, flags };
}

module.exports = { FeatureFlags, createFlagsServer };
