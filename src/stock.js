// src/stock.js
// API handlers for stock (current quantities, movement history, manual adjustment).
//
// Routes (all require login):
//   GET  /api/stock                        -> { ok, stock: [{ variant_id, qty_milli }] }
//        Variants that never had a movement are not listed (their stock is 0).
//   GET  /api/stock/:variantId             -> { ok, variant, qty_milli, movements: [...] }
//   POST /api/stock/:variantId/adjust      { newQtyMilli, date, note }
//        Manual correction ("تعدیل موجودی"): sets the stock to newQtyMilli by adding ONE
//        movement with reason 'adjustment' (the difference). Used for opening balances,
//        counting differences and finished goods that were not made through production yet.
//   POST /api/stock/increase               { items: [{ variantId, qtyMilli }], date, note }
//        Adds several positive stock movements atomically.

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";

const MAX_QTY_MILLI = 1e9; // 1,000,000 units

// Returns a Response if the path belongs to stock, otherwise null.
export async function handleStock(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/stock") {
    if (method !== "GET") return fail("method_not_allowed", 405);
    const rows = await db.getStockByVariant(env.DB);
    return json({ ok: true, stock: rows });
  }

  if (path === "/api/stock/increase") {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || !Array.isArray(body.items) ||
        body.items.length < 1 || body.items.length > 60) return fail("bad_request", 400);
    const date = typeof body.date === "string" ? body.date : "";
    if (fiscalYearOfIso(date) === null || Number(date.slice(0, 4)) < 2000 || Number(date.slice(0, 4)) > 2100) {
      return fail("invalid_date", 400);
    }
    const note = normalizeText(body.note || "");
    if (note.length > 200) return fail("invalid_note", 400);
    const items = [];
    const seen = new Set();
    for (const item of body.items) {
      if (!item || !Number.isInteger(item.variantId) || !Number.isInteger(item.qtyMilli) ||
          item.qtyMilli < 1 || item.qtyMilli > MAX_QTY_MILLI || seen.has(item.variantId)) {
        return fail("invalid_item", 400);
      }
      seen.add(item.variantId);
      items.push({ variantId: item.variantId, qtyMilli: item.qtyMilli });
    }
    const variants = await db.getVariantsForStockIncrease(env.DB, items.map((item) => item.variantId));
    if (variants.length !== items.length || variants.some((v) => !v.variant_active || !v.product_active)) {
      return fail("invalid_item", 400);
    }
    await db.insertStockIncreases(env.DB, items, date, note, Date.now());
    return json({ ok: true, count: items.length });
  }

  if (path === "/api/stock/adjust-bulk") {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const body = await readJson(request);
    if (!body || typeof body !== "object" || !Array.isArray(body.items) || body.items.length === 0) {
      return fail("no_items", 400);
    }
    if (body.items.length > 50) return fail("too_many_items", 400);
    const date = typeof body.date === "string" ? body.date : "";
    if (!isIsoDate(date)) return fail("invalid_date", 400);
    const note = normalizeText(body.note || "");
    if (note.length > 300) return fail("invalid_note", 400);

    const targets = [];
    const seen = new Set();
    for (const row of body.items) {
      if (!row || typeof row !== "object") return fail("invalid_item", 400);
      const variantId = Number(row.variantId);
      const newQtyMilli = parseQty(row.newQtyMilli);
      if (!Number.isInteger(variantId) || variantId <= 0 || seen.has(variantId)) return fail("invalid_item", 400);
      if (newQtyMilli === null) return fail("invalid_qty", 400);
      seen.add(variantId);
      targets.push({ variantId, newQtyMilli });
    }
    const currentRows = await db.getStocksForVariants(env.DB, targets.map((t) => t.variantId));
    if (currentRows.length !== targets.length) return fail("not_found", 404);
    const curMap = new Map(currentRows.map((r) => [r.variant_id, r.qty_milli]));
    const deltas = [];
    for (const t of targets) {
      const delta = t.newQtyMilli - (curMap.get(t.variantId) || 0);
      if (delta !== 0) deltas.push({ variantId: t.variantId, delta });
    }
    await db.insertBulkAdjustments(env.DB, deltas, date, note, Date.now());
    return json({ ok: true, changed: deltas.length });
  }

  const m = path.match(/^\/api\/stock\/(\d+)(\/adjust)?$/);
  if (!m) return null;
  const variantId = Number(m[1]);

  const info = await db.getVariantInfo(env.DB, variantId);
  if (!info) return fail("not_found", 404);

  if (!m[2]) {
    if (method !== "GET") return fail("method_not_allowed", 405);
    const [qty, movements] = await Promise.all([
      db.getVariantStock(env.DB, variantId),
      db.listMovements(env.DB, variantId, 100),
    ]);
    return json({ ok: true, variant: info, qty_milli: qty, movements });
  }

  if (method !== "POST") return fail("method_not_allowed", 405);
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  const target = body.newQtyMilli;
  if (!Number.isInteger(target) || target < 0 || target > MAX_QTY_MILLI) return fail("invalid_qty", 400);
  const date = typeof body.date === "string" ? body.date : "";
  if (fiscalYearOfIso(date) === null) return fail("invalid_date", 400);
  const gy = Number(date.slice(0, 4));
  if (gy < 2000 || gy > 2100) return fail("invalid_date", 400);
  const note = normalizeText(body.note || "");
  if (note.length > 200) return fail("invalid_note", 400);

  const current = await db.getVariantStock(env.DB, variantId);
  const delta = target - current;
  if (delta === 0) return fail("no_change", 400);
  await db.insertAdjustment(env.DB, variantId, delta, date, note, Date.now());
  return json({ ok: true, qty_milli: target });
}
