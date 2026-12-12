// tests/phase8.test.mjs
// Run:  node --test tests/phase8.test.mjs        (Node 22+, no packages needed)
// Tests Phase 8 (free-market USD rates: automatic archive fetch, manual entry, backup) against the
// real Worker code with in-memory SQLite. The GitHub archive is replaced by a fake fetch().

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { todayTehranIso } from "../src/util.js";
import { makeEnv } from "./d1-shim.mjs";

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

async function setup() {
  const env = makeEnv();
  const token = "f".repeat(64);
  env._sqlite.prepare("INSERT INTO users (username, password_hash, password_salt, password_iterations, created_at) VALUES ('t','h','s',1,1)").run();
  env._sqlite.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 1, 1, ?)")
    .run(await sha256Hex(token), Date.now() + 1e9);
  async function call(method, path, body) {
    const req = new Request("https://app.test" + path, {
      method,
      headers: { cookie: "__Host-session=" + token, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = await worker.fetch(req, env);
    return { status: res.status, ...(await res.json()) };
  }
  return { env, call };
}

const today = todayTehranIso();
const prev = new Date(today + "T00:00:00Z");
prev.setUTCDate(1);
prev.setUTCMonth(prev.getUTCMonth() - 1);
const prevMonthFirst = prev.toISOString().slice(0, 10);
const prevDay15 = prevMonthFirst.slice(0, 8) + "15";

// Fake archive: month file -> { "YYYY/MM/DD": { usd: { sell, buy }, ... } }. Unknown months give 404.
function stubArchive(rates) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const m = String(url).match(/gregorian\/(\d{4})\/(\d{2})\/full$/);
    const rows = Object.entries(rates).filter(([d]) => m && d.startsWith(m[1] + "-" + m[2]));
    if (rows.length === 0) return new Response("404: Not Found", { status: 404 });
    const body = {};
    for (const [d, sell] of rows) {
      body[d.replaceAll("-", "/")] = { usd: { name: "US Dollar", sell, buy: sell - 200 }, eur: { name: "Euro", sell: 1, buy: 1 } };
    }
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return calls;
}

test("GET /api/usd loads the archive once, then reuses it for 6 hours", async () => {
  const { call } = await setup();
  const calls = stubArchive({ [prevDay15]: 300000, [today]: 310000 });

  const a = await call("GET", "/api/usd");
  assert.equal(a.status, 200);
  assert.equal(a.latest.rate_date, today);
  assert.equal(a.latest.rate, 310000);
  assert.equal(a.latest.source, "archive");
  assert.equal(a.rates.length, 2);
  assert.ok(a.syncedAt > 0);

  const n = calls.length;
  const b = await call("GET", "/api/usd");
  assert.equal(calls.length, n); // no new fetch
  assert.equal(b.latest.rate, 310000);
});

test("archive sync never overwrites a manual rate, but updates archive rates", async () => {
  const { call } = await setup();
  stubArchive({ [prevDay15]: 300000, [today]: 310000 });
  await call("GET", "/api/usd");

  const m = await call("POST", "/api/usd/manual", { date: prevDay15, rate: "۲۹۹٬۰۰۰" });
  assert.equal(m.status, 200);
  assert.equal(m.rates.find((r) => r.rate_date === prevDay15).rate, 299000);

  stubArchive({ [prevDay15]: 300500, [today]: 311000 });
  const s = await call("POST", "/api/usd/sync", { from: prevMonthFirst });
  assert.equal(s.status, 200);
  const manual = s.rates.find((r) => r.rate_date === prevDay15);
  assert.equal(manual.rate, 299000);
  assert.equal(manual.source, "manual");
  assert.equal(s.latest.rate, 311000);
});

test("manual rate and sync input are validated", async () => {
  const { call } = await setup();
  assert.equal((await call("POST", "/api/usd/manual", { date: "2999-01-01", rate: 1000 })).error, "invalid_date");
  assert.equal((await call("POST", "/api/usd/manual", { date: "nope", rate: 1000 })).error, "invalid_date");
  assert.equal((await call("POST", "/api/usd/manual", { date: today, rate: "abc" })).error, "invalid_rate");
  assert.equal((await call("POST", "/api/usd/manual", { date: today, rate: 0 })).error, "invalid_rate");
  assert.equal((await call("POST", "/api/usd/sync", { from: "2999-01-01" })).error, "invalid_date");
});

test("when the archive is down: GET still works, sync reports archive_unreachable", async () => {
  const { call } = await setup();
  let n = 0;
  globalThis.fetch = async () => { n++; throw new Error("network down"); };

  const a = await call("GET", "/api/usd");
  assert.equal(a.status, 200);
  assert.equal(a.latest, null);
  const first = n;
  await call("GET", "/api/usd");
  assert.ok(n > first); // nothing stored yet, so it tries again

  const s = await call("POST", "/api/usd/sync", {});
  assert.equal(s.status, 502);
  assert.equal(s.error, "archive_unreachable");

  // With a stored rate, a failed refresh is not repeated on every request.
  await call("POST", "/api/usd/manual", { date: today, rate: 305000 });
  await call("POST", "/api/usd/sync", {}).catch(() => {});
  const before = n;
  const c = await call("GET", "/api/usd");
  assert.equal(c.latest.rate, 305000);
  assert.equal(n, before);
});

test("usd_rates is part of the backup; old backups without it still restore", async () => {
  const { call } = await setup();
  stubArchive({ [prevDay15]: 300000, [today]: 310000 });
  await call("GET", "/api/usd");

  const exported = await call("GET", "/api/backup");
  assert.equal(exported.tables.usd_rates.length, 2);

  const r1 = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(r1.status, 200);
  assert.equal(r1.counts.usd_rates, 2);

  const old = JSON.parse(JSON.stringify(exported));
  delete old.tables.usd_rates;
  const r2 = await call("POST", "/api/restore", { confirm: true, backup: old });
  assert.equal(r2.status, 200);
  assert.equal(r2.counts.usd_rates, 0);
});
