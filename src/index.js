// src/index.js
// Entry point of the Worker. Only /api/* requests reach this code
// (see "run_worker_first" in wrangler.jsonc). Static files are served automatically.

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { handleProducts } from "./products.js";
import { handleParties } from "./parties.js";
import { handleInvoices } from "./invoices.js";
import { handleReturns } from "./returns.js";
import { handleEmployees } from "./employees.js";
import { handleReports } from "./reports.js";
import { handleExpenses } from "./expenses.js";
import { handleStock } from "./stock.js";
import { handleUsd } from "./usd.js";
import { handleSettings, withDefaults } from "./settings.js";
import { handlePayments } from "./payments.js";
import { handleAccounts } from "./accounts.js";
import { handleReset } from "./reset.js";
import { handleDataManage } from "./data-manage.js";
import { handleFiscal } from "./fiscal.js";
import { handleBackupExport, handleRestore } from "./backup.js";
import { APP_VERSION, VERSION_URL, RELEASES_URL } from "./version.js";
import { handleTelegram, handleScheduledBackup, handleBackupPreferences } from "./telegram.js";
import {
  PBKDF2_ITERATIONS,
  SESSION_DAYS,
  COOKIE_NAME,
  normalizeDigits,
  randomHex,
  sha256Hex,
  hashPassword,
  safeEqual,
  parseCookies,
  sessionCookie,
  clearSessionCookie,
} from "./auth.js";

const MAX_FAILURES = 10; // failed attempts allowed per IP...
const FAILURE_WINDOW_MS = 15 * 60 * 1000; // ...within 15 minutes

function isLocalMode(env) {
  return !!(env && env.LOCAL_MODE === "1");
}

async function isOfflineKillSwitchOn(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'offline_kill_switch'").first();
  return !!(row && row.value === "1");
}

async function isLocalLockEnabled(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'local_lock_enabled'").first();
  return !!(row && row.value === "1");
}

async function ensureLocalUser(env) {
  let user = await env.DB.prepare("SELECT id, username, password_hash, password_salt, password_iterations FROM users ORDER BY id ASC LIMIT 1").first();
  if (user) return user;
  const now = Date.now();
  const salt = randomHex(16);
  const hash = await hashPassword(randomHex(32), salt, PBKDF2_ITERATIONS);
  await db.createFirstUser(env.DB, {
    username: "local",
    hash,
    salt,
    iterations: PBKDF2_ITERATIONS,
    now,
  });
  return await env.DB.prepare("SELECT id, username, password_hash, password_salt, password_iterations FROM users ORDER BY id ASC LIMIT 1").first();
}

function clientIp(request) {
  return request.headers.get("cf-connecting-ip") || "unknown";
}

// Returns { user_id, username, tokenHash } for a valid session, otherwise null.
async function getCurrentUser(request, env) {
  const token = parseCookies(request.headers.get("cookie"))[COOKIE_NAME];
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    const tokenHash = await sha256Hex(token);
    const row = await db.getSessionUser(env.DB, tokenHash, Date.now());
    if (row) return { user_id: row.user_id, username: row.username, tokenHash };
  }
  if (isLocalMode(env) && !(await isLocalLockEnabled(env))) {
    const user = await ensureLocalUser(env);
    if (user) return { user_id: user.id, username: user.username, tokenHash: null };
  }
  return null;
}

async function startSession(env, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await db.createSession(
    env.DB,
    await sha256Hex(token),
    userId,
    now,
    now + SESSION_DAYS * 24 * 60 * 60 * 1000
  );
  return token;
}

async function handleSetup(request, env) {
  if (!env.SETUP_CODE) return fail("setup_code_not_configured", 503);
  if ((await db.countUsers(env.DB)) > 0) return fail("already_setup", 409);

  const ip = clientIp(request);
  const now = Date.now();
  if ((await db.countRecentLoginFailures(env.DB, ip, now - FAILURE_WINDOW_MS)) >= MAX_FAILURES) {
    return fail("too_many_attempts", 429);
  }

  const body = await readJson(request);
  if (!body) return fail("bad_request", 400);

  const codeOk = safeEqual(
    await sha256Hex(normalizeDigits(String(body.setupCode || "")).trim()),
    await sha256Hex(normalizeDigits(String(env.SETUP_CODE)).trim())
  );
  if (!codeOk) {
    await db.recordLoginFailure(env.DB, ip, now);
    return fail("bad_setup_code", 403);
  }

  const username = normalizeDigits(String(body.username || "")).trim().toLowerCase();
  const password = normalizeDigits(String(body.password || ""));
  if (username.length < 3 || username.length > 40) return fail("invalid_username", 400);
  if (password.length < 8 || password.length > 200) return fail("weak_password", 400);

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const created = await db.createFirstUser(env.DB, {
    username,
    hash,
    salt,
    iterations: PBKDF2_ITERATIONS,
    now,
  });
  if (!created) return fail("already_setup", 409);

  const user = await db.getUserByUsername(env.DB, username);
  const token = await startSession(env, user.id);
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(token) });
}

async function handleLogin(request, env) {
  const local = isLocalMode(env);
  const ip = clientIp(request);
  const now = Date.now();
  if (!local && (await db.countRecentLoginFailures(env.DB, ip, now - FAILURE_WINDOW_MS)) >= MAX_FAILURES) {
    return fail("too_many_attempts", 429);
  }

  const body = await readJson(request);
  if (!body) return fail("bad_request", 400);

  const username = normalizeDigits(String(body.username || "")).trim().toLowerCase();
  const password = normalizeDigits(String(body.password || ""));
  if ((!local && !username) || !password || password.length > 200) return fail("invalid_credentials", 401);

  const user = local && !username
    ? await env.DB.prepare("SELECT id, username, password_hash, password_salt, password_iterations FROM users ORDER BY id ASC LIMIT 1").first()
    : await db.getUserByUsername(env.DB, username);
  // Hash even when the user does not exist, so timing does not reveal valid usernames.
  const hash = await hashPassword(
    password,
    user ? user.password_salt : "00000000000000000000000000000000",
    user ? user.password_iterations : PBKDF2_ITERATIONS
  );

  if (!user || !safeEqual(hash, user.password_hash)) {
    await db.recordLoginFailure(env.DB, ip, now);
    return fail("invalid_credentials", 401);
  }

  await db.clearLoginFailures(env.DB, ip);
  // Light housekeeping of old rows.
  await db.deleteExpiredSessions(env.DB, now);
  await db.deleteOldLoginFailures(env.DB, now - FAILURE_WINDOW_MS);

  const token = await startSession(env, user.id);
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(token) });
}

async function handleLogout(request, env) {
  const me = await getCurrentUser(request, env);
  if (me) await db.deleteSession(env.DB, me.tokenHash);
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
}

const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

async function handleUpdateCheck(env, url) {
  if (isLocalMode(env) && (await isOfflineKillSwitchOn(env))) {
    return json({
      ok: true,
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      hasUpdate: false,
      offlineBlocked: true,
      releases: [],
      releasesUrl: RELEASES_URL,
    });
  }

  const force = url.searchParams.get("force") === "1";
  const now = Date.now();
  const rows = await env.DB.prepare(
    "SELECT key, value FROM settings WHERE key IN ('update_check_at', 'update_check_data')"
  ).all();
  const map = {};
  for (const r of rows.results || []) map[r.key] = r.value;

  const checkedAt = Number(map.update_check_at) || 0;
  if (!force && checkedAt > 0 && now - checkedAt < UPDATE_CHECK_INTERVAL_MS && map.update_check_data) {
    try {
      const cached = JSON.parse(map.update_check_data);
      const latestVersion = Number(cached.version) || APP_VERSION;
      const releases = Array.isArray(cached.releases)
        ? cached.releases.filter((r) => Number(r.version) > APP_VERSION)
        : [];
      return json({
        ok: true,
        currentVersion: APP_VERSION,
        latestVersion,
        hasUpdate: latestVersion > APP_VERSION,
        latestTitle: releases[0] ? releases[0].title || "" : "",
        releases,
        releasesUrl: RELEASES_URL,
        checkedAt,
        cached: true,
      });
    } catch {}
  }

  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    let res;
    try {
      res = await fetch(VERSION_URL + "?t=" + now, {
        cache: "no-store",
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (!res.ok) return fail("update_check_failed", 502);
    const data = await res.json();
    const latestVersion = Number(data && data.version) || APP_VERSION;
    const allReleases = Array.isArray(data && data.releases) ? data.releases : [];
    const releases = allReleases.filter((r) => Number(r.version) > APP_VERSION);
    const payload = JSON.stringify({ version: latestVersion, releases: allReleases.slice(0, 10) });

    await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('update_check_at', ?)").bind(String(now)),
      env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('update_check_data', ?)").bind(payload),
    ]);

    return json({
      ok: true,
      currentVersion: APP_VERSION,
      latestVersion,
      hasUpdate: latestVersion > APP_VERSION,
      latestTitle: releases[0] ? releases[0].title || "" : "",
      releases,
      releasesUrl: RELEASES_URL,
      checkedAt: now,
      cached: false,
    });
  } catch (err) {
    console.error("Update check failed:", err);
    return json({
      ok: false,
      error: "update_check_failed",
      currentVersion: APP_VERSION,
      releasesUrl: RELEASES_URL,
    }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Basic CSRF protection: state-changing requests must come from our own origin.
    if (method !== "GET" && method !== "HEAD") {
      const origin = request.headers.get("origin");
      if (origin && origin !== url.origin) return fail("forbidden", 403);
    }

    try {
      // ---- Public routes ----
      if (path === "/api/health" && method === "GET") {
        const row = await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ ok: true, db: !!row && row.ok === 1, version: APP_VERSION });
      }
      if (path === "/api/setup-status" && method === "GET") {
        const local = isLocalMode(env);
        return json({ ok: true, needsSetup: !local && (await db.countUsers(env.DB)) === 0, localMode: local });
      }
      if (path === "/api/setup" && method === "POST") return await handleSetup(request, env);
      if (path === "/api/login" && method === "POST") return await handleLogin(request, env);
      if (path === "/api/logout" && method === "POST") return await handleLogout(request, env);

      // ---- Everything below requires a logged-in user ----
      const me = await getCurrentUser(request, env);
      if (!me) return fail("not_logged_in", 401);

      if (path === "/api/update-check" && method === "GET") {
        return await handleUpdateCheck(env, url);
      }

      if (path === "/api/me" && method === "GET") {
        const settings = withDefaults(await db.getSettings(env.DB, { excludeImages: true }));
        return json({ ok: true, user: { username: me.username }, localMode: isLocalMode(env), settings });
      }

      if (path === "/api/local-lock" && method === "POST") {
        if (!isLocalMode(env)) return fail("forbidden", 403);
        const body = await readJson(request);
        if (!body) return fail("bad_request", 400);
        const enabled = !!body.enabled;
        const lockOn = await isLocalLockEnabled(env);
        const user = await db.getUserById(env.DB, me.user_id);
        if (!user) return fail("not_logged_in", 401);
        if (lockOn) {
          const cur = normalizeDigits(String(body.currentPassword || ""));
          const curHash = await hashPassword(cur, user.password_salt, user.password_iterations);
          if (!safeEqual(curHash, user.password_hash)) return fail("wrong_current_password", 403);
        }
        if (enabled) {
          const next = normalizeDigits(String(body.newPassword || ""));
          if (next.length < 4 || next.length > 200) return fail("weak_password", 400);
          const salt = randomHex(16);
          const hash = await hashPassword(next, salt, PBKDF2_ITERATIONS);
          await db.updateUserPassword(env.DB, me.user_id, { hash, salt, iterations: PBKDF2_ITERATIONS });
          await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('local_lock_enabled', '1')").run();
          const token = await startSession(env, me.user_id);
          return json({ ok: true, enabled: true }, 200, { "set-cookie": sessionCookie(token) });
        } else {
          await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('local_lock_enabled', '0')").run();
          return json({ ok: true, enabled: false });
        }
      }

      if (path === "/api/change-password" && method === "POST") {
        const body = await readJson(request);
        if (!body) return fail("bad_request", 400);
        const currentPassword = normalizeDigits(String(body.currentPassword || ""));
        const newPassword = normalizeDigits(String(body.newPassword || ""));
        if (!currentPassword || newPassword.length < 8 || newPassword.length > 200) {
          return fail("weak_password", 400);
        }
        const user = await db.getUserById(env.DB, me.user_id);
        if (!user) return fail("not_logged_in", 401);
        const curHash = await hashPassword(currentPassword, user.password_salt, user.password_iterations);
        if (!safeEqual(curHash, user.password_hash)) return fail("wrong_current_password", 403);
        const salt = randomHex(16);
        const hash = await hashPassword(newPassword, salt, PBKDF2_ITERATIONS);
        await db.updateUserPassword(env.DB, me.user_id, { hash, salt, iterations: PBKDF2_ITERATIONS });
        await db.deleteOtherSessions(env.DB, me.user_id, me.tokenHash);
        return json({ ok: true });
      }

      if (path.startsWith("/api/products")) {
        const res = await handleProducts(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/parties")) {
        const res = await handleParties(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/invoices")) {
        const res = await handleInvoices(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/returns")) {
        const res = await handleReturns(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/employees") || path.startsWith("/api/payroll")) {
        const res = await handleEmployees(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/payments")) {
        const res = await handlePayments(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/accounts")) {
        const res = await handleAccounts(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/reports")) {
        const res = await handleReports(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/expenses")) {
        const res = await handleExpenses(request, env, url);
        if (res) return res;
      }

      if (path === "/api/settings" || path === "/api/settings/images") {
        const res = await handleSettings(request, env, url);
        if (res) return res;
      }

      if (path === "/api/backup" && method === "GET") return await handleBackupExport(env);
      if (path === "/api/backup/preferences") return await handleBackupPreferences(request, env);
      if (path === "/api/offline-kill-switch" && method === "POST") {
        if (!isLocalMode(env)) return fail("forbidden", 403);
        const body = await readJson(request);
        if (!body) return fail("bad_request", 400);
        const enabled = !!body.enabled;
        await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('offline_kill_switch', ?)")
          .bind(enabled ? "1" : "0")
          .run();
        return json({ ok: true, enabled });
      }

      if (path.startsWith("/api/telegram/")) {
        if (isLocalMode(env) && (await isOfflineKillSwitchOn(env))) {
          return fail("offline_mode_blocked", 403);
        }
        const res = await handleTelegram(request, env, url);
        if (res) return res;
      }
      if (path === "/api/restore") return await handleRestore(request, env);
      if (path === "/api/reset") return await handleReset(request, env);

      if (path.startsWith("/api/data-manage/")) {
        const res = await handleDataManage(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/fiscal/")) {
        const res = await handleFiscal(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/usd")) {
        const res = await handleUsd(request, env, url);
        if (res) return res;
      }

      if (path.startsWith("/api/stock")) {
        const res = await handleStock(request, env, url);
        if (res) return res;
      }

      return fail("not_found", 404);
    } catch (err) {
      console.error("API error:", method, path, err);
      return fail("server_error", 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleScheduledBackup(event, env));
  },
};
