// src/expenses.js
// API handler for general workshop expenses (rent, utilities, packaging, shipping, etc.).
// Void-only (no edit/delete) to keep accounting history clean.

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText, parseMoney } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";

const CATEGORIES = ["general", "rent", "utilities", "shipping", "packaging", "repairs", "tools", "consumables"];
const METHODS = ["cash", "card", "other"];

function isIsoDate(text) {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(text + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export async function handleExpenses(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/expenses") {
    if (method === "GET") {
      const status = url.searchParams.get("status") || "all";
      const category = url.searchParams.get("category") || "";
      const limitParam = Number(url.searchParams.get("limit"));
      const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 100;
      const offsetParam = Number(url.searchParams.get("offset"));
      const offset = Number.isInteger(offsetParam) && offsetParam >= 0 ? offsetParam : 0;
      const rawRows = await db.listExpenses(env.DB, {
        status: ["active", "void", "all"].includes(status) ? status : "all",
        category: CATEGORIES.includes(category) ? category : "",
        limit: limit + 1,
        offset,
      });
      const hasMore = rawRows.length > limit;
      return json({ ok: true, hasMore, expenses: hasMore ? rawRows.slice(0, limit) : rawRows });
    }
    if (method === "POST") {
      const body = await readJson(request);
      if (!body) return fail("bad_request", 400);

      const title = normalizeText(body.title || "");
      if (!title || title.length > 120) return fail("invalid_title", 400);

      const category = CATEGORIES.includes(body.category) ? body.category : "general";
      const amount = parseMoney(body.amount);
      if (amount === null || amount <= 0) return fail("invalid_amount", 400);
      if (!isIsoDate(body.date)) return fail("invalid_date", 400);
      const expFiscalYear = fiscalYearOfIso(body.date);
      const gy = Number(body.date.slice(0, 4));
      if (!expFiscalYear || gy < 2000 || gy > 2100) return fail("invalid_date", 400);
      if (await db.isFiscalYearClosed(env.DB, expFiscalYear)) return fail("fiscal_year_closed", 400);
      const payMethod = METHODS.includes(body.method) ? body.method : "cash";
      const note = normalizeText(body.note || "");
      if (note.length > 500) return fail("invalid_note", 400);

      const now = Date.now();
      const id = await db.insertExpense(env.DB, {
        title,
        category,
        amount,
        date: body.date,
        method: payMethod,
        note,
        now,
      });
      return json({ ok: true, id }, 201);
    }
    return fail("method_not_allowed", 405);
  }

  let m = path.match(/^\/api\/expenses\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    if (method === "GET") {
      const expense = await db.getExpense(env.DB, id);
      if (!expense) return fail("not_found", 404);
      return json({ ok: true, expense });
    }
    if (method === "PUT") {
      const existing = await db.getExpense(env.DB, id);
      if (!existing) return fail("not_found", 404);
      if (existing.status === "void") return fail("already_void", 409);
      const body = await readJson(request);
      if (!body) return fail("bad_request", 400);
      const title = normalizeText(body.title || "");
      if (!title || title.length > 120) return fail("invalid_title", 400);
      const category = CATEGORIES.includes(body.category) ? body.category : existing.category;
      const note = normalizeText(body.note || "");
      if (note.length > 500) return fail("invalid_note", 400);
      await db.updateExpenseInfo(env.DB, id, { title, category, note });
      return json({ ok: true, expense: await db.getExpense(env.DB, id) });
    }
    return fail("method_not_allowed", 405);
  }

  m = path.match(/^\/api\/expenses\/(\d+)\/void$/);
  if (m) {
    if (method !== "POST") return fail("method_not_allowed", 405);
    const id = Number(m[1]);
    const existing = await db.getExpense(env.DB, id);
    if (!existing) return fail("not_found", 404);
    if (existing.status === "void") return fail("already_void", 409);
    await db.voidExpense(env.DB, id, Date.now());
    return json({ ok: true });
  }

  return null;
}
