// src/fiscal.js
// Fiscal year closing ("بستن سال مالی") and importing historical monthly report
// archives from a backup JSON without modifying live transactions.
//
// Routes (all require login):
//   GET  /api/fiscal/preview?year=1404&roundThreshold=5000
//   POST /api/fiscal/close            { year, roundThreshold }
//   POST /api/fiscal/import-archives  { months: [...] }

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { jalaliToGregorian, jalaliMonthLength, isoToJalaliParts } from "../public/js/jalali.js";

function pad(n, len = 2) {
  return String(n).padStart(len, "0");
}

function jalaliToIso(jy, jm, jd) {
  const [gy, gm, gd] = jalaliToGregorian(jy, jm, jd);
  return gy + "-" + pad(gm) + "-" + pad(gd);
}

function tehranDayMs(iso, endOfDay) {
  const base = Date.parse(iso + "T00:00:00Z") - 3.5 * 3600 * 1000;
  return endOfDay ? base + 24 * 3600 * 1000 - 1 : base;
}

function intOr(v, def = 0) {
  return Number.isSafeInteger(v) ? v : def;
}

async function buildYearMonthlyRows(database, year) {
  const yearStartIso = jalaliToIso(year, 1, 1);
  const yearEndIso = jalaliToIso(year, 12, jalaliMonthLength(year, 12));
  const [invRes, retRes, expRes, pmRes] = await database.batch([
    database
      .prepare(
        "SELECT type, invoice_date, SUM(total) AS total FROM invoices " +
          "WHERE status = 'active' AND invoice_date >= ? AND invoice_date <= ? GROUP BY type, invoice_date"
      )
      .bind(yearStartIso, yearEndIso),
    database
      .prepare(
        "SELECT return_date, SUM(total) AS total FROM returns " +
          "WHERE status = 'active' AND return_date >= ? AND return_date <= ? GROUP BY return_date"
      )
      .bind(yearStartIso, yearEndIso),
    database
      .prepare(
        "SELECT expense_date, SUM(amount) AS total FROM expenses " +
          "WHERE status = 'active' AND expense_date >= ? AND expense_date <= ? GROUP BY expense_date"
      )
      .bind(yearStartIso, yearEndIso),
    database
      .prepare(
        "SELECT jalali_month, production_count_milli, amount_due FROM payroll_months WHERE jalali_year = ?"
      )
      .bind(year),
  ]);
  const data = {
    invoiceDaily: invRes.results,
    returnDaily: retRes.results,
    expenseDaily: expRes.results,
    payrollMonths: pmRes.results,
  };

  const months = Array.from({ length: 12 }, (_, idx) => ({
    jalali_year: year,
    jalali_month: idx + 1,
    gross_sales: 0,
    returns_total: 0,
    net_sales: 0,
    purchases_total: 0,
    salaries_total: 0,
    general_expenses_total: 0,
    expenses_total: 0,
    approx_profit: 0,
    received_payments_total: 0,
    production_qty_milli: 0,
    production_approx_amount: 0,
    employee_production_milli: 0,
    top_customers_json: "[]",
    top_products_json: "[]",
    source: "close",
  }));

  for (const inv of data.invoiceDaily) {
    const jp = isoToJalaliParts(inv.invoice_date);
    if (!jp || jp[0] !== year) continue;
    const m = months[jp[1] - 1];
    if (inv.type === "sale") m.gross_sales += inv.total || 0;
    else if (inv.type === "purchase") m.purchases_total += inv.total || 0;
  }
  for (const ret of data.returnDaily) {
    const jp = isoToJalaliParts(ret.return_date);
    if (!jp || jp[0] !== year) continue;
    months[jp[1] - 1].returns_total += ret.total || 0;
  }
  for (const exp of data.expenseDaily) {
    const jp = isoToJalaliParts(exp.expense_date);
    if (!jp || jp[0] !== year) continue;
    months[jp[1] - 1].general_expenses_total += exp.total || 0;
  }
  for (const pm of data.payrollMonths) {
    if (pm.jalali_month < 1 || pm.jalali_month > 12) continue;
    const m = months[pm.jalali_month - 1];
    m.salaries_total += pm.amount_due || 0;
    m.employee_production_milli += pm.production_count_milli || 0;
  }

  // Also fetch monthly received payments & top customers/products per month for the year
  const payRows = await database
    .prepare(
      "SELECT payment_date, SUM(amount) AS total FROM payments " +
        "WHERE direction = 'in' AND status = 'active' AND payment_date >= ? AND payment_date <= ? GROUP BY payment_date"
    )
    .bind(yearStartIso, yearEndIso)
    .all();
  for (const r of payRows.results) {
    const jp = isoToJalaliParts(r.payment_date);
    if (!jp || jp[0] !== year) continue;
    months[jp[1] - 1].received_payments_total += r.total || 0;
  }

  for (const m of months) {
    m.net_sales = m.gross_sales - m.returns_total;
    m.expenses_total = m.purchases_total + m.salaries_total + m.general_expenses_total;
    m.approx_profit = m.net_sales - m.expenses_total;
  }

  // Store year-level top customers & top products on month 12 (or only non-empty months)
  // Actually let's store per-month top customers & products? Even better: compute per-month from 2 tiny queries!
  const [custMonthRes, prodMonthRes] = await database.batch([
    database
      .prepare(
        "SELECT i.invoice_date, i.party_id, p.name AS party_name, SUM(i.total) AS total " +
          "FROM invoices i JOIN parties p ON p.id = i.party_id " +
          "WHERE i.type = 'sale' AND i.status = 'active' AND i.party_id IS NOT NULL " +
          "AND i.invoice_date >= ? AND i.invoice_date <= ? GROUP BY i.invoice_date, i.party_id"
      )
      .bind(yearStartIso, yearEndIso),
    database
      .prepare(
        "SELECT i.invoice_date, ii.product_name, ii.variant_name, ii.unit, " +
          "SUM(ii.qty_milli) AS qty_milli, SUM(ii.line_total) AS amount_total " +
          "FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id " +
          "WHERE i.type = 'sale' AND i.status = 'active' AND i.invoice_date >= ? AND i.invoice_date <= ? " +
          "GROUP BY i.invoice_date, ii.product_name, ii.variant_name, ii.unit"
      )
      .bind(yearStartIso, yearEndIso),
  ]);

  const custByMonth = Array.from({ length: 12 }, () => new Map());
  for (const r of custMonthRes.results) {
    const jp = isoToJalaliParts(r.invoice_date);
    if (!jp || jp[0] !== year) continue;
    const map = custByMonth[jp[1] - 1];
    const cur = map.get(r.party_id) || { party_id: r.party_id, name: r.party_name, net_sales: 0 };
    cur.net_sales += r.total || 0;
    map.set(r.party_id, cur);
  }

  const prodByMonth = Array.from({ length: 12 }, () => new Map());
  for (const r of prodMonthRes.results) {
    const jp = isoToJalaliParts(r.invoice_date);
    if (!jp || jp[0] !== year) continue;
    const map = prodByMonth[jp[1] - 1];
    const k = `${r.product_name}\0${r.variant_name}\0${r.unit}`;
    const cur = map.get(k) || {
      product_name: r.product_name,
      variant_name: r.variant_name,
      unit: r.unit,
      qty_milli: 0,
      amount_total: 0,
    };
    cur.qty_milli += r.qty_milli || 0;
    cur.amount_total += r.amount_total || 0;
    map.set(k, cur);
  }

  for (let i = 0; i < 12; i++) {
    const tc = Array.from(custByMonth[i].values()).sort((a, b) => b.net_sales - a.net_sales).slice(0, 15);
    const tp = Array.from(prodByMonth[i].values()).sort((a, b) => b.amount_total - a.amount_total).slice(0, 20);
    months[i].top_customers_json = JSON.stringify(tc);
    months[i].top_products_json = JSON.stringify(tp);
  }

  return months.filter(
    (m) =>
      m.gross_sales !== 0 ||
      m.returns_total !== 0 ||
      m.purchases_total !== 0 ||
      m.salaries_total !== 0 ||
      m.general_expenses_total !== 0 ||
      m.received_payments_total !== 0 ||
      m.employee_production_milli !== 0
  );
}

export async function handleFiscal(request, env, url) {
  const path = url.pathname;
  const method = request.method;
  if (!path.startsWith("/api/fiscal/")) return null;
  try {

  if (path === "/api/fiscal/preview") {
    if (method !== "GET") return fail("method_not_allowed", 405);
    const year = Number(url.searchParams.get("year"));
    const roundThreshold = Math.max(0, intOr(Number(url.searchParams.get("roundThreshold") || 0), 0));
    if (!Number.isInteger(year) || year < 1350 || year > 1550) return fail("invalid_date", 400);

    const yearEndIso = jalaliToIso(year, 12, jalaliMonthLength(year, 12));
    const snap = await db.getFiscalCloseSnapshot(env.DB, { year, yearEndIso });
    const roundedParties = [];
    let carriedPartiesCount = 0;
    for (const p of snap.partyBalances) {
      const bal = p.balance_end || 0;
      if (bal === 0) continue;
      if (roundThreshold > 0 && Math.abs(bal) <= roundThreshold) {
        roundedParties.push({ id: p.id, name: p.name, balance: bal });
      } else {
        carriedPartiesCount++;
      }
    }
    return json({
      ok: true,
      year,
      yearEndIso,
      counts: snap.counts,
      unshippedSales: snap.unshippedSales,
      carriedPartiesCount,
      roundedParties,
      stockVariantsCount: snap.variantStocks.length,
    });
  }

  if (path === "/api/fiscal/close") {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const body = await readJson(request);
    if (!body || typeof body !== "object") return fail("bad_request", 400);
    const year = Number(body.year);
    const roundThreshold = Math.max(0, intOr(Number(body.roundThreshold || 0), 0));
    if (!Number.isInteger(year) || year < 1350 || year > 1550) return fail("invalid_date", 400);

    const yearEndIso = jalaliToIso(year, 12, jalaliMonthLength(year, 12));
    const nextYearStartIso = jalaliToIso(year + 1, 1, 1);
    const now = Date.now();

    const archiveRows = await buildYearMonthlyRows(env.DB, year);
    if (archiveRows.length > 0) {
      await db.upsertMonthlyArchives(env.DB, archiveRows, now);
    }

    const snap = await db.getFiscalCloseSnapshot(env.DB, { year, yearEndIso });
    const partyUpdates = snap.partyBalances.map((p) => {
      const bal = p.balance_end || 0;
      const nextOpening = roundThreshold > 0 && Math.abs(bal) <= roundThreshold ? 0 : bal;
      return { id: p.id, opening_balance: nextOpening };
    });

    await db.applyFiscalYearClose(env.DB, {
      year,
      yearEndIso,
      nextYearStartIso,
      partyUpdates,
      stockOpenings: snap.variantStocks,
      now,
    });

    return json({
      ok: true,
      archivedMonths: archiveRows.length,
      deleted: snap.counts,
      roundedCount: snap.partyBalances.filter((p) => p.balance_end !== 0 && roundThreshold > 0 && Math.abs(p.balance_end) <= roundThreshold).length,
    });
  }

  if (path === "/api/fiscal/import-archives") {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const body = await readJson(request);
    if (!body || !Array.isArray(body.months) || body.months.length === 0) return fail("no_items", 400);
    if (body.months.length > 240) return fail("too_many_items", 400);

    const rows = [];
    for (const r of body.months) {
      if (!r || typeof r !== "object") continue;
      const jy = intOr(r.jalali_year, 0);
      const jm = intOr(r.jalali_month, 0);
      if (jy < 1350 || jy > 1550 || jm < 1 || jm > 12) continue;
      rows.push({
        jalali_year: jy,
        jalali_month: jm,
        gross_sales: intOr(r.gross_sales, 0),
        returns_total: intOr(r.returns_total, 0),
        net_sales: intOr(r.net_sales, 0),
        purchases_total: intOr(r.purchases_total, 0),
        salaries_total: intOr(r.salaries_total, 0),
        general_expenses_total: intOr(r.general_expenses_total, 0),
        expenses_total: intOr(r.expenses_total, 0),
        approx_profit: intOr(r.approx_profit, 0),
        received_payments_total: intOr(r.received_payments_total, 0),
        production_qty_milli: intOr(r.production_qty_milli, 0),
        production_approx_amount: intOr(r.production_approx_amount, 0),
        employee_production_milli: intOr(r.employee_production_milli, 0),
        top_customers_json: typeof r.top_customers_json === "string" ? r.top_customers_json.slice(0, 20000) : "[]",
        top_products_json: typeof r.top_products_json === "string" ? r.top_products_json.slice(0, 20000) : "[]",
        source: "backup",
      });
    }
    if (rows.length === 0) return fail("no_items", 400);
    await db.upsertMonthlyArchives(env.DB, rows, Date.now());
    return json({ ok: true, count: rows.length });
  }

  return null;
  } catch (err) {
    console.error("Fiscal error:", method, path, err);
    return json({ ok: false, error: "server_error", detail: String(err && err.message ? err.message : err) }, 500);
  }
}
