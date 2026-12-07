// src/data-manage.js
// Bulk archive, unarchive, void (expenses), permanent cascading delete, and
// selective backup import for parties, products, employees, and expenses.
//
// Routes (all require login):
//   POST /api/data-manage/archive    { kind: "parties"|"products"|"employees", ids: number[] }
//   POST /api/data-manage/unarchive  { kind: "parties"|"products"|"employees", ids: number[] }
//   POST /api/data-manage/void       { kind: "expenses", ids: number[] }
//   POST /api/data-manage/delete     { kind: "parties"|"products"|"employees"|"expenses", ids: number[] }
//   POST /api/data-manage/import     { parties?: [...], products?: [...], variants?: [...], employees?: [...] }

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText } from "./util.js";

const ARCHIVABLE_KINDS = ["parties", "products", "employees"];
const DELETABLE_KINDS = ["parties", "products", "employees", "expenses"];
const MAX_IDS = 500;
const MAX_IMPORT = 2000;

function parseBody(body, allowedKinds) {
  if (!body || typeof body !== "object") return { error: "bad_request" };
  if (!allowedKinds.includes(body.kind)) return { error: "bad_request" };
  if (!Array.isArray(body.ids) || body.ids.length === 0) return { error: "no_items" };
  const ids = Array.from(new Set(body.ids)).filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0 || ids.length !== new Set(body.ids).size) return { error: "invalid_item" };
  if (ids.length > MAX_IDS) return { error: "too_many_items" };
  return { value: { kind: body.kind, ids } };
}

function intOr(v, def = 0) {
  return Number.isSafeInteger(v) ? v : def;
}

function parseImportBody(body) {
  if (!body || typeof body !== "object") return { error: "bad_request" };

  const rawParties = Array.isArray(body.parties) ? body.parties : [];
  const rawProducts = Array.isArray(body.products) ? body.products : [];
  const rawVariants = Array.isArray(body.variants) ? body.variants : [];
  const rawEmployees = Array.isArray(body.employees) ? body.employees : [];

  if (
    rawParties.length > MAX_IMPORT ||
    rawProducts.length > MAX_IMPORT ||
    rawVariants.length > MAX_IMPORT * 5 ||
    rawEmployees.length > MAX_IMPORT
  ) {
    return { error: "too_many_items" };
  }

  const parties = [];
  for (const r of rawParties) {
    if (!r || typeof r !== "object") continue;
    const name = normalizeText(r.name);
    if (!name || name.length > 100) continue;
    parties.push({
      name,
      is_customer: r.is_customer ? 1 : 0,
      is_supplier: r.is_supplier ? 1 : 0,
      phone: normalizeText(r.phone || "").slice(0, 30),
      national_id: normalizeText(r.national_id || "").slice(0, 20),
      address: normalizeText(r.address || "").slice(0, 300),
      note: normalizeText(r.note || "").slice(0, 500),
      active: r.active === 0 ? 0 : 1,
      opening_balance: intOr(r.opening_balance, 0),
    });
  }

  const products = [];
  const oldProductIds = new Set();
  for (const r of rawProducts) {
    if (!r || typeof r !== "object") continue;
    const name = normalizeText(r.name);
    const kind = r.kind === "raw" || r.kind === "finished" ? r.kind : null;
    if (!name || name.length > 100 || !kind) continue;
    const oldId = Number.isInteger(r.id) ? r.id : null;
    if (oldId !== null) oldProductIds.add(oldId);
    products.push({
      oldId,
      name,
      kind,
      unit: normalizeText(r.unit || "عدد").slice(0, 20) || "عدد",
      default_sale_price: Math.max(0, intOr(r.default_sale_price, 0)),
      default_purchase_price: Math.max(0, intOr(r.default_purchase_price, 0)),
      note: normalizeText(r.note || "").slice(0, 500),
      active: r.active === 0 ? 0 : 1,
    });
  }

  const variants = [];
  for (const v of rawVariants) {
    if (!v || typeof v !== "object") continue;
    if (!oldProductIds.has(v.product_id)) continue;
    const name = normalizeText(v.name || "").slice(0, 60);
    variants.push({
      oldProductId: v.product_id,
      name,
      active: v.active === 0 ? 0 : 1,
    });
  }

  const employees = [];
  for (const r of rawEmployees) {
    if (!r || typeof r !== "object") continue;
    const name = normalizeText(r.name);
    if (!name || name.length > 100) continue;
    employees.push({
      name,
      phone: normalizeText(r.phone || "").slice(0, 30),
      contract_type: r.contract_type === "monthly" ? "monthly" : "daily",
      base_rate: Math.max(0, intOr(r.base_rate, 0)),
      overtime_rate: Math.max(0, intOr(r.overtime_rate, 0)),
      monthly_bonus: Math.max(0, intOr(r.monthly_bonus, 0)),
      note: normalizeText(r.note || "").slice(0, 500),
      active: r.active === 0 ? 0 : 1,
    });
  }

  if (parties.length === 0 && products.length === 0 && employees.length === 0) {
    return { error: "no_items" };
  }
  return { value: { parties, products, variants, employees } };
}

export async function handleDataManage(request, env, url) {
  if (!url.pathname.startsWith("/api/data-manage/")) return null;
  if (request.method !== "POST") return fail("method_not_allowed", 405);

  const raw = await readJson(request);

  if (url.pathname === "/api/data-manage/import") {
    const parsed = parseImportBody(raw);
    if (parsed.error) return fail(parsed.error, 400);
    const result = await db.importBackupEntities(env.DB, parsed.value, Date.now());
    return json({ ok: true, ...result });
  }

  if (url.pathname === "/api/data-manage/archive") {
    const parsed = parseBody(raw, ARCHIVABLE_KINDS);
    if (parsed.error) return fail(parsed.error, 400);
    await db.bulkArchiveEntities(env.DB, parsed.value.kind, parsed.value.ids, Date.now());
    return json({ ok: true, count: parsed.value.ids.length });
  }

  if (url.pathname === "/api/data-manage/unarchive") {
    const parsed = parseBody(raw, ARCHIVABLE_KINDS);
    if (parsed.error) return fail(parsed.error, 400);
    await db.bulkUnarchiveEntities(env.DB, parsed.value.kind, parsed.value.ids, Date.now());
    return json({ ok: true, count: parsed.value.ids.length });
  }

  if (url.pathname === "/api/data-manage/void") {
    const parsed = parseBody(raw, ["expenses"]);
    if (parsed.error) return fail(parsed.error, 400);
    await db.bulkVoidExpenses(env.DB, parsed.value.ids, Date.now());
    return json({ ok: true, count: parsed.value.ids.length });
  }

  if (url.pathname === "/api/data-manage/delete") {
    const parsed = parseBody(raw, DELETABLE_KINDS);
    if (parsed.error) return fail(parsed.error, 400);
    await db.bulkDeleteEntities(env.DB, parsed.value.kind, parsed.value.ids);
    return json({ ok: true, count: parsed.value.ids.length });
  }

  return null;
}
