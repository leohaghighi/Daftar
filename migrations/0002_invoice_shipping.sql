-- 0002_invoice_shipping.sql
-- Adds shipping status tracking to invoices (0 = not shipped, 1 = shipped).
-- Run this ONCE in the Cloudflare D1 Console BEFORE deploying the updated code.

ALTER TABLE invoices ADD COLUMN shipped INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_invoices_sale_shipped ON invoices(type, status, shipped, invoice_date);
