// src/usd.js
// Free-market USD rate (Toman per 1 USD). Fetched automatically from a public GitHub archive of
// bonbast.com rates (the "sell" price), with manual entry as a fallback.
//
//   GET  /api/usd         -> { ok, latest, rates: [newest first, 60 days], syncedAt }
//                            (re-reads the archive at most every 6 hours)
//   GET  /api/usd/gap     -> { ok, latest, items: [{ id, name, sale_price, fair_price, gap, gap_permille, usd_cents, estimated }], skipped }
//   POST /api/usd/sync    { from?: "YYYY-MM-DD" } -> read the archive now (older `from` = load older months)
//   POST /api/usd/manual  { date, rate }          -> rate typed by the owner for one day (Toman)

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { parseMoney, isIsoDate, todayTehranIso } from "./util.js";
import { isoToJalaliParts, jalaliToGregorian } from "../public/js/jalali.js";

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
    from = last ? last.rate_date : monthStartAgo(today, FIRST_RUN_MONTHS - 1);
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

function shiftDays(iso, days) {
  return new Date(Date.parse(iso + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}

// Two Jalali months ago, moved back to the first day of that season
// (Farvardin 1, Tir 1, Mehr 1 or Dey 1). Example: 22 Azar -> 1 Mehr.
export function seasonStartTwoMonthsAgo(iso) {
  let [jy, jm] = isoToJalaliParts(iso);
  jm -= 2;
  if (jm < 1) { jm += 12; jy -= 1; }
  const [gy, gm, gd] = jalaliToGregorian(jy, jm - ((jm - 1) % 3), 1);
  return gy + "-" + String(gm).padStart(2, "0") + "-" + String(gd).padStart(2, "0");
}

// First day of the month `months` months ago.
function monthStartAgo(iso, months) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

// USD price of finished products: Map(productId -> { cents, estimated, basis_date?, rate? }).
// Own USD price wins. Otherwise the Toman price is converted with the rate of its "basis date":
// the date of the product's last price increase (price after that increase), or, when none is
// recorded, the start of the season of 2 months ago (or the creation date if that is newer;
// current price).
// A day without a stored rate uses the nearest earlier one. Products without a price are skipped.
export async function usdPriceInfo(env, products) {
  const out = new Map();
  const need = [];
  for (const p of products) {
    if (p.usd_price_cents) out.set(p.id, { cents: p.usd_price_cents, estimated: false });
    else need.push(p);
  }
  if (need.length === 0) return out;

  const floor = seasonStartTwoMonthsAgo(todayTehranIso());
  const increases = new Map((await db.listLastPriceIncreases(env.DB, need.map((p) => p.id))).map((r) => [r.product_id, r]));
  const basis = [];
  for (const p of need) {
    const inc = increases.get(p.id);
    if (inc) {
      basis.push({ id: p.id, date: inc.change_date, price: inc.new_price });
    } else {
      const created = new Date(p.created_at + 3.5 * 3600 * 1000).toISOString().slice(0, 10);
      basis.push({ id: p.id, date: created > floor ? created : floor, price: p.default_sale_price });
    }
  }
  const priced = basis.filter((b) => b.price > 0);
  if (priced.length === 0) return out;

  // Make sure rates reach back far enough (the archive is read once; at most 24 months back).
  const oldest = monthStartAgo(todayTehranIso(), MAX_MONTHS - 1);
  let want = priced.reduce((m, b) => (b.date < m ? b.date : m), priced[0].date);
  if (want < oldest) want = oldest;
  let rates = await db.listUsdRatesSince(env.DB, shiftDays(want, -10));
  if (rates.length === 0 || rates[0].rate_date > shiftDays(want, 5)) {
    try {
      await syncUsdRates(env, want);
    } catch (err) {
      console.error("USD rate sync failed:", err);
    }
    rates = await db.listUsdRatesSince(env.DB, shiftDays(want, -10));
  }
  if (rates.length === 0) return out;

  for (const b of priced) {
    let r = rates[0];
    for (const x of rates) {
      if (x.rate_date <= b.date) r = x;
      else break;
    }
    out.set(b.id, { cents: Math.round((b.price * 100) / r.rate), estimated: true, basis_date: b.date, rate: r.rate });
  }
  return out;
}

// Gap report: for each active finished product with a Toman price and a USD price (own or
// estimated), fair price today = USD price x newest rate; gap = fair - price (positive = below).
// gap_permille is the gap in tenths of a percent of the fair price. Most "below" first.
export async function usdGapReport(env) {
  await refreshUsdIfStale(env);
  const [latest] = await db.listUsdRates(env.DB, 1);
  const products = await db.listProducts(env.DB, { kind: "finished", includeArchived: false });
  if (!latest) return { latest: null, items: [], skipped: products.length };
  const info = await usdPriceInfo(env, products);
  const items = [];
  for (const p of products) {
    const u = info.get(p.id);
    const fair = u ? Math.round((u.cents * latest.rate) / 100) : 0;
    if (p.default_sale_price <= 0 || fair <= 0) continue;
    const gap = fair - p.default_sale_price;
    items.push({
      id: p.id,
      name: p.name,
      sale_price: p.default_sale_price,
      fair_price: fair,
      gap,
      gap_permille: Math.round((gap * 1000) / fair),
      usd_cents: u.cents,
      estimated: u.estimated,
    });
  }
  items.sort((a, b) => b.gap_permille - a.gap_permille);
  return { latest, items, skipped: products.length - items.length };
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

  if (path === "/api/usd/gap" && method === "GET") {
    return json({ ok: true, ...(await usdGapReport(env)) });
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
