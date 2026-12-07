// src/payments.js
// API handlers for payments: money RECEIVED from a person ("in") or PAID to a person ("out").
// No SQL here (see db.js).
//
// A payment belongs to a person and may optionally be linked to ONE invoice of that person
// (sale invoice <-> "in", purchase invoice <-> "out"). Payments are never edited or deleted:
// a wrong payment is VOIDED and then ignored in every balance.
//
// Routes (all require login):
//   GET  /api/payments?partyId=&direction=in|out&status=active|void&limit=   list
//   POST /api/payments { partyId, direction, amount, method, date, invoiceId?, note? }
//   GET  /api/payments/:id
//   POST /api/payments/:id/void

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText, parseMoney } from "./util.js";
import { fiscalYearOfIso } from "../public/js/jalali.js";

const DIRECTIONS = ["in", "out"];
const METHODS = ["cash", "card", "other"]; // cheques come in a later phase
const INVOICE_TYPE_FOR_DIRECTION = { in: "sale", out: "purchase" };
const MAX_AMOUNT = 1e13;

function shape(y) {
  return {
    id: y.id,
    party_id: y.party_id,
    party_name: y.party_name,
    direction: y.direction,
    amount: y.amount,
    method: y.method,
    payment_date: y.payment_date,
    invoice_id: y.invoice_id,
    invoice_type: y.invoice_type,
    invoice_fiscal_year: y.invoice_fiscal_year,
    invoice_number: y.invoice_number,
    note: y.note,
    status: y.status,
    voided_at: y.voided_at,
  };
}

async function createHandler(request, env) {
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  if (!DIRECTIONS.includes(body.direction)) return fail("invalid_direction", 400);
  if (!METHODS.includes(body.method)) return fail("invalid_method", 400);
  if (!Number.isInteger(body.partyId)) return fail("party_required", 400);

  const amount = parseMoney(body.amount);
  if (amount === null || amount < 1 || amount > MAX_AMOUNT) return fail("invalid_amount", 400);

  const date = typeof body.date === "string" ? body.date : "";
  const fiscalYear = fiscalYearOfIso(date);
  if (fiscalYear === null) return fail("invalid_date", 400);
  const gy = Number(date.slice(0, 4));
  if (gy < 2000 || gy > 2100) return fail("invalid_date", 400);
  if (await db.isFiscalYearClosed(env.DB, fiscalYear)) return fail("fiscal_year_closed", 400);

  const note = normalizeText(body.note || "");
  if (note.length > 500) return fail("invalid_note", 400);

  const party = await db.getParty(env.DB, body.partyId);
  if (!party || !party.active) return fail("invalid_party", 400);

  let invoiceId = null;
  if (body.invoiceId !== undefined && body.invoiceId !== null) {
    if (!Number.isInteger(body.invoiceId)) return fail("invalid_invoice", 400);
    const inv = await db.getInvoice(env.DB, body.invoiceId);
    if (
      !inv || inv.status !== "active" || inv.party_id !== party.id ||
      inv.type !== INVOICE_TYPE_FOR_DIRECTION[body.direction]
    ) {
      return fail("invalid_invoice", 400);
    }
    invoiceId = inv.id;
  }

  const id = await db.insertPayment(env.DB, {
    partyId: party.id, direction: body.direction, amount, method: body.method,
    date, invoiceId, note, now: Date.now(),
  });
  return json({ ok: true, id });
}

async function listHandler(env, url) {
  const partyId = Number(url.searchParams.get("partyId"));
  const direction = url.searchParams.get("direction") || "";
  const status = url.searchParams.get("status") || "";
  const limitParam = Number(url.searchParams.get("limit"));
  const rows = await db.listPayments(env.DB, {
    partyId: Number.isInteger(partyId) && partyId > 0 ? partyId : null,
    direction: DIRECTIONS.includes(direction) ? direction : "",
    status: status === "active" || status === "void" ? status : "",
    limit: Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 300) : 100,
  });
  return json({ ok: true, payments: rows.map(shape) });
}

async function voidHandler(env, id) {
  const y = await db.getPayment(env.DB, id);
  if (!y) return fail("not_found", 404);
  if (y.status !== "active") return fail("already_void", 409);
  await db.voidPayment(env.DB, id, Date.now());
  return json({ ok: true });
}

// Returns a Response if the path belongs to payments, otherwise null.
export async function handlePayments(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/payments") {
    if (method === "GET") return await listHandler(env, url);
    if (method === "POST") return await createHandler(request, env);
    return fail("method_not_allowed", 405);
  }

  const m = path.match(/^\/api\/payments\/(\d+)(\/void)?$/);
  if (!m) return null;
  const id = Number(m[1]);

  if (m[2]) {
    if (method === "POST") return await voidHandler(env, id);
    return fail("method_not_allowed", 405);
  }
  if (method === "GET") {
    const y = await db.getPayment(env.DB, id);
    return y ? json({ ok: true, payment: shape(y) }) : fail("not_found", 404);
  }
  return fail("method_not_allowed", 405);
}
