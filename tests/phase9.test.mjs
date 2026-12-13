// tests/phase9.test.mjs
// Run:  node --test tests/phase9.test.mjs        (Node 22+, no packages needed)
// Tests Phase 9 (USD price of a finished product: own value, and the automatic estimate)
// against the real Worker code with in-memory SQLite. Rates are inserted by hand.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { todayTehranIso } from "../src/util.js";
import { seasonStartTwoMonthsAgo, jalaliMonthsBack } from "../src/usd.js";
import { makeEnv } from "./d1-shim.mjs";

const realFetch = globalThis.fetch;
test.beforeEach(() => { globalThis.fetch = async () => { throw new Error("no network in this test"); }; });
test.afterEach(() => { globalThis.fetch = realFetch; });

async function setup() {
  const env = makeEnv();
  const token = "9".repeat(64);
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
const shift = (days) => new Date(Date.parse(today + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);

async function rates(call, list) {
  for (const [date, rate] of list) await call("POST", "/api/usd/manual", { date, rate });
}

test("own USD price: saved, kept when omitted, cleared with null, validated", async () => {
  const { call } = await setup();
  const created = (await call("POST", "/api/products", {
    name: "Vase", kind: "finished", unit: "pcs", defaultSalePrice: 100000, usdPriceCents: 1250, variants: [],
  })).product;
  assert.equal(created.usd_price_cents, 1250);
  assert.equal(created.usd.estimated, false);
  assert.equal(created.usd.cents, 1250);

  const base = { name: "Vase", kind: "finished", unit: "pcs", defaultSalePrice: 100000, variants: [] };
  const kept = (await call("PUT", "/api/products/" + created.id, base)).product; // field omitted
  assert.equal(kept.usd_price_cents, 1250);

  for (const bad of [0, -5, 1.5, "12", 2e9]) {
    const r = await call("PUT", "/api/products/" + created.id, { ...base, usdPriceCents: bad });
    assert.equal(r.error, "invalid_usd_price", String(bad));
  }

  const cleared = (await call("PUT", "/api/products/" + created.id, { ...base, usdPriceCents: null })).product;
  assert.equal(cleared.usd_price_cents, null);

  const raw = (await call("POST", "/api/products", {
    name: "Clay", kind: "raw", unit: "kg", defaultPurchasePrice: 1000, usdPriceCents: 500, variants: [],
  })).product;
  assert.equal(raw.usd_price_cents, null); // raw materials never get one
  assert.equal(raw.usd, undefined);
});

test("estimate: last price increase date, else 2 months ago or creation date", async () => {
  const { env, call } = await setup();
  await rates(call, [[shift(-70), 100000], [shift(-30), 200000], [today, 300000]]);

  // Created today, no price history: basis = creation date (today) -> today's rate.
  const fresh = (await call("POST", "/api/products", {
    name: "Fresh", kind: "finished", unit: "pcs", defaultSalePrice: 600000, variants: [],
  })).product;
  assert.equal(fresh.usd.estimated, true);
  assert.equal(fresh.usd.basis_date, today);
  assert.equal(fresh.usd.rate, 300000);
  assert.equal(fresh.usd.cents, 200); // 600000 / 300000 = 2.00 USD

  // Old product without price history: basis = season start of 2 months ago; no earlier rate
  // exists, so the oldest stored one (-70 days) is used.
  const old = (await call("POST", "/api/products", {
    name: "Old", kind: "finished", unit: "pcs", defaultSalePrice: 500000, variants: [],
  })).product;
  env._sqlite.prepare("UPDATE products SET created_at = ? WHERE id = ?").run(Date.now() - 300 * 86400000, old.id);
  const oldInfo = (await call("GET", "/api/products/" + old.id)).product.usd;
  assert.equal(oldInfo.basis_date, seasonStartTwoMonthsAgo(today));
  assert.equal(oldInfo.rate, 100000);
  assert.equal(oldInfo.cents, 500); // 500000 / 100000 = 5.00 USD

  // A price increase 30 days ago: its new price and that day's rate; a later decrease is ignored.
  const hist = env._sqlite.prepare(
    "INSERT INTO price_history (product_id, old_price, new_price, change_date, note, batch_id, created_at) VALUES (?, ?, ?, ?, '', NULL, 1)");
  hist.run(old.id, 300000, 400000, shift(-30));
  hist.run(old.id, 400000, 350000, shift(-5)); // decrease
  const inc = (await call("GET", "/api/products/" + old.id)).product.usd;
  assert.equal(inc.basis_date, shift(-30));
  assert.equal(inc.rate, 200000);
  assert.equal(inc.cents, 200); // 400000 / 200000 = 2.00 USD (price right after the increase)
});

test("no rates at all: no estimate; backup keeps the USD price and old backups restore", async () => {
  const { call } = await setup();
  const p = (await call("POST", "/api/products", {
    name: "NoRate", kind: "finished", unit: "pcs", defaultSalePrice: 1000, variants: [],
  })).product;
  assert.equal(p.usd, null);

  const own = (await call("POST", "/api/products", {
    name: "Own", kind: "finished", unit: "pcs", defaultSalePrice: 1000, usdPriceCents: 777, variants: [],
  })).product;
  const exported = await call("GET", "/api/backup");
  assert.equal(exported.tables.products.find((r) => r.id === own.id).usd_price_cents, 777);
  assert.equal((await call("POST", "/api/restore", { confirm: true, backup: exported })).status, 200);

  const old = JSON.parse(JSON.stringify(exported));
  for (const r of old.tables.products) delete r.usd_price_cents;
  assert.equal((await call("POST", "/api/restore", { confirm: true, backup: old })).status, 200);
  assert.equal((await call("GET", "/api/products/" + own.id)).product.usd_price_cents, null);
});

test("gap report: fair price = USD price x newest rate, most underpriced first", async () => {
  const { call } = await setup();
  const make = async (name, price, usdPriceCents) => (await call("POST", "/api/products", {
    name, kind: "finished", unit: "pcs", defaultSalePrice: price, usdPriceCents, variants: [],
  })).product;

  // No rate yet (the fake network is down): nothing to compare with.
  await make("A", 2500000, 1000);
  const empty = await call("GET", "/api/usd/gap");
  assert.equal(empty.latest, null);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.skipped, 1);

  await rates(call, [[today, 300000]]);
  await make("B", 3300000, 1000);           // $10 x 300000 = 3,000,000 -> above
  await make("C", 0, 1000);                 // no price -> skipped
  await make("D", 600000, undefined);       // no own USD price -> estimate from today's rate: fair = price
  await call("POST", "/api/products", { name: "Clay", kind: "raw", unit: "kg", defaultPurchasePrice: 5, variants: [] });

  const r = await call("GET", "/api/usd/gap");
  assert.equal(r.latest.rate, 300000);
  assert.deepEqual(r.items.map((i) => i.name), ["A", "D", "B"]);
  const [a, d, b] = r.items;
  assert.equal(a.fair_price, 3000000);
  assert.equal(a.gap, 500000);
  assert.equal(a.gap_permille, 167); // 500000 / 3000000 = 16.7 %
  assert.equal(a.estimated, false);
  assert.equal(d.estimated, true);
  assert.equal(d.gap, 0);
  assert.equal(b.gap, -300000);
  assert.equal(b.gap_permille, -100);
  assert.equal(r.skipped, 1); // C
});

test("without a price date the base is the start of the season of two months ago", () => {
  assert.equal(seasonStartTwoMonthsAgo("2026-12-13"), "2026-09-23"); // 22 Azar 1405 -> 1 Mehr 1405
  assert.equal(seasonStartTwoMonthsAgo("2026-10-20"), "2026-06-22"); // 28 Mehr -> 28 Mordad -> 1 Tir
  assert.equal(seasonStartTwoMonthsAgo("2026-03-25"), "2025-12-22"); // 5 Farvardin 1405 -> Bahman 1404 -> 1 Dey 1404
});

test("trend: dollar versus the best sellers, 12 Jalali months, both 100 at the start", async () => {
  const { env, call } = await setup();
  const months = jalaliMonthsBack(today, 12);
  assert.equal(months.length, 12);
  assert.equal(months[11].end, today);
  assert.ok(months[0].start < months[1].start);

  const empty = await call("GET", "/api/usd/trend");
  assert.deepEqual(empty.dollar, []);

  await rates(call, [[months[0].start, 100000], [today, 150000]]);
  const mk = async (name, price) => (await call("POST", "/api/products", {
    name, kind: "finished", unit: "pcs", defaultSalePrice: price, variants: [],
  })).product;
  const big = await mk("Big", 1200000);
  const small = await mk("Small", 500000);
  const unsold = await mk("Unsold", 900000);

  // Big sold more (by amount) than Small; Unsold never sold.
  let n = 0;
  for (const [prod, total] of [[big, 5000000], [small, 100000]]) {
    const variantId = env._sqlite.prepare("SELECT id FROM variants WHERE product_id = ?").get(prod.id).id;
    const inv = env._sqlite.prepare(
      "INSERT INTO invoices (type, fiscal_year, number, invoice_date, subtotal, total, created_at) VALUES ('sale', 1405, ?, ?, ?, ?, 1)"
    ).run(++n, months[3].start, total, total).lastInsertRowid;
    env._sqlite.prepare(
      "INSERT INTO invoice_items (invoice_id, variant_id, product_name, unit, qty_milli, unit_price, line_total) VALUES (?, ?, ?, 'pcs', 1000, ?, ?)"
    ).run(inv, variantId, prod.name, total, total);
  }
  // Big went 1,000,000 -> 1,200,000 in the 7th month; Small never changed.
  env._sqlite.prepare(
    "INSERT INTO price_history (product_id, old_price, new_price, change_date, note, batch_id, created_at) VALUES (?, 1000000, 1200000, ?, '', NULL, 1)"
  ).run(big.id, months[6].start);

  const r = await call("GET", "/api/usd/trend");
  assert.equal(r.months.length, 12);
  assert.deepEqual(r.products, ["Big", "Small"]);
  assert.equal(r.dollar[0], 1000);
  assert.equal(r.dollar[10], 1000); // months without a rate repeat the previous one
  assert.equal(r.dollar[11], 1500);
  assert.equal(r.prices[0], 1000);
  assert.equal(r.prices[5], 1000);
  assert.equal(r.prices[6], 1100); // (120 + 100) / 2
  assert.equal(r.prices[11], 1100);
});
