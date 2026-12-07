-- 0004_invoice_item_note.sql
-- Adds optional per-item description/note to invoice_items.
-- Run this ONCE in the Cloudflare D1 Console BEFORE deploying the updated code.

ALTER TABLE invoice_items ADD COLUMN note TEXT NOT NULL DEFAULT '';
