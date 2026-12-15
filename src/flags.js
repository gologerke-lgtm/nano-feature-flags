const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");

function computeBucket(flagKey, subjectId) {
  const hash = crypto
    .createHash("sha256")
    .update(`${flagKey}:${subjectId}`)
    .digest();
  const num = hash.readUInt32BE(0);
  return (num / 0x100000000) * 100;
}

class FeatureFlagStore extends EventEmitter {
  constructor(options = {}) {
    super();
    this.flagsFile = options.flagsFile || null;
    this.flags = new Map();
    this.stats = {
      evaluations: 0,
      enabledHits: 0,
      disabledHits: 0,
      updates: 0
    };

    if (this.flagsFile && fs.existsSync(this.flagsFile)) {
      this._load();
    }
  }

  _save() {
    if (!this.flagsFile) return;
    fs.mkdirSync(path.dirname(this.flagsFile), { recursive: true });
    const payload = {
      updatedAt: new Date().toISOString(),
      flags: Object.fromEntries(this.flags.entries())
    };
    const tmp = `${this.flagsFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, this.flagsFile);
  }

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.flagsFile, "utf8"));
      if (raw && raw.flags && typeof raw.flags === "object") {
        for (const [key, val] of Object.entries(raw.flags)) {
          this.flags.set(key, val);
        }
      }
    } catch {
      // Ignore corrupt initial file
    }
  }

  setFlag(key, config = {}) {
    const cleanKey = String(key || "").trim();
    if (!cleanKey) throw new Error("Flag key is required");

    const existing = this.flags.get(cleanKey);
    const rollout =
      config.rollout !== undefined
        ? Math.max(0, Math.min(100, Number(config.rollout)))
        : existing?.rollout ?? 100;

    const allowList = Array.isArray(config.allowList)
      ? config.allowList.map(String)
      : existing?.allowList || [];

    const denyList = Array.isArray(config.denyList)
      ? config.denyList.map(String)
      : existing?.denyList || [];

    const rules = Array.isArray(config.rules) ? config.rules : existing?.rules || [];

    const record = {
      key: cleanKey,
      enabled: config.enabled !== undefined ? Boolean(config.enabled) : existing?.enabled ?? false,
      rollout,
      allowList,
      denyList,
      rules,
      description: config.description !== undefined ? String(config.description) : existing?.description || "",
      version: (existing?.version || 0) + 1,
      updatedAt: new Date().toISOString()
    };

    this.flags.set(cleanKey, record);
    this.stats.updates += 1;
    this._save();
    this.emit("change", { action: "upsert", flag: record });
    return record;
  }

  deleteFlag(key) {
    const cleanKey = String(key || "").trim();
    const existing = this.flags.get(cleanKey);
    if (!existing) return false;
    this.flags.delete(cleanKey);
    this.stats.updates += 1;
    this._save();
    this.emit("change", { action: "delete", key: cleanKey });
    return true;
  }

  getFlag(key) {
    return this.flags.get(String(key)) || null;
  }

  listFlags() {
    return Array.from(this.flags.values());
  }

  evaluate(key, context = {}) {
    this.stats.evaluations += 1;
    const flag = this.flags.get(String(key));
    if (!flag) {
      this.stats.disabledHits += 1;
      return { key: String(key), enabled: false, reason: "FLAG_NOT_FOUND" };
    }

    if (!flag.enabled) {
      this.stats.disabledHits += 1;
      return { key: flag.key, enabled: false, reason: "FLAG_DISABLED", version: flag.version };
    }

    const subjectId = context.userId ?? context.id ?? context.tenantId ?? null;
    const subjectStr = subjectId !== null && subjectId !== undefined ? String(subjectId) : null;

    if (subjectStr && flag.denyList.includes(subjectStr)) {
      this.stats.disabledHits += 1;
      return { key: flag.key, enabled: false, reason: "DENY_LIST", version: flag.version };
    }

    if (subjectStr && flag.allowList.includes(subjectStr)) {
      this.stats.enabledHits += 1;
      return { key: flag.key, enabled: true, reason: "ALLOW_LIST", version: flag.version };
    }

    for (const rule of flag.rules) {
      const actual = context[rule.attr];
      let matched = false;
      if (rule.op === "eq") matched = actual === rule.value;
      else if (rule.op === "in" && Array.isArray(rule.value)) matched = rule.value.includes(actual);
      if (matched) {
        this.stats.enabledHits += 1;
        return { key: flag.key, enabled: true, reason: `RULE:${rule.attr}`, version: flag.version };
      }
    }

    if (flag.rollout >= 100) {
      this.stats.enabledHits += 1;
      return { key: flag.key, enabled: true, reason: "ROLLOUT_100", version: flag.version };
    }

    if (flag.rollout <= 0 || !subjectStr) {
      this.stats.disabledHits += 1;
      return {
        key: flag.key,
        enabled: false,
        reason: flag.rollout <= 0 ? "ROLLOUT_0" : "NO_SUBJECT_FOR_ROLLOUT",
        version: flag.version
      };
    }

    const bucket = computeBucket(flag.key, subjectStr);
    const inRollout = bucket < flag.rollout;
    if (inRollout) this.stats.enabledHits += 1;
    else this.stats.disabledHits += 1;

    return {
      key: flag.key,
      enabled: inRollout,
      reason: inRollout ? "ROLLOUT_INCLUDED" : "ROLLOUT_EXCLUDED",
      bucket: Number(bucket.toFixed(2)),
      rollout: flag.rollout,
      version: flag.version
    };
  }

  evaluateAll(context = {}) {
    const out = {};
    for (const key of this.flags.keys()) {
      out[key] = this.evaluate(key, context);
    }
    return out;
  }

  snapshot() {
    return {
      stats: { ...this.stats },
      flagCount: this.flags.size,
      flags: this.listFlags()
    };
  }
}

module.exports = { FeatureFlagStore, computeBucket };
