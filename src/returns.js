// src/returns.js
// API handlers for sales returns (customers only). No SQL here (see db.js).
//
// Returns are a separate document type from sale invoices:
//   - Sequential numbering per Jalali fiscal year (1405-001, ...).
//   - Healthy lines return to stock (+qty_milli, reason 'return') and credit the customer.
//   - Damaged lines do NOT return to stock; creditCustomer (default false) controls whether
//     the line reduces the customer's balance.
//   - Void-only (no direct edit); UI supports "void and re-create".
//
// Routes (all require login):
//   GET  /api/returns?status=active|void&limit=         list
//   GET  /api/returns/customer-history?partyId=         per-variant sold/returned/last effective price
//   POST /api/returns                                   create
//   GET  /api/returns/:id                               read one (with lines)
//   POST /api/returns/:id/void                          void

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText, parseMoney, todayTehranIso } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";

const MAX_ITEMS = 60;
const MAX_QTY_MILLI = 1e9;
const MAX_UNIT_PRICE = 1e10;
const MAX_AMOUNT = 1e13;


export function lineTotalOf(qtyMilli, unitPrice) {
  return Number((BigInt(qtyMilli) * BigInt(unitPrice) + 500n) / 1000n);
}

// Effective unit price from a sale invoice after proportional discount and proportional VAT.
export function effectiveUnitPrice(unitPrice, subtotal, discount, vatPercent) {
  if (!subtotal || subtotal <= 0) return unitPrice;
  const afterDiscount = Math.max(0, subtotal - (discount || 0));
  const num = BigInt(unitPrice) * BigInt(afterDiscount) * BigInt(100 + (vatPercent || 0));
  const den = BigInt(subtotal) * 100n;
  return Number((num + den / 2n) / den);
}

export function computeCustomerHistory(saleRows, returnedRows) {
  const returnedByVariant = new Map();
  for (const r of returnedRows) {
    returnedByVariant.set(r.variant_id, r.returned_qty_milli || 0);
  }
  const byVariant = {};
  for (const row of saleRows) {
    const vid = row.variant_id;
    if (!byVariant[vid]) {
      byVariant[vid] = {
        soldQtyMilli: 0,
        returnedQtyMilli: returnedByVariant.get(vid) || 0,
        remainingQtyMilli: 0,
        lastEffectivePrice: effectiveUnitPrice(row.unit_price, row.subtotal, row.discount, row.vat_percent),
      };
    }
    byVariant[vid].soldQtyMilli += row.qty_milli;
  }
  for (const vid of Object.keys(byVariant)) {
    byVariant[vid].remainingQtyMilli = byVariant[vid].soldQtyMilli - byVariant[vid].returnedQtyMilli;
  }
  return byVariant;
}

function shapeReturn(ret, items) {
  return {
    id: ret.id,
    fiscal_year: ret.fiscal_year,
    number: ret.number,
    party_id: ret.party_id,
    party_name: ret.party_name,
    party_phone: ret.party_phone,
    party_address: ret.party_address,
    party_national_id: ret.party_national_id,
    party_active: ret.party_active,
    return_date: ret.return_date,
    total: ret.total,
    note: ret.note,
    private_note: ret.private_note || "",
    status: ret.status,
    voided_at: ret.voided_at,
    created_at: ret.created_at,
    ...(items ? { items } : {}),
  };
}

async function listHandler(env, url) {
  const sParam = url.searchParams.get("status") || "";
  const status = sParam === "active" || sParam === "void" ? sParam : "";
  const yearParam = Number(url.searchParams.get("year"));
  const fiscalYear = Number.isInteger(yearParam) && yearParam >= 1300 && yearParam <= 1600 ? yearParam : null;
  const limitRaw = Number(url.searchParams.get("limit") || 100);
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 200 ? limitRaw : 100;
  const offsetRaw = Number(url.searchParams.get("offset") || 0);
  const offset = Number.isInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;
  const [rawRows, years] = await Promise.all([
    db.listReturns(env.DB, { status, fiscalYear, limit: limit + 1, offset }),
    db.listReturnYears(env.DB),
  ]);
  const hasMore = rawRows.length > limit;
  const rows = hasMore ? rawRows.slice(0, limit) : rawRows;
  return json({ ok: true, hasMore, years, returns: rows.map((r) => shapeReturn(r)) });
}

async function customerHistoryHandler(env, url) {
  const partyId = Number(url.searchParams.get("partyId"));
  if (!Number.isInteger(partyId) || partyId <= 0) return fail("invalid_party", 400);
  const party = await db.getParty(env.DB, partyId);
  if (!party || !party.is_customer) return fail("invalid_party", 400);
  const { saleRows, returnedRows } = await db.getCustomerReturnHistory(env.DB, partyId);
  return json({ ok: true, history: computeCustomerHistory(saleRows, returnedRows) });
}

async function createHandler(request, env) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  const partyId = Number(body.partyId);
  if (!Number.isInteger(partyId) || partyId <= 0) return fail("party_required", 400);
  const party = await db.getParty(env.DB, partyId);
  if (!party || !party.active || !party.is_customer) return fail("invalid_party", 400);

  const date = String(body.date || "").trim();
  const fiscalYear = fiscalYearOfIso(date);
  if (!fiscalYear) return fail("invalid_date", 400);
  const gy = Number(date.slice(0, 4));
  if (gy < 2000 || gy > 2100) return fail("invalid_date", 400);
  if (await db.isFiscalYearClosed(env.DB, fiscalYear)) return fail("fiscal_year_closed", 400);

  const note = normalizeText(body.note || "");
  if (note.length > 500) return fail("invalid_note", 400);
  const privateNote = normalizeText(body.privateNote || "");
  if (privateNote.length > 500) return fail("invalid_note", 400);

  if (!Array.isArray(body.items) || body.items.length === 0) return fail("no_items", 400);
  if (body.items.length > MAX_ITEMS) return fail("too_many_items", 400);

  const rawItems = [];
  for (const it of body.items) {
    if (!it || typeof it !== "object") return fail("invalid_item", 400);
    const variantId = Number(it.variantId);
    const qtyMilli = it.qtyMilli;
    const unitPrice = parseMoney(it.unitPrice);
    const condition = it.condition;
    if (!Number.isInteger(variantId) || variantId <= 0) return fail("invalid_item", 400);
    if (!Number.isInteger(qtyMilli) || qtyMilli <= 0 || qtyMilli > MAX_QTY_MILLI) return fail("invalid_qty", 400);
    if (unitPrice === null || unitPrice > MAX_UNIT_PRICE) return fail("invalid_price", 400);
    if (condition !== "healthy" && condition !== "damaged") return fail("invalid_condition", 400);
    const creditCustomer = condition === "healthy" ? true : Boolean(it.creditCustomer);
    const itemNote = normalizeText(it.note || "");
    if (itemNote.length > 200) return fail("invalid_note", 400);
    rawItems.push({ variantId, qtyMilli, unitPrice, condition, creditCustomer, note: itemNote });
  }

  const uniqueIds = Array.from(new Set(rawItems.map((it) => it.variantId)));
  const dbVariants = await db.getVariantsForInvoice(env.DB, uniqueIds);
  const vMap = new Map(dbVariants.map((v) => [v.variant_id, v]));

  const items = [];
  let total = 0;
  for (const it of rawItems) {
    const v = vMap.get(it.variantId);
    if (!v || !v.variant_active || !v.product_active) return fail("invalid_item", 400);
    if (v.kind !== "finished") return fail("wrong_item_kind", 400);
    const lineTotal = it.creditCustomer ? lineTotalOf(it.qtyMilli, it.unitPrice) : 0;
    if (lineTotal > MAX_AMOUNT || total + lineTotal > MAX_AMOUNT) return fail("amount_too_large", 400);
    total += lineTotal;
    items.push({
      variantId: it.variantId,
      productName: v.product_name,
      variantName: v.variant_name,
      unit: v.unit,
      qtyMilli: it.qtyMilli,
      unitPrice: it.unitPrice,
      condition: it.condition,
      creditCustomer: it.creditCustomer ? 1 : 0,
      lineTotal,
      note: it.note,
    });
  }

  const number = await db.nextReturnNumber(env.DB, fiscalYear);
  const now = Date.now();
  const id = await db.createReturn(env.DB, { fiscalYear, number, partyId, date, total, note, privateNote, now }, items);
  return json({ ok: true, id, fiscal_year: fiscalYear, number });
}

async function readHandler(env, id) {
  const ret = await db.getReturn(env.DB, id);
  if (!ret) return fail("not_found", 404);
  const items = await db.getReturnItems(env.DB, id);
  return json({ ok: true, ret: shapeReturn(ret), items });
}

async function voidHandler(env, id) {
  const ret = await db.getReturn(env.DB, id);
  if (!ret) return fail("not_found", 404);
  if (ret.status === "void") return fail("already_void", 409);
  await db.voidReturn(env.DB, ret, todayTehranIso(), Date.now());
  return json({ ok: true });
}

export async function handleReturns(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/returns") {
    if (method === "GET") return await listHandler(env, url);
    if (method === "POST") return await createHandler(request, env);
    return fail("method_not_allowed", 405);
  }
  if (path === "/api/returns/customer-history") {
    if (method === "GET") return await customerHistoryHandler(env, url);
    return fail("method_not_allowed", 405);
  }

  const m = path.match(/^\/api\/returns\/(\d+)(\/void)?$/);
  if (!m) return null;
  const id = Number(m[1]);
  if (m[2]) {
    if (method === "POST") return await voidHandler(env, id);
    return fail("method_not_allowed", 405);
  }
  if (method === "GET") return await readHandler(env, id);
  return fail("method_not_allowed", 405);
}
