-- 0001_schema.sql
-- Consolidated database schema for Ledger (SQLite / Cloudflare D1 dialect).
-- Combines original migrations 0001 through 0012 into a single idempotent schema
-- with identical table, column, constraint, and index definitions.
--
-- Conventions:
--   - Timestamps: Unix epoch milliseconds (INTEGER).
--   - Dates: Gregorian ISO text ("2026-11-28"); UI converts to/from Jalali.
--   - Money: integer Toman (Rial display/input = x10).
--   - Quantities: integer thousandths ("milli-units", so 2.5 meters = 2500).
--   - Financial records (invoices, payments, returns, payroll_payments, expenses) are
--     never edited or deleted except where explicitly supported (sale invoice edits);
--     mistakes are voided (status = 'void').

-- ---- Auth & Security ----

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, created_at);

-- ---- Settings ----

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---- Products, Variants & Price History ----

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('raw', 'finished')),
  unit TEXT NOT NULL DEFAULT 'عدد',
  default_sale_price INTEGER NOT NULL DEFAULT 0,
  default_purchase_price INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_name ON products(name);

CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE (product_id, name)
);
CREATE INDEX IF NOT EXISTS idx_variants_product ON variants(product_id);

CREATE TABLE IF NOT EXISTS price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  old_price INTEGER NOT NULL,
  new_price INTEGER NOT NULL,
  change_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  batch_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_price_history_product ON price_history(product_id);
CREATE INDEX IF NOT EXISTS idx_price_history_batch ON price_history(batch_id);

-- ---- Parties (Customers & Suppliers) ----

CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_customer INTEGER NOT NULL DEFAULT 0,
  is_supplier INTEGER NOT NULL DEFAULT 0,
  phone TEXT NOT NULL DEFAULT '',
  national_id TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  opening_balance INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_parties_name ON parties(name);

-- ---- Invoices & Returns ----

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('purchase', 'sale')),
  fiscal_year INTEGER NOT NULL,
  number INTEGER NOT NULL,
  party_id INTEGER REFERENCES parties(id),
  invoice_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0,
  vat_percent INTEGER NOT NULL DEFAULT 0,
  vat INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  private_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at INTEGER,
  created_at INTEGER NOT NULL,
  discount_percent_milli INTEGER,
  edited_at INTEGER,
  show_balance INTEGER NOT NULL DEFAULT 1,
  shipped INTEGER NOT NULL DEFAULT 0,
  UNIQUE (type, fiscal_year, number)
);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(type, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_party_status ON invoices(party_id, status, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_type_status_fy_date ON invoices(type, status, fiscal_year, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_sale_shipped ON invoices(type, status, shipped, invoice_date);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  product_name TEXT NOT NULL,
  variant_name TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  line_total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_variant ON invoice_items(variant_id);

CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fiscal_year INTEGER NOT NULL,
  number INTEGER NOT NULL,
  party_id INTEGER NOT NULL REFERENCES parties(id),
  return_date TEXT NOT NULL,
  total INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  private_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (fiscal_year, number)
);
CREATE INDEX IF NOT EXISTS idx_returns_party ON returns(party_id);
CREATE INDEX IF NOT EXISTS idx_returns_date ON returns(return_date);
CREATE INDEX IF NOT EXISTS idx_returns_status_fy_date ON returns(status, fiscal_year, return_date);

CREATE TABLE IF NOT EXISTS return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES returns(id),
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  product_name TEXT NOT NULL,
  variant_name TEXT NOT NULL,
  unit TEXT NOT NULL,
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  condition TEXT NOT NULL CHECK (condition IN ('healthy', 'damaged')),
  credit_customer INTEGER NOT NULL CHECK (credit_customer IN (0, 1)),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_return_items_return ON return_items(return_id);
CREATE INDEX IF NOT EXISTS idx_return_items_variant ON return_items(variant_id);

-- ---- Stock Movements ----

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id INTEGER NOT NULL REFERENCES variants(id),
  qty_milli INTEGER NOT NULL,
  reason TEXT NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id),
  movement_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  return_id INTEGER REFERENCES returns(id)
);
CREATE INDEX IF NOT EXISTS idx_movements_variant ON stock_movements(variant_id);
CREATE INDEX IF NOT EXISTS idx_movements_invoice ON stock_movements(invoice_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_return ON stock_movements(return_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_reason_date ON stock_movements(reason, movement_date);

-- ---- Payments ----

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  party_id INTEGER NOT NULL REFERENCES parties(id),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'cash',
  payment_date TEXT NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_party ON payments(party_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(payment_date);

-- ---- Employees & Payroll ----

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  contract_type TEXT NOT NULL CHECK (contract_type IN ('daily', 'monthly')),
  base_rate INTEGER NOT NULL DEFAULT 0 CHECK (base_rate >= 0),
  overtime_rate INTEGER NOT NULL DEFAULT 0 CHECK (overtime_rate >= 0),
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  monthly_bonus INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payroll_months (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  jalali_year INTEGER NOT NULL,
  jalali_month INTEGER NOT NULL CHECK (jalali_month BETWEEN 1 AND 12),
  days_worked_milli INTEGER NOT NULL DEFAULT 0 CHECK (days_worked_milli >= 0),
  overtime_hours_milli INTEGER NOT NULL DEFAULT 0 CHECK (overtime_hours_milli >= 0),
  base_rate_snapshot INTEGER NOT NULL DEFAULT 0,
  overtime_rate_snapshot INTEGER NOT NULL DEFAULT 0,
  amount_due INTEGER NOT NULL DEFAULT 0 CHECK (amount_due >= 0),
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  monthly_bonus_snapshot INTEGER NOT NULL DEFAULT 0,
  production_count_milli INTEGER NOT NULL DEFAULT 0,
  UNIQUE (employee_id, jalali_year, jalali_month)
);
CREATE INDEX IF NOT EXISTS idx_payroll_months_emp ON payroll_months(employee_id, jalali_year, jalali_month);

CREATE TABLE IF NOT EXISTS payroll_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  jalali_year INTEGER NOT NULL,
  jalali_month INTEGER NOT NULL CHECK (jalali_month BETWEEN 1 AND 12),
  amount INTEGER NOT NULL CHECK (amount > 0),
  payment_date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payroll_payments_emp ON payroll_payments(employee_id, jalali_year, jalali_month);
CREATE INDEX IF NOT EXISTS idx_payroll_payments_date ON payroll_payments(payment_date);

-- ---- General Workshop Expenses ----

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  amount INTEGER NOT NULL,
  expense_date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
  voided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_status_date ON expenses(status, expense_date);

-- ---- Archived Monthly Reports ----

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
