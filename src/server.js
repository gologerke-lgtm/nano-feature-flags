const http = require("node:http");
const { URL } = require("node:url");

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c.toString();
      if (raw.length > 512 * 1024) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function createFlagServer(store) {
  const sseCleanups = new Set();

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    const send = (code, body) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };

    try {
      if (req.method === "GET" && pathname === "/health") {
        return send(200, { ok: true, flagCount: store.flags.size });
      }

      if (req.method === "GET" && pathname === "/stats") {
        return send(200, store.snapshot());
      }

      if (req.method === "GET" && pathname === "/flags") {
        return send(200, { flags: store.listFlags() });
      }

      if (req.method === "GET" && pathname === "/stream") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive"
        });
        res.write(`event: snapshot\ndata: ${JSON.stringify({ flags: store.listFlags() })}\n\n`);

        const onChange = (ev) => {
          if (!res.writableEnded) {
            res.write(`event: change\ndata: ${JSON.stringify(ev)}\n\n`);
          }
        };
        store.on("change", onChange);

        const cleanup = () => {
          store.off("change", onChange);
          sseCleanups.delete(cleanup);
          if (!res.writableEnded) res.end();
        };
        sseCleanups.add(cleanup);
        req.on("close", cleanup);
        return;
      }

      if (req.method === "POST" && pathname === "/evaluate") {
        const body = await readJson(req);
        const context = body.context || {};
        if (body.key) {
          return send(200, store.evaluate(body.key, context));
        }
        return send(200, { results: store.evaluateAll(context) });
      }

      const flagMatch = /^\/flags\/([^/]+)$/.exec(pathname);
      if (flagMatch) {
        const key = decodeURIComponent(flagMatch[1]);

        if (req.method === "GET") {
          const flag = store.getFlag(key);
          if (!flag) return send(404, { error: `Flag "${key}" not found` });
          return send(200, flag);
        }

        if (req.method === "PUT" || req.method === "POST") {
          const body = await readJson(req);
          const updated = store.setFlag(key, body);
          return send(200, updated);
        }

        if (req.method === "DELETE") {
          const deleted = store.deleteFlag(key);
          return send(deleted ? 200 : 404, { key, deleted });
        }
      }

      return send(404, { error: "Not Found" });
    } catch (err) {
      return send(400, { error: err.message });
    }
  });

  return {
    server,
    listen(port = 8150, host = "127.0.0.1") {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      for (const cleanup of sseCleanups) cleanup();
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    }
  };
}

module.exports = { createFlagServer };
