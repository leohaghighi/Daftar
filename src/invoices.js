// src/invoices.js
// API handlers for purchase and sale invoices. No SQL here (see db.js).
//
// Workshop rules: PURCHASE invoices may only contain raw materials (product kind "raw");
// SALE invoices may only contain finished products (kind "finished").
// Invoices are never deleted. A wrong invoice can be voided (stock is reversed). SALE invoices
// can also be edited while active: the stock is corrected with the difference only.
// Selling more than the stock is allowed (stock may go negative); the UI shows a warning.
// Sale invoices may use a PERCENT discount (discountPercentMilli, 12.5% = 12500); the server
// then computes the discount amount itself.
//
// Routes (all require login):
//   GET  /api/invoices?type=purchase|sale&status=active|void&limit=   list
//   POST /api/invoices                                                create
//   GET  /api/invoices/:id                                            read one (with lines)
//   PUT  /api/invoices/:id                                            edit (sale invoices only)
//   POST /api/invoices/:id/void                                       void

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText, parseMoney, todayTehranIso } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";
import { computeSaleSettlement } from "./accounts.js";

const TYPES = ["purchase", "sale"];
const KIND_FOR_TYPE = { purchase: "raw", sale: "finished" };
const STOCK_SIGN = { purchase: 1, sale: -1 };

const MAX_ITEMS = 60;
const MAX_QTY_MILLI = 1e9; // 1,000,000 units
const MAX_UNIT_PRICE = 1e10;
const MAX_AMOUNT = 1e13;

// Today's date in Iran (UTC+3:30, no daylight saving) as ISO text.

function lineTotalOf(qtyMilli, unitPrice) {
  // round(qty * price / 1000) using BigInt so large numbers stay exact
  return Number((BigInt(qtyMilli) * BigInt(unitPrice) + 500n) / 1000n);
}

// Percent discount: round(subtotal * milliPercent / 100000), exact with BigInt.
export function percentDiscountOf(subtotal, percentMilli) {
  return Number((BigInt(subtotal) * BigInt(percentMilli) + 50000n) / 100000n);
}

function shapeInvoice(inv, items) {
  const out = {
    id: inv.id,
    type: inv.type,
    fiscal_year: inv.fiscal_year,
    number: inv.number,
    party_id: inv.party_id,
    party_name: inv.party_name,
    party_phone: inv.party_phone,
    party_address: inv.party_address,
    party_national_id: inv.party_national_id,
    party_active: inv.party_active,
    invoice_date: inv.invoice_date,
    subtotal: inv.subtotal,
    discount: inv.discount,
    discount_percent_milli: inv.discount_percent_milli,
    vat_percent: inv.vat_percent,
    vat: inv.vat,
    total: inv.total,
    note: inv.note,
    private_note: inv.private_note || "",
    status: inv.status,
    voided_at: inv.voided_at,
    edited_at: inv.edited_at,
    show_balance: inv.show_balance,
    shipped: inv.shipped === 1,
  };
  if (items) out.items = items;
  return out;
}

function parseBody(body) {
  if (!body || typeof body !== "object") return { error: "bad_request" };
  if (!TYPES.includes(body.type)) return { error: "invalid_type" };

  const date = typeof body.date === "string" ? body.date : "";
  const fiscalYear = fiscalYearOfIso(date);
  if (fiscalYear === null) return { error: "invalid_date" };
  const gy = Number(date.slice(0, 4));
  if (gy < 2000 || gy > 2100) return { error: "invalid_date" };

  const partyId = Number.isInteger(body.partyId) ? body.partyId : null;
  if (body.type === "purchase" && partyId === null) return { error: "party_required" };

  if (!Array.isArray(body.items) || body.items.length < 1) return { error: "no_items" };
  if (body.items.length > MAX_ITEMS) return { error: "too_many_items" };
  const items = [];
  for (const it of body.items) {
    if (!it || typeof it !== "object") return { error: "invalid_item" };
    if (!Number.isInteger(it.variantId)) return { error: "invalid_item" };
    if (!Number.isInteger(it.qtyMilli) || it.qtyMilli < 1 || it.qtyMilli > MAX_QTY_MILLI) {
      return { error: "invalid_qty" };
    }
    const price = parseMoney(it.unitPrice);
    if (price === null || price > MAX_UNIT_PRICE) return { error: "invalid_price" };
    const itemDiscount = parseMoney(it.discount ?? 0);
    if (itemDiscount === null || itemDiscount > MAX_AMOUNT) return { error: "invalid_discount" };
    if (itemDiscount > 0 && body.type !== "sale") return { error: "invalid_discount" };
    let itemDiscountPercentMilli = null;
    if (it.discountPercentMilli !== undefined && it.discountPercentMilli !== null) {
      if (body.type !== "sale") return { error: "invalid_discount" };
      const pm = it.discountPercentMilli;
      if (!Number.isInteger(pm) || pm < 0 || pm > 100000) return { error: "invalid_discount" };
      itemDiscountPercentMilli = pm;
    }
    const itemNote = normalizeText(it.note || "");
    if (itemNote.length > 200) return { error: "invalid_note" };
    items.push({
      variantId: it.variantId,
      qtyMilli: it.qtyMilli,
      unitPrice: price,
      discount: itemDiscount,
      discountPercentMilli: itemDiscountPercentMilli,
      note: itemNote,
    });
  }

  const discount = parseMoney(body.discount);
  if (discount === null || discount > MAX_AMOUNT) return { error: "invalid_discount" };

  // Percent discount (sale invoices only), in thousandths of a percent: 0 .. 100000.
  let discountPercentMilli = null;
  if (body.discountPercentMilli !== undefined && body.discountPercentMilli !== null) {
    if (body.type !== "sale") return { error: "invalid_discount" };
    const pm = body.discountPercentMilli;
    if (!Number.isInteger(pm) || pm < 0 || pm > 100000) return { error: "invalid_discount" };
    discountPercentMilli = pm;
  }

  const vatPercent = body.vatPercent === undefined || body.vatPercent === null ? 0 : body.vatPercent;
  if (!Number.isInteger(vatPercent) || vatPercent < 0 || vatPercent > 100) return { error: "invalid_vat" };

  const note = normalizeText(body.note || "");
  if (note.length > 500) return { error: "invalid_note" };

  const privateNote = normalizeText(body.privateNote || "");
  if (privateNote.length > 500) return { error: "invalid_note" };

  // Print the person's balance on the invoice? Sale invoices only; default yes.
  const showBalance = body.type === "sale" && body.showBalance !== false ? 1 : 0;

  return {
    value: { type: body.type, date, fiscalYear, partyId, items, discount, discountPercentMilli, vatPercent, note, privateNote, showBalance },
  };
}

// Validates party and lines against the database and computes all amounts.
// "existing" is null when creating; when editing it is { partyId, variantIds: Set } of the
// invoice as stored, so an archived party/variant that is ALREADY on the invoice may stay.
// Returns { error } or { header, lines } (header has the amounts, without number/now).
async function buildInvoice(env, p, existing) {
  // Party: required for purchases (must be a supplier), optional for sales (must be a customer).
  if (p.partyId !== null) {
    const party = await db.getParty(env.DB, p.partyId);
    const keepsOldParty = existing && existing.partyId === p.partyId;
    if (!party || (!party.active && !keepsOldParty)) return { error: "invalid_party" };
    if (p.type === "purchase" && !party.is_supplier) return { error: "invalid_party" };
    if (p.type === "sale" && !party.is_customer) return { error: "invalid_party" };
  }

  // Lines: each variant must exist, be active (unless already on this invoice), and belong
  // to a product of the right kind.
  const uniqueIds = Array.from(new Set(p.items.map((it) => it.variantId)));
  const rows = await db.getVariantsForInvoice(env.DB, uniqueIds);
  const byId = new Map(rows.map((r) => [r.variant_id, r]));
  const lines = [];
  let subtotal = 0;
  for (const it of p.items) {
    const r = byId.get(it.variantId);
    if (!r) return { error: "invalid_item" };
    const wasOnInvoice = existing && existing.variantIds.has(it.variantId);
    if (!wasOnInvoice && (!r.variant_active || !r.product_active)) return { error: "invalid_item" };
    if (r.kind !== KIND_FOR_TYPE[p.type]) return { error: "wrong_item_kind" };
    const gross = lineTotalOf(it.qtyMilli, it.unitPrice);
    if (gross > MAX_AMOUNT) return { error: "amount_too_large" };
    let itemDiscount = it.discount;
    if (it.discountPercentMilli !== null) itemDiscount = percentDiscountOf(gross, it.discountPercentMilli);
    if (itemDiscount > gross) return { error: "invalid_discount" };
    const lineTotal = gross - itemDiscount;
    subtotal += lineTotal;
    lines.push({
      variantId: it.variantId,
      productName: r.product_name,
      variantName: r.variant_name,
      unit: r.unit,
      qtyMilli: it.qtyMilli,
      unitPrice: it.unitPrice,
      discount: itemDiscount,
      discountPercentMilli: it.discountPercentMilli,
      lineTotal,
      note: it.note,
    });
  }
  if (subtotal > MAX_AMOUNT) return { error: "amount_too_large" };

  let discount = p.discount;
  if (p.discountPercentMilli !== null) discount = percentDiscountOf(subtotal, p.discountPercentMilli);
  if (discount > subtotal) return { error: "invalid_discount" };
  const taxable = subtotal - discount;
  const vat = Math.round((taxable * p.vatPercent) / 100);
  const total = taxable + vat;

  return {
    header: {
      partyId: p.partyId, date: p.date, subtotal, discount,
      discountPercentMilli: p.discountPercentMilli, vatPercent: p.vatPercent, vat, total, note: p.note,
      privateNote: p.privateNote, showBalance: p.showBalance,
    },
    lines,
  };
}

async function createHandler(request, env) {
  const parsed = parseBody(await readJson(request));
  if (parsed.error) return fail(parsed.error, 400);
  const p = parsed.value;
  if (await db.isFiscalYearClosed(env.DB, p.fiscalYear)) return fail("fiscal_year_closed", 400);

  const built = await buildInvoice(env, p, null);
  if (built.error) return fail(built.error, 400);

  const now = Date.now();
  const number = await db.nextInvoiceNumber(env.DB, p.type, p.fiscalYear);
  const id = await db.createInvoice(
    env.DB,
    { ...built.header, type: p.type, fiscalYear: p.fiscalYear, number, now },
    built.lines,
    STOCK_SIGN[p.type]
  );
  return json({ ok: true, id });
}

// Edit an ACTIVE SALE invoice. Number and fiscal year stay the same. Stock is corrected with
// the difference between the old lines and the new lines (one 'edit_sale' movement per
// changed variant), in the same atomic batch as the invoice update.
async function updateHandler(request, env, id) {
  const inv = await db.getInvoice(env.DB, id);
  if (!inv) return fail("not_found", 404);
  if (inv.status !== "active") return fail("already_void", 409);
  if (inv.type !== "sale") return fail("edit_not_allowed", 400);

  const parsed = parseBody(await readJson(request));
  if (parsed.error) return fail(parsed.error, 400);
  const p = parsed.value;
  if (p.type !== inv.type) return fail("invalid_type", 400);
  if (p.fiscalYear !== inv.fiscal_year) return fail("fiscal_year_changed", 400);
  if (await db.isFiscalYearClosed(env.DB, p.fiscalYear)) return fail("fiscal_year_closed", 400);

  const oldItems = await db.getInvoiceItems(env.DB, id);
  const existing = {
    partyId: inv.party_id,
    variantIds: new Set(oldItems.map((it) => it.variant_id)),
  };
  const built = await buildInvoice(env, p, existing);
  if (built.error) return fail(built.error, 400);

  // Stock correction per variant: old quantity goes back, new quantity goes out.
  const delta = new Map();
  for (const it of oldItems) delta.set(it.variant_id, (delta.get(it.variant_id) || 0) + it.qty_milli);
  for (const l of built.lines) delta.set(l.variantId, (delta.get(l.variantId) || 0) - l.qtyMilli);
  const stockDeltas = [];
  for (const [variantId, qtyMilli] of delta) {
    if (qtyMilli !== 0) stockDeltas.push({ variantId, qtyMilli });
  }

  await db.updateInvoice(
    env.DB, id, { ...built.header, now: Date.now() }, built.lines, stockDeltas, todayTehranIso()
  );
  return json({ ok: true, id });
}

async function listHandler(env, url) {
  const typeParam = url.searchParams.get("type") || "";
  const statusParam = url.searchParams.get("status") || "";
  const yearParam = Number(url.searchParams.get("year"));
  const fiscalYear = Number.isInteger(yearParam) && yearParam >= 1300 && yearParam <= 1600 ? yearParam : null;
  const limitParam = Number(url.searchParams.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 100;
  const offsetParam = Number(url.searchParams.get("offset"));
  const offset = Number.isInteger(offsetParam) && offsetParam >= 0 ? offsetParam : 0;
  const type = TYPES.includes(typeParam) ? typeParam : "";
  const [rawRows, years] = await Promise.all([
    db.listInvoices(env.DB, {
      type,
      status: statusParam === "active" || statusParam === "void" ? statusParam : "",
      fiscalYear,
      limit: limit + 1,
      offset,
    }),
    db.listInvoiceYears(env.DB, type),
  ]);
  const hasMore = rawRows.length > limit;
  const rows = hasMore ? rawRows.slice(0, limit) : rawRows;
  const partyIds = Array.from(
    new Set(rows.filter((r) => r.type === "sale" && r.status === "active" && r.party_id).map((r) => r.party_id))
  );
  // FIFO settlement across active sale invoices per party (see accounts.js).
  const settlementByParty = new Map();
  if (partyIds.length > 0) {
    const ledgerByParty = await db.getLedgerDataForParties(env.DB, partyIds);
    for (const [partyId, v] of ledgerByParty) {
      settlementByParty.set(partyId, computeSaleSettlement(v.party, v.data));
    }
  }
  return json({
    ok: true,
    hasMore,
    years,
    invoices: rows.map((r) => {
      const out = shapeInvoice(r);
      const st = r.status === "active" ? settlementByParty.get(r.party_id) : null;
      out.paid = st && st.effectivePaidById.has(r.id) ? st.effectivePaidById.get(r.id) : r.paid;
      out.settled = r.status === "active" && !!st?.settled.has(r.id);
      return out;
    }),
  });
}

async function readHandler(env, id) {
  const inv = await db.getInvoice(env.DB, id);
  if (!inv) return fail("not_found", 404);
  const items = await db.getInvoiceItems(env.DB, id);
  const out = shapeInvoice(inv, items);
  out.paid = await db.getInvoicePaid(env.DB, id); // active payments linked to this invoice
  out.settled = false;
  // Balance before/after this invoice, ordered by document date then registration time (matches statement).
  if (inv.type === "sale" && inv.party_id && inv.status === "active") {
    const before = await db.getBalanceBeforeInvoice(env.DB, inv);
    out.balance_info = { before, after: before + inv.total };
  }
  if (inv.status === "active" && inv.type === "sale" && inv.party_id) {
    const party = await db.getParty(env.DB, inv.party_id);
    const st = computeSaleSettlement(party, await db.getLedgerData(env.DB, inv.party_id));
    if (st.effectivePaidById.has(id)) out.paid = Math.max(out.paid, st.effectivePaidById.get(id));
    out.settled = st.settled.has(id);
  }
  return json({ ok: true, invoice: out });
}

async function voidHandler(env, id) {
  const inv = await db.getInvoice(env.DB, id);
  if (!inv) return fail("not_found", 404);
  if (inv.status !== "active") return fail("already_void", 409);
  await db.voidInvoice(env.DB, inv, todayTehranIso(), Date.now());
  return json({ ok: true });
}

// Returns a Response if the path belongs to invoices, otherwise null.
export async function handleInvoices(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/invoices") {
    if (method === "GET") return await listHandler(env, url);
    if (method === "POST") return await createHandler(request, env);
    return fail("method_not_allowed", 405);
  }

  if (path === "/api/invoices/ship-all") {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const count = await db.markAllSaleInvoicesShipped(env.DB);
    return json({ ok: true, count });
  }

  const m = path.match(/^\/api\/invoices\/(\d+)(\/void|\/ship)?$/);
  if (!m) return null;
  const id = Number(m[1]);

  if (m[2] === "/void") {
    if (method === "POST") return await voidHandler(env, id);
    return fail("method_not_allowed", 405);
  }
  if (m[2] === "/ship") {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const inv = await db.getInvoice(env.DB, id);
    if (!inv) return fail("not_found", 404);
    if (inv.type !== "sale" || inv.status !== "active") return fail("bad_request", 400);
    const body = await readJson(request);
    if (!body || typeof body.shipped !== "boolean") return fail("bad_request", 400);
    await db.setInvoiceShipped(env.DB, id, body.shipped);
    return json({ ok: true, shipped: body.shipped });
  }
  if (method === "GET") return await readHandler(env, id);
  if (method === "PUT") return await updateHandler(request, env, id);
  return fail("method_not_allowed", 405);
}
