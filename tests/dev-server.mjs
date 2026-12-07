// tests/dev-server.mjs
// Local test server: serves public/ and runs the REAL Worker code (src/) on an in-memory SQLite.
// Every request is auto-logged-in. NEVER touches the real database.
//   node tests/dev-server.mjs [port]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(here, "..", "public");
const env = makeEnv();
const token = "b".repeat(64);
env._sqlite.prepare("INSERT INTO users (username, password_hash, password_salt, password_iterations, created_at) VALUES ('t','h','s',1,1)").run();
env._sqlite.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 1, 1, ?)")
  .run(await sha256Hex(token), Date.now() + 1e11);

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2",
  ".png": "image/png", ".webmanifest": "application/manifest+json" };
const port = Number(process.argv[2]) || 8799;

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost:" + port);
  if (url.pathname.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = await worker.fetch(new Request(url, {
      method: req.method, body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
      headers: { cookie: "__Host-session=" + token, "content-type": "application/json" },
    }), env);
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") });
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  let file = path.join(pub, url.pathname === "/" ? "index.html" : url.pathname);
  if (!file.startsWith(pub) || !fs.existsSync(file)) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log("dev server on " + port));
