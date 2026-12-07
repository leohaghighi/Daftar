// src/employees.js
// API handlers for employees and monthly payroll ("کارکنان و حقوق"). No SQL here (see db.js).

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText, parseMoney, escapeLike } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";

const CONTRACT_TYPES = ["daily", "monthly"];
const METHODS = ["cash", "card", "other"];
const MAX_DAYS_MILLI = 31000;
const MAX_OVERTIME_MILLI = 744000;
const MAX_PRODUCTION_MILLI = 1e9;
const MAX_AMOUNT = 1e12;

export function computePayrollDue(contractType, baseRate, overtimeRate, daysWorkedMilli, overtimeHoursMilli, monthlyBonus = 0) {
  const basePay = contractType === "daily"
    ? Number((BigInt(daysWorkedMilli) * BigInt(baseRate) + 500n) / 1000n)
    : baseRate;
  const overtimePay = Number((BigInt(overtimeHoursMilli) * BigInt(overtimeRate) + 500n) / 1000n);
  return basePay + overtimePay + (monthlyBonus || 0);
}

function parseEmployeeBody(body) {
  if (!body || typeof body !== "object") return { error: "bad_request" };
  const name = normalizeText(body.name);
  if (name.length < 1 || name.length > 100) return { error: "invalid_name" };

  const phone = normalizeText(body.phone || "");
  if (phone.length > 30 || !/^[0-9+\-\s]*$/.test(phone)) return { error: "invalid_phone" };

  if (!CONTRACT_TYPES.includes(body.contractType)) return { error: "invalid_contract_type" };

  const baseRate = parseMoney(body.baseRate);
  const overtimeRate = parseMoney(body.overtimeRate);
  const monthlyBonus = parseMoney(body.monthlyBonus === undefined ? 0 : body.monthlyBonus);
  if (baseRate === null || overtimeRate === null || monthlyBonus === null) return { error: "invalid_price" };

  const note = normalizeText(body.note || "");
  if (note.length > 500) return { error: "invalid_note" };

  return { value: { name, phone, contractType: body.contractType, baseRate, overtimeRate, monthlyBonus, note } };
}

function parseYearMonth(yearRaw, monthRaw) {
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  if (!Number.isInteger(year) || year < 1350 || year > 1550) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

async function listEmployeesHandler(env, url) {
  const q = escapeLike(normalizeText(url.searchParams.get("q") || ""));
  const includeArchived = url.searchParams.get("archived") === "1";
  const employees = await db.listEmployees(env.DB, { q, includeArchived });
  return json({ ok: true, employees });
}

async function createEmployeeHandler(request, env) {
  const parsed = parseEmployeeBody(await readJson(request));
  if (parsed.error) return fail(parsed.error, 400);
  const id = await db.insertEmployee(env.DB, { ...parsed.value, now: Date.now() });
  return json({ ok: true, employee: await db.getEmployee(env.DB, id) });
}

async function readEmployeeHandler(env, id) {
  const employee = await db.getEmployee(env.DB, id);
  if (!employee) return fail("not_found", 404);
  const { months, payments } = await db.getEmployeeHistory(env.DB, id);
  const byKey = new Map();
  const getRow = (y, m) => {
    const k = y + "-" + m;
    if (!byKey.has(k)) {
      byKey.set(k, {
        jalali_year: y, jalali_month: m, days_worked_milli: 0, overtime_hours_milli: 0,
        amount_due: 0, paid: 0, remaining: 0, has_entry: false,
      });
    }
    return byKey.get(k);
  };
  for (const m of months) {
    const r = getRow(m.jalali_year, m.jalali_month);
    r.days_worked_milli = m.days_worked_milli;
    r.overtime_hours_milli = m.overtime_hours_milli;
    r.amount_due = m.amount_due;
    r.has_entry = true;
  }
  for (const p of payments) {
    const r = getRow(p.jalali_year, p.jalali_month);
    r.paid += p.paid || 0;
  }
  const summary = Array.from(byKey.values())
    .map((r) => ({ ...r, remaining: r.amount_due - r.paid }))
    .sort((a, b) => b.jalali_year - a.jalali_year || b.jalali_month - a.jalali_month);
  return json({ ok: true, employee, months: summary });
}

async function updateEmployeeHandler(request, env, id) {
  const existing = await db.getEmployee(env.DB, id);
  if (!existing) return fail("not_found", 404);
  const parsed = parseEmployeeBody(await readJson(request));
  if (parsed.error) return fail(parsed.error, 400);
  await db.updateEmployee(env.DB, id, { ...parsed.value, now: Date.now() });
  return json({ ok: true, employee: await db.getEmployee(env.DB, id) });
}

async function activeEmployeeHandler(request, env, id) {
  const existing = await db.getEmployee(env.DB, id);
  if (!existing) return fail("not_found", 404);
  const body = await readJson(request);
  if (!body || typeof body.active !== "boolean") return fail("bad_request", 400);
  await db.setEmployeeActive(env.DB, id, body.active, Date.now());
  return json({ ok: true });
}

async function payrollOverviewHandler(env, url) {
  const ym = parseYearMonth(url.searchParams.get("year"), url.searchParams.get("month"));
  if (!ym) return fail("invalid_date", 400);

  const { employees, months, payments, allDue, allPaid } = await db.getPayrollOverview(env.DB, ym.year, ym.month);
  const monthMap = new Map(months.map((m) => [m.employee_id, m]));
  const paidMap = new Map(payments.map((p) => [p.employee_id, p.paid || 0]));
  const allDueMap = new Map(allDue.map((d) => [d.employee_id, d.total_due || 0]));
  const allPaidMap = new Map(allPaid.map((p) => [p.employee_id, p.total_paid || 0]));

  const rows = [];
  let totalDue = 0;
  let totalPaid = 0;
  let allRemainingTotal = 0;
  for (const emp of employees) {
    const m = monthMap.get(emp.id);
    const paid = paidMap.get(emp.id) || 0;
    const empAllRemaining = (allDueMap.get(emp.id) || 0) - (allPaidMap.get(emp.id) || 0);
    if (!emp.active && !m && paid === 0 && empAllRemaining === 0) continue;
    const due = m ? m.amount_due : 0;
    const remaining = due - paid;
    totalDue += due;
    totalPaid += paid;
    allRemainingTotal += empAllRemaining;
    rows.push({
      employee_id: emp.id,
      name: emp.name,
      phone: emp.phone,
      contract_type: emp.contract_type,
      base_rate: emp.base_rate,
      overtime_rate: emp.overtime_rate,
      monthly_bonus: emp.monthly_bonus || 0,
      active: emp.active,
      has_entry: !!m,
      days_worked_milli: m ? m.days_worked_milli : 0,
      overtime_hours_milli: m ? m.overtime_hours_milli : 0,
      production_count_milli: m ? (m.production_count_milli || 0) : 0,
      amount_due: due,
      paid,
      remaining,
      total_remaining: empAllRemaining,
    });
  }

  return json({
    ok: true,
    year: ym.year,
    month: ym.month,
    rows,
    totals: {
      due: totalDue,
      paid: totalPaid,
      remaining: totalDue - totalPaid,
      all_remaining: allRemainingTotal,
    },
  });
}

async function payrollMonthGetHandler(env, url) {
  const employeeId = Number(url.searchParams.get("employeeId"));
  const ym = parseYearMonth(url.searchParams.get("year"), url.searchParams.get("month"));
  if (!Number.isInteger(employeeId) || employeeId <= 0) return fail("invalid_employee", 400);
  if (!ym) return fail("invalid_date", 400);

  const employee = await db.getEmployee(env.DB, employeeId);
  if (!employee) return fail("not_found", 404);

  const [{ entry, payments }, history] = await Promise.all([
    db.getPayrollMonthDetail(env.DB, employeeId, ym.year, ym.month),
    db.getEmployeeHistory(env.DB, employeeId),
  ]);
  const paid = payments.filter((p) => p.status === "active").reduce((s, p) => s + p.amount, 0);
  const due = entry ? entry.amount_due : 0;
  const allDue = history.months.reduce((s, m) => s + m.amount_due, 0);
  const allPaid = history.payments.reduce((s, p) => s + (p.paid || 0), 0);

  return json({
    ok: true,
    employee,
    year: ym.year,
    month: ym.month,
    entry: entry || null,
    payments,
    totals: { due, paid, remaining: due - paid, total_remaining: allDue - allPaid },
  });
}

async function payrollMonthSaveHandler(request, env) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  const employeeId = Number(body.employeeId);
  const ym = parseYearMonth(body.year, body.month);
  if (!Number.isInteger(employeeId) || employeeId <= 0) return fail("invalid_employee", 400);
  if (!ym) return fail("invalid_date", 400);

  const employee = await db.getEmployee(env.DB, employeeId);
  if (!employee) return fail("not_found", 404);

  const daysWorkedMilli = employee.contract_type === "daily" ? body.daysWorkedMilli : 0;
  const overtimeHoursMilli = body.overtimeHoursMilli === undefined ? 0 : body.overtimeHoursMilli;
  const productionCountMilli = body.productionCountMilli === undefined ? 0 : body.productionCountMilli;
  if (!Number.isInteger(daysWorkedMilli) || daysWorkedMilli < 0 || daysWorkedMilli > MAX_DAYS_MILLI) {
    return fail("invalid_qty", 400);
  }
  if (!Number.isInteger(overtimeHoursMilli) || overtimeHoursMilli < 0 || overtimeHoursMilli > MAX_OVERTIME_MILLI) {
    return fail("invalid_qty", 400);
  }
  if (!Number.isInteger(productionCountMilli) || productionCountMilli < 0 || productionCountMilli > MAX_PRODUCTION_MILLI) {
    return fail("invalid_qty", 400);
  }

  const note = normalizeText(body.note || "");
  if (note.length > 500) return fail("invalid_note", 400);

  if (await db.isFiscalYearClosed(env.DB, ym.year)) return fail("fiscal_year_closed", 400);

  const existing = await db.getPayrollMonth(env.DB, employeeId, ym.year, ym.month);
  const useExistingRates = existing && body.refreshRates !== true;
  const baseRate = useExistingRates ? existing.base_rate_snapshot : employee.base_rate;
  const overtimeRate = useExistingRates ? existing.overtime_rate_snapshot : employee.overtime_rate;
  const bonus = useExistingRates ? (existing.monthly_bonus_snapshot || 0) : (employee.monthly_bonus || 0);

  const amountDue = computePayrollDue(
    employee.contract_type,
    baseRate,
    overtimeRate,
    daysWorkedMilli,
    overtimeHoursMilli,
    bonus
  );
  if (amountDue > MAX_AMOUNT) return fail("amount_too_large", 400);

  await db.upsertPayrollMonth(env.DB, {
    employeeId,
    year: ym.year,
    month: ym.month,
    daysWorkedMilli,
    overtimeHoursMilli,
    baseRateSnapshot: baseRate,
    overtimeRateSnapshot: overtimeRate,
    monthlyBonusSnapshot: bonus,
    productionCountMilli,
    amountDue,
    note,
    now: Date.now(),
  });

  return json({ ok: true, amount_due: amountDue });
}

async function createPayrollPaymentHandler(request, env) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  const employeeId = Number(body.employeeId);
  const ym = parseYearMonth(body.year, body.month);
  if (!Number.isInteger(employeeId) || employeeId <= 0) return fail("invalid_employee", 400);
  if (!ym) return fail("invalid_date", 400);

  const employee = await db.getEmployee(env.DB, employeeId);
  if (!employee || !employee.active) return fail("invalid_employee", 400);

  const amount = parseMoney(body.amount);
  if (amount === null || amount <= 0 || amount > MAX_AMOUNT) return fail("invalid_amount", 400);

  const method = String(body.method || "");
  if (!METHODS.includes(method)) return fail("invalid_method", 400);

  const date = String(body.date || "").trim();
  const payFiscalYear = fiscalYearOfIso(date);
  if (!payFiscalYear) return fail("invalid_date", 400);
  const gy = Number(date.slice(0, 4));
  if (gy < 2000 || gy > 2100) return fail("invalid_date", 400);
  if (await db.isFiscalYearClosed(env.DB, ym.year) || await db.isFiscalYearClosed(env.DB, payFiscalYear)) {
    return fail("fiscal_year_closed", 400);
  }

  const note = normalizeText(body.note || "");
  if (note.length > 500) return fail("invalid_note", 400);

  const id = await db.insertPayrollPayment(env.DB, {
    employeeId,
    year: ym.year,
    month: ym.month,
    amount,
    date,
    method,
    note,
    now: Date.now(),
  });
  return json({ ok: true, id });
}

async function voidPayrollPaymentHandler(env, id) {
  const p = await db.getPayrollPayment(env.DB, id);
  if (!p) return fail("not_found", 404);
  if (p.status === "void") return fail("already_void", 409);
  await db.voidPayrollPayment(env.DB, id, Date.now());
  return json({ ok: true });
}

export async function handleEmployees(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/employees") {
    if (method === "GET") return await listEmployeesHandler(env, url);
    if (method === "POST") return await createEmployeeHandler(request, env);
    return fail("method_not_allowed", 405);
  }
  const m = path.match(/^\/api\/employees\/(\d+)(\/active)?$/);
  if (m) {
    const id = Number(m[1]);
    if (m[2]) {
      if (method === "POST") return await activeEmployeeHandler(request, env, id);
      return fail("method_not_allowed", 405);
    }
    if (method === "GET") return await readEmployeeHandler(env, id);
    if (method === "PUT") return await updateEmployeeHandler(request, env, id);
    return fail("method_not_allowed", 405);
  }

  if (path === "/api/payroll") {
    if (method === "GET") return await payrollOverviewHandler(env, url);
    return fail("method_not_allowed", 405);
  }
  if (path === "/api/payroll/month") {
    if (method === "GET") return await payrollMonthGetHandler(env, url);
    if (method === "PUT") return await payrollMonthSaveHandler(request, env);
    return fail("method_not_allowed", 405);
  }
  if (path === "/api/payroll/payments") {
    if (method === "POST") return await createPayrollPaymentHandler(request, env);
    return fail("method_not_allowed", 405);
  }
  const pm = path.match(/^\/api\/payroll\/payments\/(\d+)\/void$/);
  if (pm) {
    if (method === "POST") return await voidPayrollPaymentHandler(env, Number(pm[1]));
    return fail("method_not_allowed", 405);
  }

  return null;
}
