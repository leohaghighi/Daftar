// src/backup.js
// API for manual backup / restore (and the nightly backup job).
//
//   GET  /api/backup   -> the whole data set as JSON (a download). Allowed with the owner's session
//                         OR with the header "Authorization: Bearer <BACKUP_TOKEN>" (used by the
//                         nightly GitHub Action; this token can only READ the backup).
//   POST /api/restore  { confirm: true, backup: {...} }  -> REPLACES all data (session only).
//
// Backup file format (version 1):
//   { format: "ledger-backup", version: 1, exported_at: ISO text, tables: { products: [...], ... } }

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { sha256Hex, safeEqual } from "./auth.js";

const FORMAT = "ledger-backup";
const VERSION = 1;

// True when the request carries the correct backup token (BACKUP_TOKEN secret in Cloudflare).
export async function hasBackupToken(request, env) {
  if (!backupTokenConfigured(env)) return false;
  const header = request.headers.get("authorization") || "";
  const m = header.match(/^Bearer\s+(.+)$/);
  if (!m) return false;
  // Surrounding spaces/newlines (a common copy-paste slip) are ignored on both sides.
  return safeEqual(await sha256Hex(m[1].trim()), await sha256Hex(String(env.BACKUP_TOKEN).trim()));
}

// True when a BACKUP_TOKEN secret of a sane length exists (shown on /api/health; never the value).
export function backupTokenConfigured(env) {
  return !!env.BACKUP_TOKEN && String(env.BACKUP_TOKEN).trim().length >= 20;
}

export async function buildBackupPayload(env) {
  const tables = await db.exportAll(env.DB);
  try {
    await db.setSettings(env.DB, { last_backup_at: String(Date.now()) });
  } catch (err) {
    console.error("Failed to record last_backup_at:", err);
  }
  return { format: FORMAT, version: VERSION, exported_at: new Date().toISOString(), tables };
}

export async function handleBackupExport(env) {
  const body = await buildBackupPayload(env);
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// Backups made before Phase 3 have no "payments" table and lack the columns parties.opening_balance
// and invoices.show_balance. They stay valid: the missing parts are filled with their defaults
// (no payments, opening balance 0, balance shown on invoices). Changes the object in place.
function upgradeOldBackup(backup) {
  const t = backup && backup.tables;
  if (!t || typeof t !== "object") return;
  if (t.payments === undefined) t.payments = [];
  if (t.price_history === undefined) t.price_history = [];
  if (t.returns === undefined) t.returns = [];
  if (t.return_items === undefined) t.return_items = [];
  if (t.employees === undefined) t.employees = [];
  if (t.payroll_months === undefined) t.payroll_months = [];
  if (t.payroll_payments === undefined) t.payroll_payments = [];
  if (t.expenses === undefined) t.expenses = [];
  if (t.monthly_report_archives === undefined) t.monthly_report_archives = [];
  if (Array.isArray(t.employees)) {
    for (const r of t.employees) if (r && typeof r === "object" && r.monthly_bonus === undefined) r.monthly_bonus = 0;
  }
  if (Array.isArray(t.payroll_months)) {
    for (const r of t.payroll_months) if (r && typeof r === "object") {
      if (r.monthly_bonus_snapshot === undefined) r.monthly_bonus_snapshot = 0;
      if (r.production_count_milli === undefined) r.production_count_milli = 0;
    }
  }
  if (Array.isArray(t.stock_movements)) {
    for (const r of t.stock_movements) if (r && typeof r === "object" && r.return_id === undefined) r.return_id = null;
  }
  if (Array.isArray(t.parties)) {
    for (const r of t.parties) if (r && typeof r === "object" && r.opening_balance === undefined) r.opening_balance = 0;
  }
  if (Array.isArray(t.invoices)) {
    for (const r of t.invoices) if (r && typeof r === "object") {
      if (r.show_balance === undefined) r.show_balance = 1;
      if (r.shipped === undefined) r.shipped = 0;
      if (r.private_note === undefined) r.private_note = "";
    }
  }
  if (Array.isArray(t.invoice_items)) {
    for (const r of t.invoice_items) if (r && typeof r === "object" && r.note === undefined) r.note = "";
  }
  if (Array.isArray(t.returns)) {
    for (const r of t.returns) if (r && typeof r === "object" && r.private_note === undefined) r.private_note = "";
  }
  if (Array.isArray(t.return_items)) {
    for (const r of t.return_items) if (r && typeof r === "object" && r.note === undefined) r.note = "";
  }
}

// Checks the shape of a backup and the links between tables. Returns an error code or null.
function validate(backup) {
  if (!backup || typeof backup !== "object" || backup.format !== FORMAT) return "not_a_backup";
  if (backup.version !== VERSION) return "unsupported_backup_version";
  if (!backup.tables || typeof backup.tables !== "object") return "not_a_backup";

  const ids = {};
  for (const t of db.BACKUP_TABLES) {
    const rows = backup.tables[t.name];
    if (!Array.isArray(rows)) return "not_a_backup";
    ids[t.name] = new Set();
    for (const row of rows) {
      if (!row || typeof row !== "object") return "invalid_backup";
      for (const [col, type] of t.cols) {
        const v = row[col];
        if (type === "s" && typeof v !== "string") return "invalid_backup";
        if (type === "i" && !Number.isSafeInteger(v)) return "invalid_backup";
        if (type === "n" && v !== null && !Number.isSafeInteger(v)) return "invalid_backup";
        if (type === "sn" && v !== null && typeof v !== "string") return "invalid_backup";
      }
      const key = t.name === "settings" ? row.key : t.name === "monthly_report_archives" ? row.jalali_year + "-" + row.jalali_month : row.id;
      if (ids[t.name].has(key)) return "invalid_backup";
      ids[t.name].add(key);
    }
  }
  const links = [
    ["variants", "product_id", "products"], ["invoices", "party_id", "parties"],
    ["invoice_items", "invoice_id", "invoices"], ["invoice_items", "variant_id", "variants"],
    ["stock_movements", "variant_id", "variants"], ["stock_movements", "invoice_id", "invoices"],
    ["payments", "party_id", "parties"], ["payments", "invoice_id", "invoices"],
    ["price_history", "product_id", "products"],
    ["returns", "party_id", "parties"], ["return_items", "return_id", "returns"],
    ["return_items", "variant_id", "variants"], ["stock_movements", "return_id", "returns"],
    ["payroll_months", "employee_id", "employees"], ["payroll_payments", "employee_id", "employees"],
  ];
  for (const [table, col, parent] of links) {
    for (const row of backup.tables[table]) {
      if (row[col] !== null && !ids[parent].has(row[col])) return "invalid_backup";
    }
  }
  return null;
}

export async function applyRestoreBackup(env, backup) {
  upgradeOldBackup(backup);
  const problem = validate(backup);
  if (problem) return fail(problem, 400);
  let res;
  try {
    res = await db.restoreAll(env.DB, backup.tables);
  } catch (e) {
    // The batch is atomic: on any database error nothing was changed.
    return fail("restore_failed", 400);
  }
  if (!res.ok) return fail(res.error, 400);
  const counts = {};
  for (const t of db.BACKUP_TABLES) counts[t.name] = backup.tables[t.name].length;
  return json({ ok: true, counts });
}

export async function handleRestore(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const body = await readJson(request);
  if (!body || body.confirm !== true) return fail("bad_request", 400);
  return await applyRestoreBackup(env, body.backup);
}
