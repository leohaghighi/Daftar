// src/usd.js
// Free-market USD rate (Toman per 1 USD). Fetched automatically from a public GitHub archive of
// bonbast.com rates (the "sell" price), with manual entry as a fallback.
//
//   GET  /api/usd         -> { ok, latest, rates: [newest first, 60 days], syncedAt }
//                            (re-reads the archive at most every 6 hours)
//   POST /api/usd/sync    { from?: "YYYY-MM-DD" } -> read the archive now (older `from` = load older months)
//   POST /api/usd/manual  { date, rate }          -> rate typed by the owner for one day (Toman)

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { parseMoney, isIsoDate, todayTehranIso } from "./util.js";

const ARCHIVE = "https://raw.githubusercontent.com/SamadiPour/rial-exchange-rates-archive/main/gregorian";
const SYNC_EVERY_MS = 6 * 3600 * 1000;
const FIRST_RUN_MONTHS = 12;
const MAX_MONTHS = 24; // one fetch per month; Workers free plan allows 50 subrequests per request
const MAX_RATE = 100000000;

function monthsBetween(fromIso, toIso) {
  let y = Number(fromIso.slice(0, 4));
  let m = Number(fromIso.slice(5, 7));
  const ey = Number(toIso.slice(0, 4));
  const em = Number(toIso.slice(5, 7));
  const out = [];
  while (y < ey || (y === ey && m <= em)) {
    out.push([y, m]);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

// One month file is ~25 KB: { "2026/12/01": { usd: { sell, buy, ... }, ... }, ... }
async function fetchMonth(y, m) {
  const res = await fetch(`${ARCHIVE}/${y}/${String(m).padStart(2, "0")}/full`, {
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 404) return []; // month not published yet
  if (!res.ok) throw new Error("archive_" + res.status);
  const data = await res.json();
  const rows = [];
  for (const [key, day] of Object.entries(data)) {
    const rate = day && day.usd && day.usd.sell;
    if (Number.isSafeInteger(rate) && rate > 0) rows.push([key.replaceAll("/", "-"), rate]);
  }
  return rows;
}

// Reads the archive from the month of `from` up to today and stores the rates.
// Without `from`: re-reads the month of the newest stored day (or the last 12 months on first run).
export async function syncUsdRates(env, from) {
  const today = todayTehranIso();
  if (!from) {
    const [last] = await db.listUsdRates(env.DB, 1);
    if (last) {
      from = last.rate_date;
    } else {
      const d = new Date(today + "T00:00:00Z");
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - (FIRST_RUN_MONTHS - 1));
      from = d.toISOString().slice(0, 10);
    }
  }
  const months = monthsBetween(from, today).slice(-MAX_MONTHS);
  const rows = [];
  for (const [y, m] of months) rows.push(...(await fetchMonth(y, m)));
  const now = Date.now();
  await db.upsertArchiveUsdRates(env.DB, rows.filter((r) => r[0] <= today), now);
  await db.setSettings(env.DB, { usd_sync_at: String(now) });
  return rows.length;
}

// Lazy refresh used by GET /api/usd. Never throws: the page then shows the newest stored rate.
export async function refreshUsdIfStale(env) {
  const [latest] = await db.listUsdRates(env.DB, 1);
  const last = Number(await db.getSettingValue(env.DB, "usd_sync_at")) || 0;
  if (latest && Date.now() - last < SYNC_EVERY_MS) return;
  try {
    await syncUsdRates(env);
  } catch (err) {
    console.error("USD rate sync failed:", err);
    await db.setSettings(env.DB, { usd_sync_at: String(Date.now()) }); // do not retry on every request
  }
}

async function overview(env) {
  const rates = await db.listUsdRates(env.DB, 60);
  const syncedAt = Number(await db.getSettingValue(env.DB, "usd_sync_at")) || 0;
  return { ok: true, latest: rates[0] || null, rates, syncedAt };
}

export async function handleUsd(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/usd" && method === "GET") {
    await refreshUsdIfStale(env);
    return json(await overview(env));
  }

  if (path === "/api/usd/sync" && method === "POST") {
    const body = (await readJson(request)) || {};
    let from;
    if (body.from !== undefined) {
      if (!isIsoDate(body.from) || body.from > todayTehranIso()) return fail("invalid_date", 400);
      from = body.from;
    }
    try {
      await syncUsdRates(env, from);
    } catch (err) {
      console.error("USD rate sync failed:", err);
      return fail("archive_unreachable", 502);
    }
    return json(await overview(env));
  }

  if (path === "/api/usd/manual" && method === "POST") {
    const body = await readJson(request);
    if (!body) return fail("bad_request", 400);
    if (!isIsoDate(body.date) || body.date > todayTehranIso()) return fail("invalid_date", 400);
    const rate = parseMoney(body.rate);
    if (rate === null || rate <= 0 || rate > MAX_RATE) return fail("invalid_rate", 400);
    await db.setManualUsdRate(env.DB, body.date, rate, Date.now());
    return json(await overview(env));
  }

  return null;
}
