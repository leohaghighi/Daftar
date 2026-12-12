// src/products.js
// API handlers for products, variants, price history and bulk sale price updates. No SQL here (see db.js).
//
// Routes (all require login):
//   GET  /api/products?q=&kind=&archived=1   list
//   POST /api/products                       create
//   POST /api/products/bulk-price            bulk update sale prices for finished products
//   GET  /api/products/:id                   read one (includes price_history)
//   PUT  /api/products/:id                   update
//   POST /api/products/:id/active            archive / restore  { active: true|false }
//
// Variants: every product has at least one variant. If a product has no real (named)
// active variants, it has one default variant with an empty name.

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText, parseMoney, escapeLike, isUniqueError, todayTehranIso } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";
import { usdPriceInfo } from "./usd.js";

const KINDS = ["raw", "finished"];
const MAX_BULK_PRODUCTS = 500;


function shapeProduct(p, variants, priceHistory) {
  const out = {
    id: p.id,
    name: p.name,
    kind: p.kind,
    unit: p.unit,
    default_sale_price: p.default_sale_price,
    default_purchase_price: p.default_purchase_price,
    note: p.note,
    active: p.active,
    usd_price_cents: p.usd_price_cents,
    variants: variants.map((v) => ({ id: v.id, name: v.name, active: v.active })),
  };
  if (priceHistory !== undefined) out.price_history = priceHistory;
  return out;
}

function parseBody(body) {
  if (!body || typeof body !== "object") return { error: "bad_request" };

  const name = normalizeText(body.name);
  if (name.length < 1 || name.length > 100) return { error: "invalid_name" };
  if (!KINDS.includes(body.kind)) return { error: "invalid_kind" };

  const unit = normalizeText(body.unit || "عدد");
  if (unit.length < 1 || unit.length > 20) return { error: "invalid_unit" };

  // Finished products only have a sale price; raw materials only have a purchase price.
  const salePrice = body.kind === "finished" ? parseMoney(body.defaultSalePrice) : 0;
  const purchasePrice = body.kind === "raw" ? parseMoney(body.defaultPurchasePrice) : 0;
  if (salePrice === null || purchasePrice === null) return { error: "invalid_price" };

  const note = normalizeText(body.note || "");
  if (note.length > 500) return { error: "invalid_note" };

  // USD price in cents: undefined = keep the stored one, null = clear it. Finished products only.
  let usdPriceCents;
  if (body.usdPriceCents !== undefined) {
    if (body.kind !== "finished" || body.usdPriceCents === null) usdPriceCents = null;
    else if (Number.isInteger(body.usdPriceCents) && body.usdPriceCents > 0 && body.usdPriceCents <= 1e9) usdPriceCents = body.usdPriceCents;
    else return { error: "invalid_usd_price" };
  }

  const rawVariants = Array.isArray(body.variants) ? body.variants : [];
  if (rawVariants.length > 50) return { error: "too_many_variants" };
  const variants = [];
  for (const v of rawVariants) {
    if (!v || typeof v !== "object") return { error: "invalid_variant" };
    const vname = normalizeText(v.name);
    if (vname.length < 1 || vname.length > 60) return { error: "invalid_variant" };
    variants.push({
      id: Number.isInteger(v.id) ? v.id : null,
      name: vname,
      active: v.active !== false,
    });
  }

  return { value: { name, kind: body.kind, unit, salePrice, purchasePrice, note, usdPriceCents, variants } };
}

// Checks the variant list against what is already stored. No writes.
function planVariants(existing, payload) {
  const byId = new Map(existing.map((v) => [v.id, v]));
  for (const v of payload) {
    if (v.id !== null) {
      const e = byId.get(v.id);
      if (!e || e.name === "") return { error: "invalid_variant" };
    }
  }
  const final = new Map(); // key -> { name, active }
  for (const e of existing) {
    if (e.name !== "") final.set(e.id, { name: e.name, active: !!e.active });
  }
  payload.forEach((v, i) => {
    final.set(v.id !== null ? v.id : "new" + i, { name: v.name, active: v.active });
  });
  const names = Array.from(final.values()).map((v) => v.name);
  if (new Set(names).size !== names.length) return { error: "duplicate_variant" };
  const namedActive = Array.from(final.values()).filter((v) => v.active).length;
  return { namedActive };
}

// Writes the variant changes. Call planVariants first.
async function applyVariants(dbh, productId, existing, payload, namedActive, now) {
  for (const v of payload) {
    if (v.id !== null) await db.updateVariant(dbh, v.id, v.name, v.active);
    else await db.insertVariant(dbh, productId, v.name, v.active, now);
  }
  const defaultVariant = existing.find((e) => e.name === "");
  if (defaultVariant) {
    const shouldBeActive = namedActive === 0;
    if (!!defaultVariant.active !== shouldBeActive) {
      await db.setVariantActive(dbh, defaultVariant.id, shouldBeActive);
    }
  } else if (namedActive === 0) {
    await db.insertVariant(dbh, productId, "", true, now);
  }
}

async function loadFull(env, id) {
  const p = await db.getProduct(env.DB, id);
  if (!p) return null;
  const [variants, priceHistory] = await Promise.all([
    db.getVariantsOfProduct(env.DB, id),
    db.listPriceHistory(env.DB, id, 50),
  ]);
  const out = shapeProduct(p, variants, priceHistory);
  if (p.kind === "finished") out.usd = (await usdPriceInfo(env, [p])).get(p.id) || null;
  return out;
}

async function listHandler(env, url) {
  const q = escapeLike(normalizeText(url.searchParams.get("q") || ""));
  const kindParam = url.searchParams.get("kind") || "";
  const kind = KINDS.includes(kindParam) ? kindParam : "";
  const includeArchived = url.searchParams.get("archived") === "1";

  const products = await db.listProducts(env.DB, { q, kind, includeArchived });
  const variants = await db.listVariants(env.DB, includeArchived);
  const byProduct = new Map();
  for (const v of variants) {
    if (!byProduct.has(v.product_id)) byProduct.set(v.product_id, []);
    byProduct.get(v.product_id).push(v);
  }
  return json({
    ok: true,
    products: products.map((p) => shapeProduct(p, byProduct.get(p.id) || [])),
  });
}

async function createHandler(request, env) {
  const parsed = parseBody(await readJson(request));
  if (parsed.error) return fail(parsed.error, 400);
  const p = parsed.value;

  const plan = planVariants([], p.variants);
  if (plan.error) return fail(plan.error, 400);

  const now = Date.now();
  let productId;
  try {
    productId = await db.insertProduct(env.DB, { ...p, now });
  } catch (err) {
    if (isUniqueError(err)) return fail("duplicate_name", 409);
    throw err;
  }
  await applyVariants(env.DB, productId, [], p.variants, plan.namedActive, now);
  return json({ ok: true, product: await loadFull(env, productId) });
}

async function updateHandler(request, env, id) {
  const current = await db.getProduct(env.DB, id);
  if (!current) return fail("not_found", 404);

  const parsed = parseBody(await readJson(request));
  if (parsed.error) return fail(parsed.error, 400);
  const p = parsed.value;
  if (p.kind !== current.kind) return fail("kind_locked", 400);

  const existing = await db.getVariantsOfProduct(env.DB, id);
  const plan = planVariants(existing, p.variants);
  if (plan.error) return fail(plan.error, 400);

  // A variant that still has stock must not be deactivated (this also covers the default
  // variant, which becomes inactive when named variants are added).
  const finalActive = new Map(existing.map((e) => [e.id, !!e.active]));
  for (const v of p.variants) if (v.id !== null) finalActive.set(v.id, v.active);
  const defaultVariant = existing.find((e) => e.name === "");
  if (defaultVariant) finalActive.set(defaultVariant.id, plan.namedActive === 0);
  const deactivating = existing.filter((e) => e.active && finalActive.get(e.id) === false).map((e) => e.id);
  if ((await db.getNonZeroStockVariantIds(env.DB, deactivating)).length > 0) {
    return fail("stock_not_zero", 409);
  }

  const now = Date.now();
  try {
    const usdPriceCents = p.usdPriceCents === undefined ? current.usd_price_cents : p.usdPriceCents;
    await db.updateProduct(env.DB, id, { ...p, usdPriceCents, now });
  } catch (err) {
    if (isUniqueError(err)) return fail("duplicate_name", 409);
    throw err;
  }
  try {
    await applyVariants(env.DB, id, existing, p.variants, plan.namedActive, now);
  } catch (err) {
    if (isUniqueError(err)) return fail("duplicate_variant", 409);
    throw err;
  }

  if (p.kind === "finished" && p.salePrice !== current.default_sale_price) {
    await db.insertPriceHistory(env.DB, {
      productId: id,
      oldPrice: current.default_sale_price,
      newPrice: p.salePrice,
      changeDate: todayTehranIso(),
      note: "",
      batchId: null,
      now,
    });
  }

  return json({ ok: true, product: await loadFull(env, id) });
}

async function activeHandler(request, env, id) {
  const current = await db.getProduct(env.DB, id);
  if (!current) return fail("not_found", 404);
  const body = await readJson(request);
  if (!body || typeof body.active !== "boolean") return fail("bad_request", 400);
  if (!body.active && (await db.productHasStock(env.DB, id))) return fail("stock_not_zero", 409);
  await db.setProductActive(env.DB, id, body.active, Date.now());
  return json({ ok: true });
}

export function computeNewPrice(oldPrice, mode, value, roundTo) {
  let raw;
  if (mode === "percent") {
    const percentMilli = Math.round(value * 1000);
    const num = BigInt(oldPrice) * BigInt(100000 + percentMilli);
    raw = Number((num >= 0n ? num + 50000n : num - 50000n) / 100000n);
  } else {
    raw = oldPrice + value;
  }
  if (roundTo > 0) {
    return Math.floor((raw + Math.floor(roundTo / 2)) / roundTo) * roundTo;
  }
  return raw;
}

async function bulkPriceHandler(request, env) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  if (!Array.isArray(body.productIds) || body.productIds.length === 0) return fail("no_items", 400);
  const ids = Array.from(new Set(body.productIds)).filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0 || ids.length !== new Set(body.productIds).size) return fail("invalid_item", 400);
  if (ids.length > MAX_BULK_PRODUCTS) return fail("too_many_items", 400);

  const mode = body.mode;
  if (mode !== "percent" && mode !== "fixed") return fail("invalid_price_change", 400);

  const value = body.value;
  if (typeof value !== "number" || !Number.isFinite(value)) return fail("invalid_price_change", 400);
  if (mode === "percent") {
    const percentMilli = Math.round(value * 1000);
    if (percentMilli === 0 || percentMilli < -99000 || percentMilli > 1000000) {
      return fail("invalid_price_change", 400);
    }
  } else {
    if (!Number.isInteger(value) || value === 0 || Math.abs(value) > 1e12) {
      return fail("invalid_price_change", 400);
    }
  }

  const roundTo = body.roundTo === undefined || body.roundTo === null ? 0 : body.roundTo;
  if (!Number.isInteger(roundTo) || roundTo < 0 || roundTo > 1e9) {
    return fail("invalid_rounding", 400);
  }

  const date = body.date ? String(body.date).trim() : todayTehranIso();
  if (!fiscalYearOfIso(date)) return fail("invalid_date", 400);

  const note = normalizeText(body.note || "");
  if (note.length > 200) return fail("invalid_note", 400);

  const products = await db.getProductsByIds(env.DB, ids);
  if (products.length !== ids.length) return fail("invalid_item", 400);
  for (const p of products) {
    if (p.kind !== "finished") return fail("wrong_item_kind", 400);
  }

  const updates = [];
  for (const p of products) {
    const newPrice = computeNewPrice(p.default_sale_price, mode, value, roundTo);
    if (newPrice < 0 || newPrice > 1e12) return fail("invalid_price", 400);
    if (newPrice !== p.default_sale_price) {
      updates.push({ id: p.id, oldPrice: p.default_sale_price, newPrice });
    }
  }

  if (updates.length === 0) {
    return json({ ok: true, updatedCount: 0, batchId: null });
  }

  const batchId = crypto.randomUUID();
  await db.applyBulkPriceChange(env.DB, updates, date, note, batchId, Date.now());
  return json({ ok: true, updatedCount: updates.length, batchId });
}

// Returns a Response if the path belongs to products, otherwise null.
export async function handleProducts(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/products") {
    if (method === "GET") return await listHandler(env, url);
    if (method === "POST") return await createHandler(request, env);
    return fail("method_not_allowed", 405);
  }

  if (path === "/api/products/bulk-price") {
    if (method === "POST") return await bulkPriceHandler(request, env);
    return fail("method_not_allowed", 405);
  }

  const m = path.match(/^\/api\/products\/(\d+)(\/active)?$/);
  if (!m) return null;
  const id = Number(m[1]);

  if (m[2]) {
    if (method === "POST") return await activeHandler(request, env, id);
    return fail("method_not_allowed", 405);
  }
  if (method === "GET") {
    const full = await loadFull(env, id);
    return full ? json({ ok: true, product: full }) : fail("not_found", 404);
  }
  if (method === "PUT") return await updateHandler(request, env, id);
  return fail("method_not_allowed", 405);
}
