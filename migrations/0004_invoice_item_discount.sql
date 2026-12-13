-- Per-item discount on sale invoice lines: fixed amount (Toman) and optional percent (thousandths of 1%, e.g. 10% = 10000).
ALTER TABLE invoice_items ADD COLUMN item_discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoice_items ADD COLUMN item_discount_percent_milli INTEGER;
