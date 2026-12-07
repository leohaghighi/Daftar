// src/telegram.js
// API handlers and scheduled Cron runner for Telegram bot integration:
//   - Configure bot token, personal chat ID, optional group chat ID, auto-send, and 12h/24h schedule
//   - Auto-detect personal or group chat ID via getUpdates
//   - Send test message, backup document, and invoice/statement PDF/PNG outputs
//   - Keep metadata (file_id) of the last 5 sent backups in settings for safe restore

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeDigits } from "./auth.js";
import { buildBackupPayload, applyRestoreBackup } from "./backup.js";

const TOKEN_RE = /^\d+:[A-Za-z0-9_-]{20,}$/;
const CHAT_ID_RE = /^(-?\d+|@[A-Za-z0-9_]{5,})$/;
const SCHEDULES = ["off", "12h", "24h"];
const INVOICE_TARGETS = ["private", "group", "both"];
const MAX_HISTORY = 5;

function cleanToken(val) {
  return normalizeDigits(String(val === null || val === undefined ? "" : val)).trim();
}

function cleanChatId(val) {
  return normalizeDigits(String(val === null || val === undefined ? "" : val)).trim();
}

function tehranStamp() {
  const tehran = new Date(Date.now() + 3.5 * 3600 * 1000);
  const iso = tehran.toISOString();
  const datePart = iso.slice(0, 10).replace(/-/g, "");
  const timePart = iso.slice(11, 16).replace(":", "");
  return {
    fileStamp: datePart + "-" + timePart,
    dateIso: iso.slice(0, 10),
    timeHm: iso.slice(11, 16),
  };
}

export function parseTelegramBackups(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && typeof x === "object" && typeof x.file_id === "string" && x.file_id)
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

async function callTelegramJson(token, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok && data && data.ok === true, status: res.status, data };
}

export async function sendBackupToTelegram(env, opts = {}) {
  const source = opts.source === "scheduled" ? "scheduled" : "manual";
  const stored = await db.getSettings(env.DB);
  const token = cleanToken(stored.telegram_bot_token);
  const chatId = cleanChatId(stored.telegram_chat_id);
  if (!token || !chatId) return { ok: false, error: "telegram_not_configured" };

  const backup = await buildBackupPayload(env);
  const jsonText = JSON.stringify(backup);
  const stamp = tehranStamp();
  const filename = `ledger-backup-${stamp.fileStamp}.json`;

  const title = stored.workshop_name || stored.app_title || "دفتر کل";
  const t = backup.tables;
  const sourceLabel = source === "scheduled" ? "پشتیبان خودکار زمان‌بندی‌شده" : "پشتیبان";
  const caption =
    `💾 ${sourceLabel} ${title}\n` +
    `📅 ${stamp.dateIso} — 🕒 ${stamp.timeHm} (تهران)\n` +
    `📦 کالا: ${t.products.length} | اشخاص: ${t.parties.length} | فاکتور: ${t.invoices.length}`;

  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("document", new Blob([jsonText], { type: "application/json" }), filename);
  form.append("caption", caption);

  let tgRes;
  let tgData = null;
  try {
    tgRes = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: "POST",
      body: form,
    });
    tgData = await tgRes.json().catch(() => null);
  } catch (err) {
    console.error("Telegram sendDocument network error:", err);
    return { ok: false, error: "telegram_send_failed" };
  }

  if (!tgRes.ok || !tgData || tgData.ok !== true) {
    console.error("Telegram sendDocument error:", tgData);
    return { ok: false, error: "telegram_send_failed" };
  }

  const doc = tgData.result && tgData.result.document;
  const history = parseTelegramBackups(stored.telegram_backups);
  if (doc && typeof doc.file_id === "string" && doc.file_id) {
    history.unshift({
      file_id: doc.file_id,
      filename,
      sent_at: Date.now(),
      size: typeof doc.file_size === "number" ? doc.file_size : jsonText.length,
      source,
    });
    const trimmed = history.slice(0, MAX_HISTORY);
    try {
      await db.setSettings(env.DB, { telegram_backups: JSON.stringify(trimmed) });
    } catch (err) {
      console.error("Failed to save telegram_backups history:", err);
    }
    return { ok: true, filename, backups: trimmed };
  }

  return { ok: true, filename, backups: history };
}

export async function handleScheduledBackup(event, env) {
  try {
    const stored = await db.getSettings(env.DB);
    const schedule = SCHEDULES.includes(stored.telegram_schedule) ? stored.telegram_schedule : "off";
    if (schedule === "off") return;

    const token = cleanToken(stored.telegram_bot_token);
    const chatId = cleanChatId(stored.telegram_chat_id);
    if (!token || !chatId) return;

    // Cron runs at 00:00 and 12:00 UTC (03:30 and 15:30 Tehran).
    // For 24h mode, run only on the 00:00 UTC (03:30 Tehran) tick.
    if (schedule === "24h") {
      const hourUtc = new Date(event && event.scheduledTime ? event.scheduledTime : Date.now()).getUTCHours();
      if (hourUtc !== 0) return;
    }

    const res = await sendBackupToTelegram(env, { source: "scheduled" });
    if (!res.ok) {
      console.error("Scheduled Telegram backup failed:", res.error);
    }
  } catch (err) {
    console.error("Scheduled Telegram backup error:", err);
  }
}

export async function handleBackupPreferences(request, env) {
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  const updates = {};
  if (body.show_header_backup !== undefined) {
    updates.show_header_backup = body.show_header_backup === "0" || body.show_header_backup === false ? "0" : "1";
  }
  if (body.telegram_auto_send !== undefined) {
    updates.telegram_auto_send = body.telegram_auto_send === "0" || body.telegram_auto_send === false ? "0" : "1";
  }
  if (body.telegram_schedule !== undefined) {
    const sched = String(body.telegram_schedule);
    if (!SCHEDULES.includes(sched)) return fail("invalid_telegram_schedule", 400);
    updates.telegram_schedule = sched;
  }
  if (Object.keys(updates).length > 0) {
    await db.setSettings(env.DB, updates);
  }
  return json({ ok: true, ...updates });
}

export async function handleTelegram(request, env, url) {
  if (!url.pathname.startsWith("/api/telegram/")) return null;
  if (request.method !== "POST") return fail("method_not_allowed", 405);

  const path = url.pathname;

  if (path === "/api/telegram/config") {
    const body = await readJson(request);
    if (!body || typeof body !== "object") return fail("bad_request", 400);

    const token = cleanToken(body.bot_token);
    const chatId = cleanChatId(body.chat_id);
    const groupChatId = body.group_chat_id !== undefined ? cleanChatId(body.group_chat_id) : "";
    const invoiceTarget = body.invoice_target !== undefined ? String(body.invoice_target) : "both";

    if (token !== "" && (token.length > 150 || !TOKEN_RE.test(token))) {
      return fail("invalid_telegram_token", 400);
    }
    if (chatId !== "" && (chatId.length > 64 || !CHAT_ID_RE.test(chatId))) {
      return fail("invalid_telegram_chat_id", 400);
    }
    if (groupChatId !== "" && (groupChatId.length > 64 || !CHAT_ID_RE.test(groupChatId))) {
      return fail("invalid_telegram_chat_id", 400);
    }
    if (!INVOICE_TARGETS.includes(invoiceTarget)) {
      return fail("invalid_setting", 400);
    }

    const updates = {
      telegram_bot_token: token,
      telegram_chat_id: chatId,
      telegram_group_chat_id: token ? groupChatId : "",
      telegram_invoice_target: groupChatId ? invoiceTarget : "private",
    };
    if (!token || !chatId) {
      updates.telegram_schedule = "off";
    }
    if (body.auto_send !== undefined) {
      updates.telegram_auto_send = body.auto_send === "0" || body.auto_send === false ? "0" : "1";
    }
    if (body.schedule !== undefined && SCHEDULES.includes(String(body.schedule))) {
      updates.telegram_schedule = token && chatId ? String(body.schedule) : "off";
    }

    await db.setSettings(env.DB, updates);

    return json({
      ok: true,
      configured: !!(token && chatId),
      invoice_target: updates.telegram_invoice_target,
    });
  }

  if (path === "/api/telegram/detect-chat") {
    const body = (await readJson(request)) || {};
    const stored = await db.getSettings(env.DB);
    const token = cleanToken(body.bot_token !== undefined ? body.bot_token : stored.telegram_bot_token);
    const wantGroup = body.kind === "group";
    if (!token || token.length > 150 || !TOKEN_RE.test(token)) {
      return fail("invalid_telegram_token", 400);
    }

    let tg;
    try {
      tg = await callTelegramJson(token, "getUpdates", { limit: 30 });
    } catch (err) {
      console.error("Telegram getUpdates network error:", err);
      return fail("telegram_api_error", 502);
    }
    if (!tg.ok || !Array.isArray(tg.data && tg.data.result)) {
      console.error("Telegram getUpdates error:", tg.data);
      return fail("telegram_api_error", 400);
    }

    const updates = tg.data.result;
    let foundChat = null;
    for (let i = updates.length - 1; i >= 0; i -= 1) {
      const u = updates[i];
      const msg = u && (u.message || u.edited_message || u.channel_post || u.my_chat_member);
      const chat = msg && msg.chat;
      if (!chat || chat.id === undefined) continue;
      const isGroup = chat.type === "group" || chat.type === "supergroup";
      if (wantGroup) {
        if (isGroup) { foundChat = chat; break; }
      } else if (chat.type === "private") {
        foundChat = chat;
        break;
      }
    }
    if (!foundChat && !wantGroup) {
      for (let i = updates.length - 1; i >= 0; i -= 1) {
        const u = updates[i];
        const msg = u && (u.message || u.edited_message || u.channel_post || u.my_chat_member);
        if (msg && msg.chat && msg.chat.id !== undefined) {
          foundChat = msg.chat;
          break;
        }
      }
    }

    if (!foundChat) return fail(wantGroup ? "telegram_no_group_updates" : "telegram_no_updates", 400);
    const chatName =
      foundChat.title ||
      [foundChat.first_name, foundChat.last_name].filter(Boolean).join(" ") ||
      (foundChat.username ? "@" + foundChat.username : "");

    return json({
      ok: true,
      chat_id: String(foundChat.id),
      chat_name: chatName,
    });
  }

  if (path === "/api/telegram/test") {
    const body = (await readJson(request)) || {};
    const stored = await db.getSettings(env.DB);
    const token = cleanToken(body.bot_token !== undefined ? body.bot_token : stored.telegram_bot_token);
    const chatId = cleanChatId(body.chat_id !== undefined ? body.chat_id : stored.telegram_chat_id);

    if (!token || token.length > 150 || !TOKEN_RE.test(token)) {
      return fail("invalid_telegram_token", 400);
    }
    if (!chatId || chatId.length > 64 || !CHAT_ID_RE.test(chatId)) {
      return fail("invalid_telegram_chat_id", 400);
    }

    const title = stored.workshop_name || stored.app_title || "دفتر کل";
    const text = `✅ اتصال «${title}» به ربات تلگرام با موفقیت برقرار شد.`;

    let tg;
    try {
      tg = await callTelegramJson(token, "sendMessage", { chat_id: chatId, text });
    } catch (err) {
      console.error("Telegram sendMessage network error:", err);
      return fail("telegram_send_failed", 502);
    }
    if (!tg.ok) {
      console.error("Telegram sendMessage error:", tg.data);
      return fail("telegram_send_failed", 400);
    }
    return json({ ok: true });
  }

  if (path === "/api/telegram/send-backup") {
    const res = await sendBackupToTelegram(env, { source: "manual" });
    if (!res.ok) {
      return fail(res.error, res.error === "telegram_not_configured" ? 400 : 502);
    }
    return json({ ok: true, filename: res.filename, backups: res.backups });
  }

  if (path === "/api/telegram/send-document") {
    const stored = await db.getSettings(env.DB);
    const token = cleanToken(stored.telegram_bot_token);
    const chatId = cleanChatId(stored.telegram_chat_id);
    const groupChatId = cleanChatId(stored.telegram_group_chat_id);
    const invoiceTarget = INVOICE_TARGETS.includes(stored.telegram_invoice_target) ? stored.telegram_invoice_target : "both";
    let rawTargets = [];
    if (invoiceTarget === "private") {
      rawTargets = [chatId];
    } else if (invoiceTarget === "group") {
      rawTargets = groupChatId ? [groupChatId] : [chatId];
    } else {
      rawTargets = [chatId, groupChatId];
    }
    const targets = [...new Set(rawTargets.filter(Boolean))];
    if (!token || targets.length === 0) return fail("telegram_not_configured", 400);

    let formIn;
    try {
      formIn = await request.formData();
    } catch {
      return fail("bad_request", 400);
    }
    const files = formIn.getAll("file").filter((f) => f && typeof f === "object" && typeof f.arrayBuffer === "function");
    if (files.length === 0 || files.length > 10) return fail("bad_request", 400);
    const caption = String(formIn.get("caption") || "").slice(0, 900);

    let sentTargets = 0;
    for (const targetId of targets) {
      let targetOk = true;
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i];
        const isImage = typeof f.type === "string" && (f.type === "image/png" || f.type === "image/jpeg");
        const method = isImage ? "sendPhoto" : "sendDocument";
        const field = isImage ? "photo" : "document";

        const tgForm = new FormData();
        tgForm.append("chat_id", targetId);
        tgForm.append(field, f, f.name || (isImage ? "page.png" : "document.pdf"));
        if (i === 0 && caption) tgForm.append("caption", caption);

        try {
          const tgRes = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
            method: "POST",
            body: tgForm,
          });
          const tgData = await tgRes.json().catch(() => null);
          if (!tgRes.ok || !tgData || tgData.ok !== true) {
            console.error(`Telegram ${method} failed for ${targetId}:`, tgData);
            targetOk = false;
            break;
          }
        } catch (err) {
          console.error(`Telegram ${method} network error for ${targetId}:`, err);
          targetOk = false;
          break;
        }
      }
      if (targetOk) sentTargets += 1;
    }

    if (sentTargets === 0) return fail("telegram_send_failed", 502);
    return json({ ok: true, sentTargets, totalTargets: targets.length });
  }

  if (path === "/api/telegram/restore") {
    const body = await readJson(request);
    if (!body || body.confirm !== true || typeof body.file_id !== "string" || !body.file_id) {
      return fail("bad_request", 400);
    }
    const stored = await db.getSettings(env.DB);
    const token = cleanToken(stored.telegram_bot_token);
    if (!token) return fail("telegram_not_configured", 400);

    const history = parseTelegramBackups(stored.telegram_backups);
    const entry = history.find((x) => x.file_id === body.file_id);
    if (!entry) return fail("telegram_file_not_found", 404);

    let tgFile;
    try {
      tgFile = await callTelegramJson(token, "getFile", { file_id: entry.file_id });
    } catch (err) {
      console.error("Telegram getFile network error:", err);
      return fail("telegram_restore_failed", 502);
    }
    const filePath = tgFile.ok && tgFile.data && tgFile.data.result && tgFile.data.result.file_path;
    if (!filePath) {
      console.error("Telegram getFile error:", tgFile.data);
      return fail("telegram_file_not_found", 404);
    }

    let backupData;
    try {
      const fileRes = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
      if (!fileRes.ok) return fail("telegram_restore_failed", 502);
      backupData = await fileRes.json();
    } catch (err) {
      console.error("Telegram file download/parse error:", err);
      return fail("telegram_restore_failed", 502);
    }

    return await applyRestoreBackup(env, backupData);
  }

  return null;
}
