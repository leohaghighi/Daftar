-- 0005_invoice_private_note.sql
-- Adds optional private_note to invoices (shown in detail view, never printed).
-- Run this ONCE in the Cloudflare D1 Console BEFORE deploying the updated code.

ALTER TABLE invoices ADD COLUMN private_note TEXT NOT NULL DEFAULT '';
