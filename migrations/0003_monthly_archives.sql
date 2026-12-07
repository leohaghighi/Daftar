-- 0003_monthly_archives.sql
-- Stores monthly aggregated financial & sales summaries for closed fiscal years
-- or years imported from historical backup files (without keeping heavy raw rows).
-- Run this ONCE in the Cloudflare D1 Console BEFORE deploying the updated code.

CREATE TABLE IF NOT EXISTS monthly_report_archives (
  jalali_year INTEGER NOT NULL,
  jalali_month INTEGER NOT NULL CHECK (jalali_month BETWEEN 1 AND 12),
  gross_sales INTEGER NOT NULL DEFAULT 0,
  returns_total INTEGER NOT NULL DEFAULT 0,
  net_sales INTEGER NOT NULL DEFAULT 0,
  purchases_total INTEGER NOT NULL DEFAULT 0,
  salaries_total INTEGER NOT NULL DEFAULT 0,
  general_expenses_total INTEGER NOT NULL DEFAULT 0,
  expenses_total INTEGER NOT NULL DEFAULT 0,
  approx_profit INTEGER NOT NULL DEFAULT 0,
  received_payments_total INTEGER NOT NULL DEFAULT 0,
  production_qty_milli INTEGER NOT NULL DEFAULT 0,
  production_approx_amount INTEGER NOT NULL DEFAULT 0,
  employee_production_milli INTEGER NOT NULL DEFAULT 0,
  top_customers_json TEXT NOT NULL DEFAULT '[]',
  top_products_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'close',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (jalali_year, jalali_month)
);
