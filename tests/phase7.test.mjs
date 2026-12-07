// tests/phase7.test.mjs
// Run:  node --test tests/phase7.test.mjs        (Node 22+, no packages needed)
// Tests Phase 7 (reports & statistics) against the real Worker code with in-memory SQLite.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";

async function setup() {
  const env = makeEnv();
  const token = "e".repeat(64);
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

test("reports compute net sales, expenses, profit, stock value, production and top customers", async () => {
  const { call } = await setup();
  const cust = (await call("POST", "/api/parties", { name: "Ali", isCustomer: true, isSupplier: false })).party;
  const supp = (await call("POST", "/api/parties", { name: "Reza", isCustomer: false, isSupplier: true })).party;
  const raw = (await call("POST", "/api/products", {
    name: "Clay", kind: "raw", unit: "kg", defaultPurchasePrice: 1000, variants: [],
  })).product;
  const fin = (await call("POST", "/api/products", {
    name: "Vase", kind: "finished", unit: "pcs", defaultSalePrice: 50000, variants: [],
  })).product;
  const rv = raw.variants[0].id;
  const fv = fin.variants[0].id;

  // 2026-12-01 is 1405/09/10 (Azar = month 9)
  await call("POST", "/api/invoices", {
    type: "purchase", partyId: supp.id, date: "2026-12-01",
    items: [{ variantId: rv, qtyMilli: 10000, unitPrice: 2000 }], // 20,000; last purchase price = 2000
  });
  await call("POST", "/api/stock/increase", {
    date: "2026-12-01", items: [{ variantId: fv, qtyMilli: 5000 }], // 5 pcs * 50,000 = 250,000
  });
  await call("POST", "/api/invoices", {
    type: "sale", partyId: cust.id, date: "2026-12-01",
    items: [{ variantId: fv, qtyMilli: 3000, unitPrice: 50000 }], // 150,000
  });
  await call("POST", "/api/returns", {
    partyId: cust.id, date: "2026-12-01",
    items: [{ variantId: fv, qtyMilli: 1000, unitPrice: 50000, condition: "healthy", creditCustomer: true }], // 50,000
  });
  const emp = (await call("POST", "/api/employees", {
    name: "Nima", contractType: "monthly", baseRate: 30000, overtimeRate: 0,
  })).employee;
  await call("PUT", "/api/payroll/month", {
    employeeId: emp.id, year: 1405, month: 9, daysWorkedMilli: 0, overtimeHoursMilli: 0,
  });

  const rep = await call("GET", "/api/reports?year=1405&month=9");
  assert.equal(rep.ok, true);
  assert.equal(rep.summary.grossSales, 150000);
  assert.equal(rep.summary.returnsTotal, 50000);
  assert.equal(rep.summary.netSales, 100000);
  assert.equal(rep.summary.purchasesTotal, 20000);
  assert.equal(rep.summary.salariesTotal, 30000);
  assert.equal(rep.summary.expensesTotal, 50000);
  assert.equal(rep.summary.approxProfit, 50000);
  assert.equal(rep.summary.production.qtyMilli, 5000);
  assert.equal(rep.summary.production.approxAmount, 250000);
  assert.equal(rep.topCustomers[0].party_id, cust.id);
  assert.equal(rep.topCustomers[0].net_sales, 100000);
  // Stock remaining: raw 10 kg * 2000 = 20,000; finished (5 - 3 + 1 = 3 pcs) * 50,000 = 150,000
  assert.equal(rep.stockValue.rawApprox, 20000);
  assert.equal(rep.stockValue.finishedApprox, 150000);
  assert.equal(rep.stockValue.totalApprox, 170000);
  assert.equal(rep.monthlySeries.length, 12);
});
