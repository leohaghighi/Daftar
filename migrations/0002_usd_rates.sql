-- Free-market USD rate, one row per Gregorian day.
-- rate = Toman per 1 USD. source: 'archive' (fetched automatically) or 'manual' (typed by the owner).
CREATE TABLE IF NOT EXISTS usd_rates (
  rate_date TEXT PRIMARY KEY,
  rate INTEGER NOT NULL CHECK (rate > 0),
  source TEXT NOT NULL DEFAULT 'archive',
  created_at INTEGER NOT NULL
);
