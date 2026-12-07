// src/accounts.js
// Balances and account statements ("صورت‌حساب") per person, plus unpaid employee salaries.
//
// Sign convention (balance of a person):
//   POSITIVE = he owes the workshop (debtor, "بدهکار")
//   NEGATIVE = the workshop owes him (creditor, "بستانکار")

import * as db from "./db.js";
import { json, fail } from "./http.js";

const KIND_ORDER = { invoice: 0, return: 1, payment: 2 };

// Computes FIFO (oldest-to-newest) effective paid amount for each active sale invoice.
// Linked payments apply to their target invoice first; unlinked credits (unlinked 'in'
// payments, returns, purchase invoices, negative opening balance) cover older debits
// (positive opening balance, 'out' payments) first and then sale invoices oldest-to-newest.
export function computeSaleSettlement(party, data) {
  const directPaid = new Map();
  let unlinkedIn = 0;
  let totalOut = 0;
  for (const y of data.payments) {
    if (y.direction === "out") {
      totalOut += y.amount;
    } else if (y.invoice_id !== null && y.invoice_id !== undefined) {
      directPaid.set(y.invoice_id, (directPaid.get(y.invoice_id) || 0) + y.amount);
    } else {
      unlinkedIn += y.amount;
    }
  }

  let returnsTotal = 0;
  for (const r of (data.returns || [])) returnsTotal += r.total;

  let purchasesTotal = 0;
  const sales = [];
  for (const i of data.invoices) {
    if (i.type === "purchase") purchasesTotal += i.total;
    else if (i.type === "sale") sales.push(i);
  }
  sales.sort((a, b) =>
    a.invoice_date < b.invoice_date ? -1 : a.invoice_date > b.invoice_date ? 1 :
    ((a.created_at || 0) - (b.created_at || 0)) || (a.id - b.id)
  );

  let directOverflow = 0;
  for (const inv of sales) {
    const dp = directPaid.get(inv.id) || 0;
    if (dp > inv.total) directOverflow += dp - inv.total;
  }

  const opening = party?.opening_balance || 0;
  let creditPool = unlinkedIn + directOverflow + returnsTotal + purchasesTotal + (opening < 0 ? -opening : 0);
  const priorDebits = totalOut + (opening > 0 ? opening : 0);
  let available = Math.max(0, creditPool - priorDebits);

  const effectivePaidById = new Map();
  const settled = new Set();
  for (const inv of sales) {
    const direct = Math.min(inv.total, directPaid.get(inv.id) || 0);
    const rem = Math.max(0, inv.total - direct);
    const fromPool = Math.min(rem, available);
    available -= fromPool;
    const eff = direct + fromPool;
    effectivePaidById.set(inv.id, eff);
    if (inv.total > 0 && eff >= inv.total) settled.add(inv.id);
    else if (inv.total === 0 && available > 0) settled.add(inv.id);
  }
  return { effectivePaidById, settled };
}

// Builds the statement. Same-day entries are ordered by registration time (created_at).
export function buildLedger(party, data) {
  const paidByInvoice = new Map();
  for (const y of data.payments) {
    if (y.invoice_id !== null && y.invoice_id !== undefined) {
      paidByInvoice.set(y.invoice_id, (paidByInvoice.get(y.invoice_id) || 0) + y.amount);
    }
  }
  const fifo = computeSaleSettlement(party, data);

  const entries = [];
  for (const i of data.invoices) {
    const isSale = i.type === "sale";
    const paid = isSale ? (fifo.effectivePaidById.get(i.id) || 0) : (paidByInvoice.get(i.id) || 0);
    entries.push({
      kind: "invoice", id: i.id, date: i.invoice_date, created_at: i.created_at || 0,
      type: i.type, fiscal_year: i.fiscal_year, number: i.number, total: i.total,
      paid,
      settled: isSale ? fifo.settled.has(i.id) : false,
      shipped: isSale ? !!i.shipped : false,
      debit: isSale ? i.total : 0, credit: isSale ? 0 : i.total,
    });
  }
  for (const r of (data.returns || [])) {
    entries.push({
      kind: "return", id: r.id, date: r.return_date, created_at: r.created_at || 0,
      fiscal_year: r.fiscal_year, number: r.number, total: r.total,
      debit: 0, credit: r.total,
    });
  }
  for (const y of data.payments) {
    const isOut = y.direction === "out";
    entries.push({
      kind: "payment", id: y.id, date: y.payment_date, created_at: y.created_at || 0,
      direction: y.direction, method: y.method, note: y.note,
      invoice_id: y.invoice_id,
      invoice_ref: y.invoice_id ? { type: y.invoice_type, fiscal_year: y.invoice_fiscal_year, number: y.invoice_number } : null,
      amount: y.amount,
      debit: isOut ? y.amount : 0, credit: isOut ? 0 : y.amount,
    });
  }
  entries.sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 :
    (a.created_at - b.created_at) || (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.id - b.id)
  );

  const opening = party.opening_balance || 0;
  let balance = opening;
  const out = [];
  if (opening !== 0) {
    out.push({
      kind: "opening", id: 0, date: null,
      debit: opening > 0 ? opening : 0, credit: opening < 0 ? -opening : 0, balance,
    });
  }
  for (const e of entries) {
    balance += e.debit - e.credit;
    e.balance = balance;
    out.push(e);
  }
  return { entries: out, balance };
}

export function settledSaleInvoiceIds(party, data) {
  return computeSaleSettlement(party, data).settled;
}

async function listHandler(env) {
  const [rows, empRows] = await Promise.all([
    db.listBalances(env.DB),
    db.getAllEmployeePayrollBalances(env.DB),
  ]);
  const accounts = [];
  let totalDebtors = 0;
  let totalCreditors = 0;
  for (const r of rows) {
    if (r.balance === 0) continue;
    accounts.push({
      id: r.id, name: r.name, phone: r.phone, is_customer: r.is_customer,
      is_supplier: r.is_supplier, active: r.active, balance: r.balance, last_activity: r.last_activity || "",
    });
    if (r.balance > 0) totalDebtors += r.balance;
    else totalCreditors += -r.balance;
  }

  const employeeAccounts = [];
  for (const e of empRows) {
    if (e.remaining === 0) continue;
    // remaining > 0 means workshop owes employee (creditor -> negative in party sign convention)
    const balance = -e.remaining;
    employeeAccounts.push({
      id: e.id, name: e.name, phone: e.phone, active: e.active, balance,
    });
    if (balance > 0) totalDebtors += balance;
    else totalCreditors += -balance;
  }

  return json({
    ok: true,
    accounts,
    employeeAccounts,
    totals: { debtors: totalDebtors, creditors: totalCreditors },
  });
}

async function readHandler(env, id) {
  const party = await db.getParty(env.DB, id);
  if (!party) return fail("not_found", 404);
  const data = await db.getLedgerData(env.DB, id);
  const ledger = buildLedger(party, data);
  return json({
    ok: true,
    party: {
      id: party.id, name: party.name, phone: party.phone, is_customer: party.is_customer,
      is_supplier: party.is_supplier, active: party.active, opening_balance: party.opening_balance,
    },
    balance: ledger.balance,
    entries: ledger.entries,
  });
}

export async function handleAccounts(request, env, url) {
  const path = url.pathname;
  if (request.method !== "GET") return fail("method_not_allowed", 405);
  if (path === "/api/accounts") return await listHandler(env);
  const m = path.match(/^\/api\/accounts\/(\d+)$/);
  if (!m) return null;
  return await readHandler(env, Number(m[1]));
}
