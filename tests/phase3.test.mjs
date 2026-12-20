// tests/phase3.test.mjs
// Run:  node --test tests/        (Node 22+, no packages needed)
// Tests Phase 3 (payments, balances, statements, backup/restore) against the real Worker code
// with an in-memory SQLite standing in for D1.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";
import { buildLedger } from "../src/accounts.js";

async function setup() {
  const env = makeEnv();
  const token = "a".repeat(64);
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

async function basics(call) {
  const cust = (await call("POST", "/api/parties", { name: "Ali", isCustomer: true, isSupplier: false })).party;
  const supp = (await call("POST", "/api/parties", { name: "Reza", isCustomer: false, isSupplier: true })).party;
  const raw = (await call("POST", "/api/products", { name: "Wool", kind: "raw", unit: "kg", variants: [] })).product;
  const fin = (await call("POST", "/api/products", { name: "Vase", kind: "finished", unit: "pcs", variants: [] })).product;
  return { cust, supp, raw, fin };
}

async function sale(call, partyId, variantId, qty, price, date = "2026-11-01", extra = {}) {
  return await call("POST", "/api/invoices", {
    type: "sale", partyId, date, items: [{ variantId, qtyMilli: qty * 1000, unitPrice: price }], ...extra,
  });
}

test("opening balance, sale, purchase and payments give the right balance", async () => {
  const { call } = await setup();
  const { cust, supp, raw, fin } = await basics(call);
  const cv = fin.variants[0].id, rv = raw.variants[0].id;

  // Customer owes 100 opening; sale of 2 x 500 = 1000; he pays 300 -> 800
  await call("PUT", "/api/parties/" + cust.id, { name: "Ali", isCustomer: true, isSupplier: false, openingBalance: 100 });
  const s = await sale(call, cust.id, cv, 2, 500);
  assert.equal(s.ok, true);
  let r = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 300, method: "cash", date: "2026-11-02", invoiceId: s.id });
  assert.equal(r.ok, true, JSON.stringify(r));
  let acc = await call("GET", "/api/accounts/" + cust.id);
  assert.equal(acc.balance, 800);
  assert.deepEqual(acc.entries.map((e) => e.kind), ["opening", "invoice", "payment"]);
  assert.deepEqual(acc.entries.map((e) => e.balance), [100, 1100, 800]);
  assert.equal(acc.entries[1].paid, 300);

  // Supplier: purchase 3 x 1000 = 3000 -> we owe him (-3000); we pay 1000 -> -2000
  const p = await call("POST", "/api/invoices", { type: "purchase", partyId: supp.id, date: "2026-11-03", items: [{ variantId: rv, qtyMilli: 3000, unitPrice: 1000 }] });
  assert.equal(p.ok, true);
  await call("POST", "/api/payments", { partyId: supp.id, direction: "out", amount: 1000, method: "card", date: "2026-11-04", invoiceId: p.id });
  assert.equal((await call("GET", "/api/accounts/" + supp.id)).balance, -2000);

  const list = await call("GET", "/api/accounts");
  assert.deepEqual(list.totals, { debtors: 800, creditors: 2000 });
  assert.equal(list.accounts.length, 2);
});

test("voiding a payment or an invoice changes the balance back", async () => {
  const { call } = await setup();
  const { cust, fin } = await basics(call);
  const cv = fin.variants[0].id;
  const s = await sale(call, cust.id, cv, 1, 1000);
  const y = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 400, method: "cash", date: "2026-11-02" });
  assert.equal((await call("GET", "/api/accounts/" + cust.id)).balance, 600);
  assert.equal((await call("POST", "/api/payments/" + y.id + "/void", {})).ok, true);
  assert.equal((await call("GET", "/api/accounts/" + cust.id)).balance, 1000);
  assert.equal((await call("POST", "/api/payments/" + y.id + "/void", {})).error, "already_void");
  await call("POST", "/api/invoices/" + s.id + "/void", {});
  assert.equal((await call("GET", "/api/accounts/" + cust.id)).balance, 0);
  assert.equal((await call("GET", "/api/accounts")).accounts.length, 0);
});

test("payment validation", async () => {
  const { call } = await setup();
  const { cust, supp, fin, raw } = await basics(call);
  const s = await sale(call, cust.id, fin.variants[0].id, 1, 1000);
  const ok = { partyId: cust.id, direction: "in", amount: 100, method: "cash", date: "2026-11-02" };
  assert.equal((await call("POST", "/api/payments", { ...ok, amount: 0 })).error, "invalid_amount");
  assert.equal((await call("POST", "/api/payments", { ...ok, amount: 1.5 })).error, "invalid_amount");
  assert.equal((await call("POST", "/api/payments", { ...ok, method: "cheque" })).error, "invalid_method");
  assert.equal((await call("POST", "/api/payments", { ...ok, direction: "x" })).error, "invalid_direction");
  assert.equal((await call("POST", "/api/payments", { ...ok, date: "2026-13-45" })).error, "invalid_date");
  assert.equal((await call("POST", "/api/payments", { ...ok, partyId: 999 })).error, "invalid_party");
  // invoice of another party / wrong direction
  assert.equal((await call("POST", "/api/payments", { ...ok, partyId: supp.id, invoiceId: s.id })).error, "invalid_invoice");
  assert.equal((await call("POST", "/api/payments", { ...ok, direction: "out", invoiceId: s.id })).error, "invalid_invoice");
  assert.equal((await call("POST", "/api/payments", { ...ok, invoiceId: 12345 })).error, "invalid_invoice");
  // voided invoice cannot receive payments
  await call("POST", "/api/invoices/" + s.id + "/void", {});
  assert.equal((await call("POST", "/api/payments", { ...ok, invoiceId: s.id })).error, "invalid_invoice");
  // archived party
  await call("POST", "/api/parties/" + cust.id + "/active", { active: false });
  assert.equal((await call("POST", "/api/payments", ok)).error, "invalid_party");
  // a Persian-digit string amount is accepted
  await call("POST", "/api/parties/" + cust.id + "/active", { active: true });
  assert.equal((await call("POST", "/api/payments", { ...ok, amount: "۱۲۰٬۰۰۰" })).ok, true);
});

test("invoice show_balance flag, paid amount, opening balance validation", async () => {
  const { call } = await setup();
  const { cust, fin } = await basics(call);
  const cv = fin.variants[0].id;
  const a = await sale(call, cust.id, cv, 1, 1000);
  assert.equal((await call("GET", "/api/invoices/" + a.id)).invoice.show_balance, 1);
  const b = await sale(call, cust.id, cv, 1, 1000, "2026-11-02", { showBalance: false });
  assert.equal((await call("GET", "/api/invoices/" + b.id)).invoice.show_balance, 0);
  // editing keeps/changes the flag
  const upd = await call("PUT", "/api/invoices/" + b.id, {
    type: "sale", partyId: cust.id, date: "2026-11-02", showBalance: true,
    items: [{ variantId: cv, qtyMilli: 1000, unitPrice: 1000 }],
  });
  assert.equal(upd.ok, true, JSON.stringify(upd));
  assert.equal((await call("GET", "/api/invoices/" + b.id)).invoice.show_balance, 1);
  await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 250, method: "cash", date: "2026-11-03", invoiceId: a.id });
  assert.equal((await call("GET", "/api/invoices/" + a.id)).invoice.paid, 250);
  const bad = await call("POST", "/api/parties", { name: "X", isCustomer: true, openingBalance: 1.5 });
  assert.equal(bad.error, "invalid_opening_balance");
});

test("statement ordering: same-day invoice comes before payment", () => {
  const led = buildLedger({ opening_balance: 0 }, {
    invoices: [{ id: 1, type: "sale", fiscal_year: 1405, number: 1, invoice_date: "2026-11-05", total: 1000 }],
    payments: [{ id: 1, direction: "in", amount: 1000, method: "cash", payment_date: "2026-11-05", invoice_id: 1, note: "" }],
  });
  assert.deepEqual(led.entries.map((e) => e.kind), ["invoice", "payment"]);
  assert.equal(led.balance, 0);
});

test("backup export includes new tables/columns and restore round-trips", async () => {
  const { env, call } = await setup();
  const { cust, fin } = await basics(call);
  await call("PUT", "/api/parties/" + cust.id, { name: "Ali", isCustomer: true, isSupplier: false, openingBalance: -50 });
  const s = await sale(call, cust.id, fin.variants[0].id, 2, 500);
  await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 300, method: "card", date: "2026-11-02", invoiceId: s.id, note: "x" });
  const bk = await worker.fetch(new Request("https://app.test/api/backup", { headers: { cookie: "__Host-session=" + "a".repeat(64) } }), env);
  const backup = await bk.json();
  assert.equal(backup.version, 1); // the nightly GitHub Action requires version 1
  assert.equal(backup.tables.payments.length, 1);
  assert.equal(backup.tables.parties[0].opening_balance, -50);
  assert.equal(backup.tables.invoices[0].show_balance, 1);

  // wipe the data by restoring an almost empty backup, then restore the real one
  const before = await call("GET", "/api/accounts/" + cust.id);
  const r = await call("POST", "/api/restore", { confirm: true, backup });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.counts.payments, 1);
  const after = await call("GET", "/api/accounts/" + cust.id);
  assert.deepEqual(after.entries, before.entries);
  assert.equal(after.balance, before.balance);
  // exporting again gives identical tables
  const bk2 = await (await worker.fetch(new Request("https://app.test/api/backup", { headers: { cookie: "__Host-session=" + "a".repeat(64) } }), env)).json();
  assert.deepEqual(bk2.tables, backup.tables);
});

test("a backup made before Phase 3 (no payments, old columns) still restores", async () => {
  const { env, call } = await setup();
  const { cust, fin } = await basics(call);
  await sale(call, cust.id, fin.variants[0].id, 1, 700);
  const full = await (await worker.fetch(new Request("https://app.test/api/backup", { headers: { cookie: "__Host-session=" + "a".repeat(64) } }), env)).json();
  const old = JSON.parse(JSON.stringify(full));
  delete old.tables.payments;
  for (const p of old.tables.parties) delete p.opening_balance;
  for (const i of old.tables.invoices) delete i.show_balance;
  const r = await call("POST", "/api/restore", { confirm: true, backup: old });
  assert.equal(r.ok, true, JSON.stringify(r));
  const acc = await call("GET", "/api/accounts/" + cust.id);
  assert.equal(acc.balance, 700);
  assert.equal(acc.party.opening_balance, 0);
});

test("restore rejects a payment that points to a missing person and changes nothing", async () => {
  const { env, call } = await setup();
  const { cust, fin } = await basics(call);
  await sale(call, cust.id, fin.variants[0].id, 1, 700);
  const full = await (await worker.fetch(new Request("https://app.test/api/backup", { headers: { cookie: "__Host-session=" + "a".repeat(64) } }), env)).json();
  const bad = JSON.parse(JSON.stringify(full));
  bad.tables.payments.push({ id: 1, party_id: 9999, direction: "in", amount: 5, method: "cash", payment_date: "2026-11-01", invoice_id: null, note: "", status: "active", voided_at: null, created_at: 1 });
  const r = await call("POST", "/api/restore", { confirm: true, backup: bad });
  assert.equal(r.error, "invalid_backup");
  assert.equal((await call("GET", "/api/accounts/" + cust.id)).balance, 700);
  // a payment with a bad direction fails inside the database batch: nothing changes
  const bad2 = JSON.parse(JSON.stringify(full));
  bad2.tables.payments.push({ id: 1, party_id: cust.id, direction: "zzz", amount: 5, method: "cash", payment_date: "2026-11-01", invoice_id: null, note: "", status: "active", voided_at: null, created_at: 1 });
  const r2 = await call("POST", "/api/restore", { confirm: true, backup: bad2 });
  assert.equal(r2.error, "restore_failed");
  assert.equal((await call("GET", "/api/accounts/" + cust.id)).balance, 700);
});

test("invoice list carries the paid amount (for the green paid tag)", async () => {
  const { call } = await setup();
  const { cust, fin } = await basics(call);
  const s = await sale(call, cust.id, fin.variants[0].id, 1, 1000);
  let list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list[0].paid, 0);
  const y1 = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 400, method: "cash", date: "2026-11-02", invoiceId: s.id });
  await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 600, method: "card", date: "2026-11-03", invoiceId: s.id });
  list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list[0].paid, 1000);
  assert.equal(list[0].total, 1000);
  await call("POST", "/api/payments/" + y1.id + "/void", {}); // voided payments do not count
  list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list[0].paid, 600);
});

test("settled: zero balance marks earlier sale invoices paid, later ones stay open", async () => {
  const { call } = await setup();
  const { cust, fin } = await basics(call);
  const v = fin.variants[0].id;
  const a = await sale(call, cust.id, v, 1, 1000, "2026-11-01");
  // partial payment linked to A, then an UNLINKED receipt that clears the whole debt
  await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 400, method: "cash", date: "2026-11-02", invoiceId: a.id });
  let list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list[0].settled, false);
  await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 600, method: "cash", date: "2026-11-03" });
  list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list[0].settled, true);
  assert.equal((await call("GET", "/api/invoices/" + a.id)).invoice.settled, true);
  // a new invoice after the settlement is NOT settled, the old one stays settled
  const b = await sale(call, cust.id, v, 1, 500, "2026-11-10");
  list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list.find((i) => i.id === b.id).settled, false);
  assert.equal(list.find((i) => i.id === a.id).settled, true);
});

test("invoice balance before/after = balance at the moment of registration", async () => {
  const { env, call } = await setup();
  const { cust, fin } = await basics(call);
  const v = fin.variants[0].id;
  // creation order is made explicit (the shim inserts several rows within the same millisecond)
  const stamp = (table, id, t) => env._sqlite.prepare("UPDATE " + table + " SET created_at = ? WHERE id = ?").run(t, id);
  // debtor 100 -> new invoice 500 => before 100, after 600
  await call("PUT", "/api/parties/" + cust.id, { name: "Ali", isCustomer: true, isSupplier: false, openingBalance: 100 });
  const a = await sale(call, cust.id, v, 1, 500, "2026-11-01", { showBalance: true });
  stamp("invoices", a.id, 1000);
  let inv = (await call("GET", "/api/invoices/" + a.id)).invoice;
  assert.deepEqual(inv.balance_info, { before: 100, after: 600 });
  // a payment registered AFTER the invoice (even same day) must not change that invoice's numbers
  const y = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 900, method: "cash", date: "2026-11-01" });
  stamp("payments", y.id, 2000);
  inv = (await call("GET", "/api/invoices/" + a.id)).invoice;
  assert.deepEqual(inv.balance_info, { before: 100, after: 600 });
  // now he is a creditor of 300; a new 500 invoice => before -300, after 200
  const b = await sale(call, cust.id, v, 1, 500, "2026-11-02", { showBalance: true });
  stamp("invoices", b.id, 3000);
  inv = (await call("GET", "/api/invoices/" + b.id)).invoice;
  assert.deepEqual(inv.balance_info, { before: -300, after: 200 });
  // a backdated payment recorded AFTER invoice b (earlier payment_date) MUST be counted before b, matching the statement
  const z = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 200, method: "cash", date: "2026-10-30" });
  stamp("payments", z.id, 4000);
  inv = (await call("GET", "/api/invoices/" + b.id)).invoice;
  assert.deepEqual(inv.balance_info, { before: -500, after: 0 });
  inv = (await call("GET", "/api/invoices/" + a.id)).invoice;
  assert.deepEqual(inv.balance_info, { before: -100, after: 400 });
});

test("reset: three levels erase the right things and keep the login", async () => {
  async function seeded() {
    const t = await setup();
    const { cust, fin } = await basics(t.call);
    const v = fin.variants[0].id;
    await t.call("PUT", "/api/parties/" + cust.id, { name: "Ali", isCustomer: true, isSupplier: false, openingBalance: 100 });
    await t.call("POST", "/api/stock/" + v + "/adjust", { newQtyMilli: 5000, date: "2026-11-01", note: "" });
    const s = await sale(t.call, cust.id, v, 2, 500);
    await t.call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 300, method: "cash", date: "2026-11-02", invoiceId: s.id });
    await t.call("PUT", "/api/settings", { workshop_name: "W", workshop_phone: "", workshop_address: "", workshop_id: "", invoice_footer: "", workshop_logo: "", workshop_signature: "", currency: "rial" });
    return { ...t, cust, v };
  }
  const count = (env, table) => env._sqlite.prepare("SELECT COUNT(*) AS n FROM " + table).get().n;

  let t = await seeded();
  assert.equal((await t.call("POST", "/api/reset", { mode: "transactions" })).error, "bad_request"); // no confirm
  assert.equal((await t.call("POST", "/api/reset", { mode: "x", confirm: true })).error, "bad_request");
  assert.equal(count(t.env, "invoices"), 1);
  await t.call("POST", "/api/reset", { mode: "transactions", confirm: true });
  assert.equal(count(t.env, "invoices") + count(t.env, "invoice_items") + count(t.env, "payments"), 0);
  assert.equal(count(t.env, "parties"), 2);
  assert.equal((await t.call("GET", "/api/accounts/" + t.cust.id)).balance, 0);
  const stock = (await t.call("GET", "/api/stock")).stock ?? (await t.call("GET", "/api/stock"));
  assert.ok(JSON.stringify(stock).includes("5000")); // the manual adjustment stays, the sale's movement is gone
  assert.equal((await t.call("GET", "/api/settings")).settings.workshop_name, "W");
  const again = await sale(t.call, t.cust.id, t.v, 1, 100); // numbering restarts
  assert.equal((await t.call("GET", "/api/invoices/" + again.id)).invoice.number, 1);

  t = await seeded();
  await t.call("POST", "/api/reset", { mode: "data", confirm: true });
  for (const n of ["parties", "products", "variants", "invoices", "payments", "stock_movements"]) assert.equal(count(t.env, n), 0);
  assert.equal((await t.call("GET", "/api/settings")).settings.workshop_name, "W");

  t = await seeded();
  await t.call("POST", "/api/reset", { mode: "all", confirm: true });
  assert.equal(count(t.env, "parties"), 0);
  const st = (await t.call("GET", "/api/settings")).settings;
  assert.equal(st.workshop_name, "");
  assert.equal(st.currency, "toman");
  assert.equal(count(t.env, "users"), 1);
});

test("settled invoices never turn orange again after a new invoice", async () => {
  const { env, call } = await setup();
  const { cust, fin } = await basics(call);
  const v = fin.variants[0].id;
  const stamp = (table, id, t) => env._sqlite.prepare("UPDATE " + table + " SET created_at = ? WHERE id = ?").run(t, id);
  const a = await sale(call, cust.id, v, 1, 1000, "2026-12-01");
  stamp("invoices", a.id, 1000);
  const p1 = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 400, method: "cash", date: "2026-12-01", invoiceId: a.id });
  stamp("payments", p1.id, 2000);
  const p2 = await call("POST", "/api/payments", { partyId: cust.id, direction: "in", amount: 600, method: "cash", date: "2026-12-01" });
  stamp("payments", p2.id, 3000); // settles the account
  // new invoice with the SAME date: by date it would come before the settling payment
  const b = await sale(call, cust.id, v, 1, 500, "2026-12-01");
  stamp("invoices", b.id, 4000);
  const list = (await call("GET", "/api/invoices")).invoices;
  assert.equal(list.find((i) => i.id === a.id).settled, true);
  assert.equal(list.find((i) => i.id === b.id).settled, false);
});
