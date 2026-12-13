// mobile/d1-capacitor.js
// Wraps @capacitor-community/sqlite in the exact Cloudflare D1 interface expected by src/db.js.

import { CapacitorSQLite, SQLiteConnection } from "@capacitor-community/sqlite";

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.args = [];
  }
  bind(...args) {
    this.args = args;
    return this;
  }
  async _exec(inTransaction = false) {
    const returnsRows = /^\s*(SELECT|WITH)/i.test(this.sql);
    if (returnsRows) {
      const res = await this.db.query(this.sql, this.args);
      return { results: res.values || [], meta: { changes: 0, last_row_id: 0 } };
    }
    const res = await this.db.run(this.sql, this.args, !inTransaction);
    return {
      results: [],
      meta: {
        changes: Number(res.changes?.changes || 0),
        last_row_id: Number(res.changes?.lastId || 0),
      },
    };
  }
  async run() {
    return this._exec(false);
  }
  async all() {
    return this._exec(false);
  }
  async first() {
    const r = (await this._exec(false)).results;
    return r.length ? r[0] : null;
  }
}

class CapacitorD1 {
  constructor(db) {
    this.db = db;
  }
  prepare(sql) {
    return new Statement(this.db, sql);
  }
  async batch(statements) {
    if (statements.length > 50) {
      throw new Error("too many queries (D1 limit is 50 per batch)");
    }
    if (!statements.length) return [];

    const hasSelect = statements.some((s) => /^\s*(SELECT|WITH)/i.test(s.sql));
    if (!hasSelect) {
      const set = statements.map((s) => ({ statement: s.sql, values: s.args }));
      await this.db.executeSet(set, true);
      return statements.map(() => ({ results: [], meta: { changes: 1, last_row_id: 0 } }));
    }

    const out = [];
    for (const s of statements) {
      out.push(await s._exec(false));
    }
    return out;
  }
}

function splitSqlStatements(sql) {
  const cleaned = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  return cleaned
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function openAndroidDatabase(migrationFiles) {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const isConn = (await sqlite.isConnection("daftar", false)).result;
  const db = isConn
    ? await sqlite.retrieveConnection("daftar", false)
    : await sqlite.createConnection("daftar", false, "no-encryption", 1, false);

  const isOpen = (await db.isDBOpen()).result;
  if (!isOpen) await db.open();

  try {
    await db.execute("PRAGMA foreign_keys = ON;", false);
  } catch {}

  await db.execute(
    `CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`,
    false
  );

  const appliedRes = await db.query("SELECT name FROM d1_migrations", []);
  const applied = new Set((appliedRes.values || []).map((r) => r.name));

  for (const name of migrationFiles) {
    if (applied.has(name)) continue;
    const res = await fetch(`/migrations/${name}`);
    const sql = await res.text();
    const stmts = splitSqlStatements(sql);
    for (const stmt of stmts) {
      try {
        await db.execute(stmt + ";", false);
      } catch (err) {
        const msg = String(err && err.message ? err.message : err).toLowerCase();
        if (/^alter\s+table/i.test(stmt) && msg.includes("duplicate column name")) continue;
        throw err;
      }
    }
    await db.run("INSERT INTO d1_migrations (name) VALUES (?)", [name], false);
  }

  return new CapacitorD1(db);
}
