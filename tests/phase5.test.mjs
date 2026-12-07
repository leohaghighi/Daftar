// tests/phase5.test.mjs
// Run:  node --test tests/phase5.test.mjs        (Node 22+, no packages needed)
// Tests Phase 5 (sales returns, customer history pricing, proportional discount/VAT,
// healthy vs damaged lines, void, statements, backup/restore) against the real Worker code.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";
import { effectiveUnitPrice, computeCustomerHistory } from "../src/returns.js";

async function setup() {
  const env = makeEnv();
  const token = "c".repeat(64);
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

test("effectiveUnitPrice applies proportional discount and VAT", () => {
  // 10% discount, 10% VAT: 100000 * 0.9 * 1.1 = 99000
  assert.equal(effectiveUnitPrice(100000, 100000, 10000, 10), 99000);
  // Fixed discount 20000 on subtotal 100000 (20% off), 0% VAT -> 80000
  assert.equal(effectiveUnitPrice(100000, 100000, 20000, 0), 80000);
});

test("customer history picks most recent invoice price after price change and sums multiple invoices", async () => {
  const { call } = await setup();
  const cust = (await call("POST", "/api/parties", { name: "Ali", isCustomer: true, isSupplier: false })).party;
  const custNoHist = (await call("POST", "/api/parties", { name: "Reza", isCustomer: true, isSupplier: false })).party;
  const prod = (await call("POST", "/api/products", {
    name: "Vase", kind: "finished", unit: "pcs", defaultSalePrice: 50000, variants: [],
  })).product;
  const vid = prod.variants[0].id;

  // Invoice 1: 2 pcs @ 40,000
  await call("POST", "/api/invoices", {
    type: "sale", partyId: cust.id, date: "2026-11-01",
    items: [{ variantId: vid, qtyMilli: 2000, unitPrice: 40000 }],
  });
  // Invoice 2 (newer): 3 pcs @ 45,000 with 10% discount and 10% VAT -> effective = 44550
  await call("POST", "/api/invoices", {
    type: "sale", partyId: cust.id, date: "2026-11-10",
    discountPercentMilli: 10000, vatPercent: 10,
    items: [{ variantId: vid, qtyMilli: 3000, unitPrice: 45000 }],
  });
  // Change today's catalog price to 70,000 (must NOT affect return history)
  await call("PUT", "/api/products/" + prod.id, {
    name: "Vase", kind: "finished", unit: "pcs", defaultSalePrice: 70000, variants: [],
  });

  const hist = await call("GET", "/api/returns/customer-history?partyId=" + cust.id);
  assert.equal(hist.ok, true);
  assert.equal(hist.history[vid].soldQtyMilli, 5000);
  assert.equal(hist.history[vid].remainingQtyMilli, 5000);
  assert.equal(hist.history[vid].lastEffectivePrice, 44550);

  // Customer without history has no entry for vid
  const emptyHist = await call("GET", "/api/returns/customer-history?partyId=" + custNoHist.id);
  assert.equal(emptyHist.ok, true);
  assert.equal(emptyHist.history[vid], undefined);
});

test("healthy vs damaged (with/without credit), stock, balance, statement and void", async () => {
  const { call } = await setup();
  const cust = (await call("POST", "/api/parties", { name: "Mina", isCustomer: true, isSupplier: false })).party;
  const prod = (await call("POST", "/api/products", {
    name: "Bowl", kind: "finished", unit: "pcs", defaultSalePrice: 10000, variants: [],
  })).product;
  const vid = prod.variants[0].id;

  // Give initial stock 10, sell 4 -> stock 6, balance 40,000
  await call("POST", "/api/stock/increase", { date: "2026-11-01", items: [{ variantId: vid, qtyMilli: 10000 }] });
  await call("POST", "/api/invoices", {
    type: "sale", partyId: cust.id, date: "2026-11-02",
    items: [{ variantId: vid, qtyMilli: 4000, unitPrice: 10000 }],
  });

  // Return 1 healthy (stock +1, credit 10,000), 1 damaged NOT credited (no stock, credit 0), 1 damaged credited (no stock, credit 10,000)
  const ret = await call("POST", "/api/returns", {
    partyId: cust.id, date: "2026-11-05", note: "Mixed",
    items: [
      { variantId: vid, qtyMilli: 1000, unitPrice: 10000, condition: "healthy", creditCustomer: true },
      { variantId: vid, qtyMilli: 1000, unitPrice: 10000, condition: "damaged", creditCustomer: false },
      { variantId: vid, qtyMilli: 1000, unitPrice: 10000, condition: "damaged", creditCustomer: true },
    ],
  });
  assert.equal(ret.ok, true);

  const stockAfter = await call("GET", "/api/stock");
  assert.equal(stockAfter.stock.find((s) => s.variant_id === vid).qty_milli, 7000); // 6 + 1 healthy

  const accAfter = await call("GET", "/api/accounts/" + cust.id);
  assert.equal(accAfter.balance, 20000); // 40000 - 20000
  assert.deepEqual(accAfter.entries.map((e) => e.kind), ["invoice", "return"]);

  // Voiding reverses stock (+1 -> 0) and restores balance to 40,000
  const voided = await call("POST", "/api/returns/" + ret.id + "/void", {});
  assert.equal(voided.ok, true);
  const stockVoid = await call("GET", "/api/stock");
  assert.equal(stockVoid.stock.find((s) => s.variant_id === vid).qty_milli, 6000);
  const accVoid = await call("GET", "/api/accounts/" + cust.id);
  assert.equal(accVoid.balance, 40000);
});

test("backup round trip includes returns and old backups still restore", async () => {
  const { call } = await setup();
  const cust = (await call("POST", "/api/parties", { name: "Nima", isCustomer: true, isSupplier: false })).party;
  const prod = (await call("POST", "/api/products", {
    name: "Cup", kind: "finished", unit: "pcs", defaultSalePrice: 15000, variants: [],
  })).product;
  const vid = prod.variants[0].id;

  await call("POST", "/api/returns", {
    partyId: cust.id, date: "2026-11-10",
    items: [{ variantId: vid, qtyMilli: 1000, unitPrice: 15000, condition: "healthy", creditCustomer: true }],
  });

  const exported = await call("GET", "/api/backup");
  assert.equal(exported.tables.returns.length, 1);
  assert.equal(exported.tables.return_items.length, 1);

  const restored = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(restored.ok, true);
  assert.equal(restored.counts.returns, 1);

  delete exported.tables.returns;
  delete exported.tables.return_items;
  for (const m of exported.tables.stock_movements) delete m.return_id;
  const oldRestored = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(oldRestored.ok, true);
  assert.equal(oldRestored.counts.returns, 0);
});
