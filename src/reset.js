// src/reset.js
// API to erase data (for test data). Session required, explicit confirmation required.
//
//   POST /api/reset { mode: "transactions" | "data" | "all", confirm: true }
//     transactions: invoices, payments, debtors/creditors (opening balances), statements.
//                   People, products and manual stock stay.
//     data:         everything except the settings.
//     all:          everything including the settings.
//   The login account is never deleted. Take a backup first if you may need the data.

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";

const MODES = ["transactions", "data", "all"];

export async function handleReset(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const body = await readJson(request);
  if (!body || body.confirm !== true || !MODES.includes(body.mode)) return fail("bad_request", 400);
  try {
    await db.resetData(env.DB, body.mode);
  } catch (e) {
    // The batch is atomic: on any database error nothing was changed.
    return fail("reset_failed", 400);
  }
  return json({ ok: true });
}
