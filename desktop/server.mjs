// desktop/server.mjs
// Runs the exact same src/index.js Worker code and public/ static files on 127.0.0.1
// so the Windows app works 100% offline with zero duplicate business logic.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const LOCAL_COOKIE = "daftar_local_session";

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function serveStatic(publicDir, reqPath, res) {
  const cleanPath = reqPath === "/" ? "/index.html" : reqPath.split("?")[0];
  const resolved = path.resolve(publicDir, "." + cleanPath);
  if (!resolved.startsWith(path.resolve(publicDir))) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(resolved).pipe(res);
}

export async function startLocalServer({ rootDir, DB }) {
  const workerModule = await import(pathToFileURL(path.join(rootDir, "src", "index.js")).href);
  const worker = workerModule.default;
  const publicDir = path.join(rootDir, "public");

  const env = {
    DB,
    LOCAL_MODE: "1",
  };

  // Enforce offline kill switch on Node's global fetch as well.
  const origFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const row = await DB.prepare("SELECT value FROM settings WHERE key = 'offline_kill_switch'").first();
    if (row && row.value === "1") {
      throw new Error("offline_mode_blocked");
    }
    return origFetch(input, init);
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);

      if (!url.pathname.startsWith("/api/")) {
        serveStatic(publicDir, url.pathname, res);
        return;
      }

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue;
        let val = Array.isArray(v) ? v.join(", ") : v;
        if (k.toLowerCase() === "cookie") {
          val = val.replaceAll(`${LOCAL_COOKIE}=`, "__Host-session=");
        }
        headers.set(k, val);
      }

      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const body = hasBody ? await readRequestBody(req) : undefined;
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers,
        body,
      });

      const webRes = await worker.fetch(webReq, env);

      const outHeaders = {};
      webRes.headers.forEach((v, k) => {
        if (k.toLowerCase() === "set-cookie") {
          outHeaders[k] = v
            .replace(/^__Host-session=/, `${LOCAL_COOKIE}=`)
            .replace(/;\s*Secure/gi, "");
        } else {
          outHeaders[k] = v;
        }
      });

      const buf = Buffer.from(await webRes.arrayBuffer());
      res.writeHead(webRes.status, outHeaders);
      res.end(buf);
    } catch (err) {
      console.error("Local server error:", err);
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "server_error" }));
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
