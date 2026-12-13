// tests/phase4.test.mjs
// Run:  node --test tests/phase4.test.mjs        (Node 22+, no packages needed)
// Tests Phase 4 (bulk price change, price_history, simplified product prices, backup/restore)
// against the real Worker code with an in-memory SQLite standing in for D1.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";
import { computeNewPrice } from "../src/products.js";

async function setup() {
  const env = makeEnv();
  const token = "b".repeat(64);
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

test("computeNewPrice handles percent, fixed and rounding", () => {
  assert.equal(computeNewPrice(10000, "percent", 10, 0), 11000);
  assert.equal(computeNewPrice(10500, "percent", 10, 1000), 12000); // 11550 -> 12000
  assert.equal(computeNewPrice(10000, "fixed", 2500, 1000), 13000); // 12500 -> 13000
  assert.equal(computeNewPrice(10000, "percent", 12.5, 0), 11250);
});

test("finished products drop purchase price, raw materials drop sale price, manual edit logs history", async () => {
  const { call } = await setup();

  const fin = (await call("POST", "/api/products", {
    name: "Bowl", kind: "finished", unit: "pcs", defaultSalePrice: 50000, defaultPurchasePrice: 12345, variants: [],
  })).product;
  assert.equal(fin.default_sale_price, 50000);
  assert.equal(fin.default_purchase_price, 0);

  const raw = (await call("POST", "/api/products", {
    name: "Clay", kind: "raw", unit: "kg", defaultSalePrice: 9999, defaultPurchasePrice: 4000, variants: [],
  })).product;
  assert.equal(raw.default_sale_price, 0);
  assert.equal(raw.default_purchase_price, 4000);

  // Manual edit of sale price records price_history with batch_id = null
  const upd = await call("PUT", "/api/products/" + fin.id, {
    name: "Bowl", kind: "finished", unit: "pcs", defaultSalePrice: 55000, variants: [],
  });
  assert.equal(upd.ok, true);
  assert.equal(upd.product.price_history.length, 1);
  assert.equal(upd.product.price_history[0].old_price, 50000);
  assert.equal(upd.product.price_history[0].new_price, 55000);
  assert.equal(upd.product.price_history[0].batch_id, null);
});

test("bulk price update changes only selected finished products and leaves old invoices intact", async () => {
  const { call } = await setup();
  const cust = (await call("POST", "/api/parties", { name: "Sara", isCustomer: true, isSupplier: false })).party;
  const p1 = (await call("POST", "/api/products", {
    name: "Vase A", kind: "finished", unit: "pcs", defaultSalePrice: 100000, variants: [],
  })).product;
  const p2 = (await call("POST", "/api/products", {
    name: "Vase B", kind: "finished", unit: "pcs", defaultSalePrice: 25300, variants: [],
  })).product;
  const raw = (await call("POST", "/api/products", {
    name: "Glaze", kind: "raw", unit: "kg", defaultPurchasePrice: 8000, variants: [],
  })).product;

  // Create a sale invoice at the old price
  const inv = await call("POST", "/api/invoices", {
    type: "sale", partyId: cust.id, date: "2026-11-10",
    items: [{ variantId: p1.variants[0].id, qtyMilli: 1000, unitPrice: 100000 }],
  });
  assert.equal(inv.ok, true);

  // Raw material rejected
  const bad = await call("POST", "/api/products/bulk-price", {
    productIds: [p1.id, raw.id], mode: "percent", value: 10, roundTo: 0,
  });
  assert.equal(bad.error, "wrong_item_kind");

  // Bulk +10% rounded to nearest 1000
  const bulk = await call("POST", "/api/products/bulk-price", {
    productIds: [p1.id, p2.id], mode: "percent", value: 10, roundTo: 1000, date: "2026-12-01", note: "Winter",
  });
  assert.equal(bulk.ok, true);
  assert.equal(bulk.updatedCount, 2);
  assert.ok(bulk.batchId);

  const g1 = (await call("GET", "/api/products/" + p1.id)).product;
  const g2 = (await call("GET", "/api/products/" + p2.id)).product;
  assert.equal(g1.default_sale_price, 110000);
  assert.equal(g2.default_sale_price, 28000); // 25300 * 1.1 = 27830 -> 28000
  assert.equal(g1.price_history[0].batch_id, bulk.batchId);
  assert.equal(g1.price_history[0].note, "Winter");

  // Existing invoice keeps original unit_price
  const invAfter = await call("GET", "/api/invoices/" + inv.id);
  assert.equal(invAfter.invoice.total, 100000);
  assert.equal(invAfter.invoice.items[0].unit_price, 100000);
});

test("backup round trip includes price_history and old backups still restore", async () => {
  const { call } = await setup();
  const p = (await call("POST", "/api/products", {
    name: "Plate", kind: "finished", unit: "pcs", defaultSalePrice: 30000, variants: [],
  })).product;
  await call("POST", "/api/products/bulk-price", {
    productIds: [p.id], mode: "fixed", value: 5000, roundTo: 0, date: "2026-12-01", note: "Up",
  });

  const exported = await call("GET", "/api/backup");
  assert.equal(exported.tables.price_history.length, 1);

  const restored = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(restored.ok, true);
  assert.equal(restored.counts.price_history, 1);

  // Old backup without price_history still restores cleanly
  delete exported.tables.price_history;
  const oldRestored = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(oldRestored.ok, true);
  assert.equal(oldRestored.counts.price_history, 0);
});
