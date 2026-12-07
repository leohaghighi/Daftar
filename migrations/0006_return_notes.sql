-- 0006_return_notes.sql
-- Adds optional private_note to returns and per-item note to return_items.
-- Run this ONCE in the Cloudflare D1 Console BEFORE deploying the updated code.

ALTER TABLE returns ADD COLUMN private_note TEXT NOT NULL DEFAULT '';
ALTER TABLE return_items ADD COLUMN note TEXT NOT NULL DEFAULT '';
