// tests/phase6.test.mjs
// Run:  node --test tests/phase6.test.mjs        (Node 22+, no packages needed)
// Tests Phase 6 (employees, daily/monthly payroll, overtime, multiple payments, void, backup/restore).

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";
import { computePayrollDue } from "../src/employees.js";

async function setup() {
  const env = makeEnv();
  const token = "d".repeat(64);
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

test("computePayrollDue handles daily, monthly and fractional overtime", () => {
  // 15.5 days * 500,000 + 4.5 hours * 80,000 = 7,750,000 + 360,000 = 8,110,000
  assert.equal(computePayrollDue("daily", 500000, 80000, 15500, 4500), 8110000);
  // monthly 12,000,000 + 2 hours * 100,000 = 12,200,000
  assert.equal(computePayrollDue("monthly", 12000000, 100000, 0, 2000), 12200000);
});

test("employee payroll monthly entry, multiple payments, void and summary", async () => {
  const { call } = await setup();
  const emp1 = (await call("POST", "/api/employees", {
    name: "Hassan", phone: "0912", contractType: "daily", baseRate: 400000, overtimeRate: 60000,
  })).employee;
  const emp2 = (await call("POST", "/api/employees", {
    name: "Maryam", contractType: "monthly", baseRate: 10000000, overtimeRate: 80000,
  })).employee;

  // 20 days * 400,000 + 5h * 60,000 = 8,300,000
  const m1 = await call("PUT", "/api/payroll/month", {
    employeeId: emp1.id, year: 1405, month: 9, daysWorkedMilli: 20000, overtimeHoursMilli: 5000, note: "Azar",
  });
  assert.equal(m1.ok, true);
  assert.equal(m1.amount_due, 8300000);

  // Two payments: 3,000,000 and 2,000,000; then void one
  const p1 = await call("POST", "/api/payroll/payments", {
    employeeId: emp1.id, year: 1405, month: 9, amount: 3000000, method: "cash", date: "2026-12-01",
  });
  const p2 = await call("POST", "/api/payroll/payments", {
    employeeId: emp1.id, year: 1405, month: 9, amount: 2000000, method: "card", date: "2026-12-02",
  });
  assert.equal(p1.ok, true);
  assert.equal(p2.ok, true);
  await call("POST", "/api/payroll/payments/" + p2.id + "/void", {});

  const detail = await call("GET", "/api/payroll/month?employeeId=" + emp1.id + "&year=1405&month=9");
  assert.equal(detail.totals.due, 8300000);
  assert.equal(detail.totals.paid, 3000000);
  assert.equal(detail.totals.remaining, 5300000);

  // Monthly employee
  await call("PUT", "/api/payroll/month", {
    employeeId: emp2.id, year: 1405, month: 9, daysWorkedMilli: 0, overtimeHoursMilli: 2500,
  });
  const ov = await call("GET", "/api/payroll?year=1405&month=9");
  assert.equal(ov.totals.due, 8300000 + 10200000);
  assert.equal(ov.totals.paid, 3000000);
  assert.equal(ov.totals.remaining, 15500000);
});

test("backup round trip includes employees and payroll, old backups still restore", async () => {
  const { call } = await setup();
  const emp = (await call("POST", "/api/employees", {
    name: "Omid", contractType: "monthly", baseRate: 9000000, overtimeRate: 50000,
  })).employee;
  await call("PUT", "/api/payroll/month", {
    employeeId: emp.id, year: 1405, month: 9, daysWorkedMilli: 0, overtimeHoursMilli: 0,
  });
  await call("POST", "/api/payroll/payments", {
    employeeId: emp.id, year: 1405, month: 9, amount: 4000000, method: "cash", date: "2026-12-01",
  });

  const exported = await call("GET", "/api/backup");
  assert.equal(exported.tables.employees.length, 1);
  assert.equal(exported.tables.payroll_months.length, 1);
  assert.equal(exported.tables.payroll_payments.length, 1);

  const restored = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(restored.ok, true);
  assert.equal(restored.counts.employees, 1);

  delete exported.tables.employees;
  delete exported.tables.payroll_months;
  delete exported.tables.payroll_payments;
  const oldRestored = await call("POST", "/api/restore", { confirm: true, backup: exported });
  assert.equal(oldRestored.ok, true);
  assert.equal(oldRestored.counts.employees, 0);
});
