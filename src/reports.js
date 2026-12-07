// src/reports.js
// API handler for Phase 7 reports and statistics. Read-only. No SQL here (see db.js).
// Uses SQL-aggregated daily/party summaries from db.getReportData() to keep CPU & memory tiny.

import * as db from "./db.js";
import { json, fail } from "./http.js";
import { computeSaleSettlement } from "./accounts.js";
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

function tehranIsoFromMs(ms) {
  return new Date(ms + 3.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function buildYearlyMonthlySales(raw, fallbackYear) {
  const map = new Map();
  const ensureYear = (y) => {
    if (!map.has(y)) {
      map.set(y, Array.from({ length: 12 }, () => ({ gross: 0, returns: 0, net: 0 })));
    }
    return map.get(y);
  };

  for (const row of raw.saleDaily || []) {
    const jp = isoToJalaliParts(row.invoice_date);
    if (!jp) continue;
    const arr = ensureYear(jp[0]);
    arr[jp[1] - 1].gross += row.total || 0;
  }
  for (const row of raw.returnDaily || []) {
    const jp = isoToJalaliParts(row.return_date);
    if (!jp) continue;
    const arr = ensureYear(jp[0]);
    arr[jp[1] - 1].returns += row.total || 0;
  }
  for (const [, arr] of map) {
    for (const m of arr) m.net = m.gross - m.returns;
  }
  for (const a of raw.archives || []) {
    const arr = ensureYear(a.jalali_year);
    const cell = arr[a.jalali_month - 1];
    if (cell && cell.gross === 0 && cell.returns === 0 && (a.net_sales !== 0 || a.gross_sales !== 0)) {
      cell.gross = a.gross_sales || 0;
      cell.returns = a.returns_total || 0;
      cell.net = a.net_sales || 0;
    }
  }

  const years = Array.from(map.keys())
    .filter((y) => map.get(y).some((m) => m.net !== 0 || m.gross !== 0 || m.returns !== 0))
    .sort((a, b) => a - b);
  if (years.length === 0 && fallbackYear) {
    ensureYear(fallbackYear);
    years.push(fallbackYear);
  }

  const series = {};
  for (const y of years) {
    series[String(y)] = map.get(y).map((m) => m.net);
  }
  return { years, series };
}

export async function handleReports(request, env, url) {
  const isMain = url.pathname === "/api/reports";
  const isCustList = url.pathname === "/api/reports/customers";
  const isProdList = url.pathname === "/api/reports/products";
  const isYearlySales = url.pathname === "/api/reports/yearly-sales";
  const custMatch = url.pathname.match(/^\/api\/reports\/customers\/(\d+)$/);
  if (!isMain && !isCustList && !isProdList && !isYearlySales && !custMatch) return null;
  if (request.method !== "GET") return fail("method_not_allowed", 405);

  const nowParts = isoToJalaliParts(tehranIsoFromMs(Date.now())) || [1405, 1, 1];
  const year = url.searchParams.has("year") ? Number(url.searchParams.get("year")) : nowParts[0];
  const month = url.searchParams.has("month") ? Number(url.searchParams.get("month")) : 0;

  if (!Number.isInteger(year) || year < 1350 || year > 1550) return fail("invalid_date", 400);
  if (!Number.isInteger(month) || month < 0 || month > 12) return fail("invalid_date", 400);

  const yearStartIso = jalaliToIso(year, 1, 1);
  const yearEndIso = jalaliToIso(year, 12, jalaliMonthLength(year, 12));
  const startIso = month === 0 ? yearStartIso : jalaliToIso(year, month, 1);
  const endIso = month === 0 ? yearEndIso : jalaliToIso(year, month, jalaliMonthLength(year, month));
  const startMs = tehranDayMs(startIso, false);
  const endMs = tehranDayMs(endIso, true);

  if (isYearlySales) {
    const raw = await db.getMultiYearMonthlySales(env.DB);
    return json({ ok: true, currentYear: nowParts[0], ...buildYearlyMonthlySales(raw, nowParts[0]) });
  }

  if (isCustList) {
    const raw = await db.getCustomerSalesRanking(env.DB, { startIso, endIso });
    const retMap = new Map(raw.returns.map((r) => [r.party_id, r.returns_total || 0]));
    let customers = raw.sales
      .map((s) => {
        const ret = retMap.get(s.party_id) || 0;
        return {
          party_id: s.party_id,
          name: s.party_name,
          invoice_count: s.invoice_count,
          gross_sales: s.sales_total || 0,
          returns_total: ret,
          net_sales: (s.sales_total || 0) - ret,
        };
      })
      .filter((c) => c.net_sales > 0)
      .sort((a, b) => b.net_sales - a.net_sales);
    if (customers.length === 0) {
      const arch = await db.getArchivedMonthsForYear(env.DB, year);
      const map = new Map();
      for (const a of arch) {
        if (month !== 0 && a.jalali_month !== month) continue;
        try {
          for (const c of JSON.parse(a.top_customers_json || "[]")) {
            const key = c.party_id || c.name;
            const prev = map.get(key) || { party_id: c.party_id || 0, name: c.name, invoice_count: 0, gross_sales: 0, returns_total: 0, net_sales: 0 };
            prev.net_sales += c.net_sales || 0;
            map.set(key, prev);
          }
        } catch {}
      }
      customers = Array.from(map.values()).filter((c) => c.net_sales > 0).sort((a, b) => b.net_sales - a.net_sales);
    }
    return json({ ok: true, year, month, customers });
  }

  if (isProdList) {
    let products = await db.getTopProductsReport(env.DB, { startIso, endIso });
    if (products.length === 0) {
      const arch = await db.getArchivedMonthsForYear(env.DB, year);
      const map = new Map();
      for (const a of arch) {
        if (month !== 0 && a.jalali_month !== month) continue;
        try {
          for (const p of JSON.parse(a.top_products_json || "[]")) {
            const k = `${p.product_name}\0${p.variant_name || ""}\0${p.unit || ""}`;
            const prev = map.get(k) || { product_name: p.product_name, variant_name: p.variant_name || "", unit: p.unit || "عدد", qty_milli: 0, amount_total: 0, invoice_count: 0 };
            prev.qty_milli += p.qty_milli || 0;
            prev.amount_total += p.amount_total || 0;
            map.set(k, prev);
          }
        } catch {}
      }
      products = Array.from(map.values()).sort((a, b) => b.amount_total - a.amount_total);
    }
    return json({ ok: true, year, month, products });
  }

  if (custMatch) {
    const partyId = Number(custMatch[1]);
    const party = await db.getParty(env.DB, partyId);
    if (!party) return fail("not_found", 404);
    const products = await db.getCustomerTopProducts(env.DB, partyId, { startIso, endIso });
    return json({
      ok: true,
      year,
      month,
      party: { id: party.id, name: party.name },
      products,
    });
  }

  if (url.searchParams.get("lite") === "1") {
    const lite = await db.getHomeReportData(env.DB, { year, month, startIso, endIso });
    let grossSales = 0;
    let purchasesTotal = 0;
    for (const row of lite.invoiceTotals) {
      if (row.type === "sale") grossSales = row.total || 0;
      else if (row.type === "purchase") purchasesTotal = row.total || 0;
    }
    const netSales = grossSales - (lite.returnsTotal || 0);
    const expensesTotal = purchasesTotal + (lite.salariesTotal || 0) + (lite.generalExpensesTotal || 0);
    let unpaidSalesCount = lite.walkInUnpaidCount || 0;
    if (lite.debtorPartyIds && lite.debtorPartyIds.length > 0) {
      const ledgerByParty = await db.getLedgerDataForParties(env.DB, lite.debtorPartyIds);
      for (const [, v] of ledgerByParty) {
        const st = computeSaleSettlement(v.party, v.data);
        for (const inv of v.data.invoices) {
          if (inv.type === "sale" && inv.total > 0 && !st.settled.has(inv.id)) {
            unpaidSalesCount++;
          }
        }
      }
    }
    return json({
      ok: true,
      year,
      month,
      summary: {
        grossSales,
        returnsTotal: lite.returnsTotal || 0,
        netSales,
        purchasesTotal,
        salariesTotal: lite.salariesTotal || 0,
        generalExpensesTotal: lite.generalExpensesTotal || 0,
        expensesTotal,
        approxProfit: netSales - expensesTotal,
      },
      pending: {
        unpaidSales: unpaidSalesCount,
        unshippedSales: lite.unshippedSalesCount || 0,
        negStock: lite.negStockCount || 0,
      },
    });
  }

  const [data, archivedMonths, yearlyRaw] = await Promise.all([
    db.getReportData(env.DB, {
      year,
      yearStartIso,
      yearEndIso,
      startIso,
      endIso,
      startMs,
      endMs,
    }),
    db.getArchivedMonthsForYear(env.DB, year),
    db.getMultiYearMonthlySales(env.DB),
  ]);

  const monthlySeries = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    netSales: 0,
    expenses: 0,
    profit: 0,
    employeeProductionMilli: 0,
  }));

  let grossSales = 0;
  let returnsTotal = 0;
  let purchasesTotal = 0;
  let salariesTotal = 0;
  let generalExpensesTotal = 0;

  for (const inv of data.invoiceDaily) {
    const jp = isoToJalaliParts(inv.invoice_date);
    if (!jp || jp[0] !== year) continue;
    const mIdx = jp[1] - 1;
    const inPeriod = month === 0 || jp[1] === month;
    if (inv.type === "sale") {
      monthlySeries[mIdx].netSales += inv.total;
      if (inPeriod) grossSales += inv.total;
    } else if (inv.type === "purchase") {
      monthlySeries[mIdx].expenses += inv.total;
      if (inPeriod) purchasesTotal += inv.total;
    }
  }

  for (const ret of data.returnDaily) {
    const jp = isoToJalaliParts(ret.return_date);
    if (!jp || jp[0] !== year) continue;
    const mIdx = jp[1] - 1;
    const inPeriod = month === 0 || jp[1] === month;
    monthlySeries[mIdx].netSales -= ret.total;
    if (inPeriod) returnsTotal += ret.total;
  }

  for (const exp of data.expenseDaily) {
    const jp = isoToJalaliParts(exp.expense_date);
    if (!jp || jp[0] !== year) continue;
    const mIdx = jp[1] - 1;
    const inPeriod = month === 0 || jp[1] === month;
    monthlySeries[mIdx].expenses += exp.total;
    if (inPeriod) generalExpensesTotal += exp.total;
  }

  let empProdTotalMilli = 0;
  const empProdMap = new Map();
  for (const pm of data.payrollMonths) {
    const mIdx = pm.jalali_month - 1;
    if (mIdx < 0 || mIdx >= 12) continue;
    monthlySeries[mIdx].expenses += pm.amount_due;
    monthlySeries[mIdx].employeeProductionMilli += pm.production_count_milli || 0;
    if (month === 0 || pm.jalali_month === month) {
      salariesTotal += pm.amount_due;
      const prod = pm.production_count_milli || 0;
      empProdTotalMilli += prod;
      if (!empProdMap.has(pm.employee_id)) {
        empProdMap.set(pm.employee_id, {
          employee_id: pm.employee_id,
          name: pm.employee_name,
          production_count_milli: 0,
          days_worked_milli: 0,
          overtime_hours_milli: 0,
          amount_due: 0,
        });
      }
      const row = empProdMap.get(pm.employee_id);
      row.production_count_milli += prod;
      row.days_worked_milli += pm.days_worked_milli || 0;
      row.overtime_hours_milli += pm.overtime_hours_milli || 0;
      row.amount_due += pm.amount_due || 0;
    }
  }

  for (const row of monthlySeries) {
    row.profit = row.netSales - row.expenses;
  }

  const employeeProduction = Array.from(empProdMap.values())
    .sort((a, b) => b.production_count_milli - a.production_count_milli);

  const netSales = grossSales - returnsTotal;
  const expensesTotal = purchasesTotal + salariesTotal + generalExpensesTotal;
  const approxProfit = netSales - expensesTotal;

  const customerNet = new Map();
  const partyNameById = new Map();
  for (const r of data.customerSales) {
    partyNameById.set(r.party_id, r.party_name);
    customerNet.set(r.party_id, (customerNet.get(r.party_id) || 0) + r.total);
  }
  for (const r of data.customerReturns) {
    customerNet.set(r.party_id, (customerNet.get(r.party_id) || 0) - r.total);
  }

  const topCustomers = Array.from(customerNet.entries())
    .filter(([, amt]) => amt > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([partyId, net]) => ({
      party_id: partyId,
      name: partyNameById.get(partyId) || "",
      net_sales: net,
    }));

  const prodQtyMilli = data.productionSummary ? data.productionSummary.qty_milli : 0;
  const prodApproxAmount = data.productionSummary ? Math.round(data.productionSummary.approx_amount) : 0;

  const lastPurchasePrice = new Map();
  for (const row of data.purchasePrices) {
    if (!lastPurchasePrice.has(row.variant_id)) {
      lastPurchasePrice.set(row.variant_id, row.unit_price);
    }
  }

  let rawApprox = 0;
  let finishedApprox = 0;
  const activeStock = [];
  for (const v of data.variantStock) {
    const qty = v.qty_milli || 0;
    if (v.kind === "raw") {
      const unitCost = lastPurchasePrice.has(v.variant_id)
        ? lastPurchasePrice.get(v.variant_id)
        : v.default_purchase_price;
      rawApprox += Math.round((qty * unitCost) / 1000);
    } else {
      finishedApprox += Math.round((qty * v.default_sale_price) / 1000);
    }
    if (v.product_active && v.variant_active) {
      activeStock.push({
        variant_id: v.variant_id,
        product_name: v.product_name,
        variant_name: v.variant_name,
        kind: v.kind,
        unit: v.unit,
        qty_milli: qty,
      });
    }
  }
  activeStock.sort((a, b) => a.qty_milli - b.qty_milli);

  // Merge archived months if live data has nothing for those months/period
  const archMatching = archivedMonths.filter((a) => month === 0 || a.jalali_month === month);
  for (const a of archivedMonths) {
    const row = monthlySeries[a.jalali_month - 1];
    if (row && row.netSales === 0 && row.expenses === 0 && (a.net_sales !== 0 || a.expenses_total !== 0)) {
      row.netSales = a.net_sales;
      row.expenses = a.expenses_total;
      row.profit = a.approx_profit;
      row.employeeProductionMilli = a.employee_production_milli || 0;
    }
  }
  let finalGrossSales = grossSales;
  let finalReturnsTotal = returnsTotal;
  let finalNetSales = netSales;
  let finalPurchasesTotal = purchasesTotal;
  let finalSalariesTotal = salariesTotal;
  let finalGeneralExpensesTotal = generalExpensesTotal;
  let finalExpensesTotal = expensesTotal;
  let finalApproxProfit = approxProfit;
  let finalReceivedPayments = data.receivedPaymentsTotal || 0;
  let finalEmpProdTotalMilli = empProdTotalMilli;
  let finalTopCustomers = topCustomers;
  let finalTopProducts = (data.topProducts || []).slice(0, 5);

  const hasLiveSummary =
    grossSales !== 0 || returnsTotal !== 0 || purchasesTotal !== 0 ||
    salariesTotal !== 0 || generalExpensesTotal !== 0 || finalReceivedPayments !== 0;

  if (!hasLiveSummary && archMatching.length > 0) {
    finalGrossSales = 0; finalReturnsTotal = 0; finalNetSales = 0;
    finalPurchasesTotal = 0; finalSalariesTotal = 0; finalGeneralExpensesTotal = 0;
    finalExpensesTotal = 0; finalApproxProfit = 0; finalReceivedPayments = 0;
    finalEmpProdTotalMilli = 0;
    const custMap = new Map();
    const prodMap = new Map();
    for (const a of archMatching) {
      finalGrossSales += a.gross_sales || 0;
      finalReturnsTotal += a.returns_total || 0;
      finalNetSales += a.net_sales || 0;
      finalPurchasesTotal += a.purchases_total || 0;
      finalSalariesTotal += a.salaries_total || 0;
      finalGeneralExpensesTotal += a.general_expenses_total || 0;
      finalExpensesTotal += a.expenses_total || 0;
      finalApproxProfit += a.approx_profit || 0;
      finalReceivedPayments += a.received_payments_total || 0;
      finalEmpProdTotalMilli += a.employee_production_milli || 0;
      try {
        for (const c of JSON.parse(a.top_customers_json || "[]")) {
          const k = c.party_id || c.name;
          const prev = custMap.get(k) || { party_id: c.party_id || 0, name: c.name, net_sales: 0 };
          prev.net_sales += c.net_sales || 0;
          custMap.set(k, prev);
        }
      } catch {}
      try {
        for (const p of JSON.parse(a.top_products_json || "[]")) {
          const k = `${p.product_name}\0${p.variant_name || ""}\0${p.unit || ""}`;
          const prev = prodMap.get(k) || { product_name: p.product_name, variant_name: p.variant_name || "", unit: p.unit || "عدد", qty_milli: 0, amount_total: 0 };
          prev.qty_milli += p.qty_milli || 0;
          prev.amount_total += p.amount_total || 0;
          prodMap.set(k, prev);
        }
      } catch {}
    }
    finalTopCustomers = Array.from(custMap.values()).filter((c) => c.net_sales > 0).sort((a, b) => b.net_sales - a.net_sales).slice(0, 5);
    finalTopProducts = Array.from(prodMap.values()).sort((a, b) => b.amount_total - a.amount_total).slice(0, 5);
  }

  return json({
    ok: true,
    year,
    month,
    summary: {
      grossSales: finalGrossSales,
      returnsTotal: finalReturnsTotal,
      netSales: finalNetSales,
      purchasesTotal: finalPurchasesTotal,
      salariesTotal: finalSalariesTotal,
      generalExpensesTotal: finalGeneralExpensesTotal,
      expensesTotal: finalExpensesTotal,
      approxProfit: finalApproxProfit,
      newCustomersCount: data.newCustomersCount,
      receivedPaymentsTotal: finalReceivedPayments,
      production: { qtyMilli: prodQtyMilli, approxAmount: prodApproxAmount },
      employeeProductionTotalMilli: finalEmpProdTotalMilli,
    },
    monthlySeries,
    yearlyMonthlySales: buildYearlyMonthlySales(yearlyRaw, year),
    employeeProduction,
    topCustomers: finalTopCustomers,
    topProducts: finalTopProducts,
    stockValue: {
      rawApprox,
      finishedApprox,
      totalApprox: rawApprox + finishedApprox,
    },
    lowestStock: activeStock.slice(0, 8),
  });
}
