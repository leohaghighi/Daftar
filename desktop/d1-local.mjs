// desktop/d1-local.mjs
// Persistent local SQLite database wrapped in the exact Cloudflare D1 interface
// expected by src/db.js. Applies numbered migrations/*.sql automatically on startup.

import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

class Statement {
  constructor(sqlite, sql) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.args = [];
  }
  bind(...args) {
    this.args = args;
    return this;
  }
  _run() {
    const st = this.sqlite.prepare(this.sql);
    const returnsRows = /^\s*(SELECT|WITH)/i.test(this.sql);
    if (returnsRows) {
      return { results: st.all(...this.args), meta: { changes: 0, last_row_id: 0 } };
    }
    const r = st.run(...this.args);
    return {
      results: [],
      meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) },
    };
  }
  async run() {
    return this._run();
  }
  async all() {
    return this._run();
  }
  async first() {
    const r = this._run().results;
    return r.length ? r[0] : null;
  }
}

class LocalD1 {
  constructor(sqlite) {
    this.sqlite = sqlite;
  }
  prepare(sql) {
    return new Statement(this.sqlite, sql);
  }
  async batch(statements) {
    if (statements.length > 50) {
      throw new Error("too many queries (D1 limit is 50 per batch)");
    }
    const tx = this.sqlite.transaction((stmts) => stmts.map((s) => s._run()));
    return tx(statements);
  }
}

function applyMigrations(sqlite, migrationsDir) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set(
    sqlite.prepare("SELECT name FROM d1_migrations").all().map((r) => r.name)
  );

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    const stmts = sql
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const runMigration = sqlite.transaction(() => {
      for (const stmt of stmts) {
        try {
          sqlite.exec(stmt + ";");
        } catch (err) {
          const msg = String(err && err.message ? err.message : err).toLowerCase();
          if (/^alter\s+table/i.test(stmt) && msg.includes("duplicate column name")) continue;
          throw err;
        }
      }
      sqlite.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(file);
    });
    runMigration();
  }
}

export function openLocalDatabase(dbFilePath, migrationsDir) {
  fs.mkdirSync(path.dirname(dbFilePath), { recursive: true });
  const sqlite = new Database(dbFilePath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  applyMigrations(sqlite, migrationsDir);

  return {
    DB: new LocalD1(sqlite),
    close: () => sqlite.close(),
  };
}
