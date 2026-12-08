// src/backup.js
// API for manual backup / restore (and Telegram backup).
//
//   GET  /api/backup   -> the whole data set as JSON (a download, session only).
//   POST /api/restore  { confirm: true, backup: {...} }  -> REPLACES all data (session only).
//
// Backup file format (version 1):
//   { format: "ledger-backup", version: 1, exported_at: ISO text, tables: { products: [...], ... } }

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";

const FORMAT = "ledger-backup";
const VERSION = 1;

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

  if (!Array.isArray(t.payments)) t.payments = [];

  if (Array.isArray(t.parties)) {
    for (const p of t.parties) {
      if (p && p.opening_balance === undefined) p.opening_balance = 0;
    }
  }
  if (Array.isArray(t.invoices)) {
    for (const inv of t.invoices) {
      if (inv && inv.show_balance === undefined) inv.show_balance = 1;
    }
  }
  // Phase 5: sales returns, employee payroll, general expenses, and employee advances.
  if (!Array.isArray(t.sales_returns)) t.sales_returns = [];
  if (!Array.isArray(t.sales_return_items)) t.sales_return_items = [];
  if (!Array.isArray(t.employees)) t.employees = [];
  if (!Array.isArray(t.payroll_months)) t.payroll_months = [];
  if (!Array.isArray(t.payroll_payments)) t.payroll_payments = [];
  if (!Array.isArray(t.expenses)) t.expenses = [];
  if (Array.isArray(t.payments)) {
    for (const p of t.payments) {
      if (p && p.employee_id === undefined) p.employee_id = null;
    }
  }
  // Phase 6: return item descriptions, invoice personal notes, shipping status, and product sale price history.
  if (Array.isArray(t.sales_return_items)) {
    for (const item of t.sales_return_items) {
      if (item && item.description === undefined) item.description = "";
    }
  }
  if (Array.isArray(t.invoices)) {
    for (const inv of t.invoices) {
      if (inv && inv.personal_note === undefined) inv.personal_note = "";
      if (inv && inv.shipping_status === undefined) inv.shipping_status = "pending";
    }
  }
  if (!Array.isArray(t.product_price_history)) t.product_price_history = [];
  // Phase 7: archive / fiscal close tables.
  if (!Array.isArray(t.archived_years)) t.archived_years = [];
  if (!Array.isArray(t.archived_year_months)) t.archived_year_months = [];
}

function validateBackup(backup) {
  if (!backup || typeof backup !== "object") return "فایل پشتیبان معتبر نیست.";
  if (backup.format !== FORMAT) return "فرمت این فایل پشتیبان نیست.";
  if (backup.version !== VERSION) return "نسخهٔ این فایل پشتیبان پشتیبانی نمی‌شود.";
  if (!backup.tables || typeof backup.tables !== "object") return "جدول‌های فایل ناقص است.";
  for (const name of db.BACKUP_TABLES) {
    if (!Array.isArray(backup.tables[name])) return `جدول ${name} در فایل وجود ندارد.`;
  }
  return null;
}

export async function handleRestore(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const body = await readJson(request);
  if (!body || body.confirm !== true) return fail("confirm_required", 400);

  upgradeOldBackup(body.backup);
  const err = validateBackup(body.backup);
  if (err) return json({ ok: false, error: "bad_backup_file", message: err }, 400);

  try {
    await db.importAll(env.DB, body.backup.tables);
  } catch (e) {
    console.error("Restore failed:", e);
    return json({ ok: false, error: "restore_failed", message: "بازیابی فایل انجام نشد." }, 400);
  }
  return json({ ok: true });
}
