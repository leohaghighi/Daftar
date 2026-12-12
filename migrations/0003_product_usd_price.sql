-- Optional USD price of a finished product, in cents. NULL = not set (an estimate is used instead).
ALTER TABLE products ADD COLUMN usd_price_cents INTEGER;
