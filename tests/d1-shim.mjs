// tests/d1-shim.js
// A tiny in-memory stand-in for Cloudflare D1, built on Node's built-in SQLite (node:sqlite).
// It lets us run the real Worker code (src/*.js) in tests without Cloudflare.
// Usage: const env = makeEnv();  then call worker.fetch(request, env).

import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

class Statement {
  constructor(sqlite, sql) { this.sqlite = sqlite; this.sql = sql; this.args = []; }
  bind(...args) { this.args = args; return this; }
  _run() {
    const st = this.sqlite.prepare(this.sql);
    const returnsRows = /^\s*(SELECT|WITH)/i.test(this.sql);
    if (returnsRows) return { results: st.all(...this.args), meta: { changes: 0, last_row_id: 0 } };
    const r = st.run(...this.args);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async run() { return this._run(); }
  async all() { return this._run(); }
  async first() { const r = this._run().results; return r.length ? r[0] : null; }
}

class FakeD1 {
  constructor(sqlite) { this.sqlite = sqlite; }
  prepare(sql) { return new Statement(this.sqlite, sql); }
  // Like D1: all statements in one transaction; any error rolls everything back.
  async batch(statements) {
    if (statements.length > 50) throw new Error("too many queries (D1 free plan allows 50 per request)");
    this.sqlite.exec("BEGIN");
    try {
      const out = statements.map((s) => s._run());
      this.sqlite.exec("COMMIT");
      return out;
    } catch (e) {
      this.sqlite.exec("ROLLBACK");
      throw e;
    }
  }
}

export function makeEnv(extra = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const dir = path.join(here, "..", "migrations");
  // 0001_schema.sql holds the consolidated schema; 0002+ are incremental ALTERs for live DBs.
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    sqlite.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  }
  return { DB: new FakeD1(sqlite), _sqlite: sqlite, ...extra };
}
