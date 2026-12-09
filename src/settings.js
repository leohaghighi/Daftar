// src/settings.js
// API handler for settings (seller info, bank info, app defaults, currency, logo/signature).
//
//   GET /api/settings   -> { ok, settings: { ... } }  (defaults filled in)
//   PUT /api/settings   { ... }  (images are optional: omit unchanged images to keep requests tiny)

import * as db from "./db.js";
import { json, fail, readJson } from "./http.js";
import { normalizeText } from "./util.js";

const TEXT_KEYS = {
  workshop_name: 100,
  workshop_phone: 60,
  workshop_address: 300,
  workshop_id: 40,
  invoice_footer: 200,
  bank_card: 40,
  bank_account: 40,
  bank_sheba: 50,
  bank_owner: 100,
  default_unit: 20,
  app_title: 50,
  home_shortcuts: 300,
  home_sections: 100,
};
const IMAGE_KEYS = { workshop_logo: 400000, workshop_signature: 400000 };
const CURRENCIES = ["toman", "rial"];
const BOOL_KEYS = {
  default_show_balance: "1",
  default_return_credit_damaged: "1",
  onboarding_done: "0",
};
const METHODS = ["cash", "card", "other"];
const PAPER_SIZES = ["a4", "a5"];
const OUTPUT_FORMATS = ["pdf", "png"];
const THEMES = ["warm", "ocean", "forest", "slate", "plum"];
const LANGUAGES = ["fa", "en"];
const HOME_HEADER_MODES = ["workshop", "app", "logo"];

export function withDefaults(stored) {
  const out = {
    currency: "toman",
    default_show_balance: "1",
    default_return_credit_damaged: "1",
    default_payment_method: "cash",
    default_paper_size: "a4",
    default_output_format: "pdf",
    default_vat_percent: "0",
    theme: "ocean",
    language: "fa",
    home_header_mode: "workshop",
    onboarding_done: "0",
    last_backup_at: "",
    telegram_bot_token: "",
    telegram_chat_id: "",
    telegram_group_chat_id: "",
    telegram_invoice_target: "both",
    telegram_auto_send: "1",
    telegram_schedule: "off",
    telegram_backups: "[]",
    show_header_backup: "1",
  };
  for (const key of Object.keys(TEXT_KEYS)) out[key] = key === "default_unit" ? "عدد" : key === "app_title" ? "دفتر کل" : "";
  for (const key of Object.keys(out)) {
    if (typeof stored[key] === "string" && (stored[key] !== "" || (key !== "default_unit" && key !== "app_title"))) {
      out[key] = stored[key];
    }
  }
  if (!CURRENCIES.includes(out.currency)) out.currency = "toman";
  if (!METHODS.includes(out.default_payment_method)) out.default_payment_method = "cash";
  if (!PAPER_SIZES.includes(out.default_paper_size)) out.default_paper_size = "a4";
  if (!OUTPUT_FORMATS.includes(out.default_output_format)) out.default_output_format = "pdf";
  if (!THEMES.includes(out.theme)) out.theme = "ocean";
  if (!LANGUAGES.includes(out.language)) out.language = "fa";
  if (!HOME_HEADER_MODES.includes(out.home_header_mode)) out.home_header_mode = "workshop";
  if (out.onboarding_done !== "1") out.onboarding_done = "0";
  return out;
}

export async function handleSettings(request, env, url) {
  if (url.pathname === "/api/settings/images") {
    if (request.method !== "GET") return fail("method_not_allowed", 405);
    const stored = await db.getWorkshopImages(env.DB);
    return json({
      ok: true,
      workshop_logo: typeof stored.workshop_logo === "string" ? stored.workshop_logo : "",
      workshop_signature: typeof stored.workshop_signature === "string" ? stored.workshop_signature : "",
    });
  }
  if (url.pathname !== "/api/settings") return null;

  if (request.method === "GET") {
    return json({ ok: true, settings: withDefaults(await db.getSettings(env.DB, { excludeImages: true })) });
  }
  if (request.method !== "PUT") return fail("method_not_allowed", 405);

  const body = await readJson(request);
  if (!body || typeof body !== "object") return fail("bad_request", 400);

  const values = {};
  for (const key of Object.keys(TEXT_KEYS)) {
    if (body[key] === undefined && (key === "default_unit" || key === "app_title" || key === "home_shortcuts" || key === "home_sections")) continue;
    const text = normalizeText(body[key] === undefined ? "" : body[key]);
    if (key === "default_unit" && text === "") return fail("invalid_setting", 400);
    if (text.length > TEXT_KEYS[key]) return fail("invalid_setting", 400);
    values[key] = text;
  }

  // Only update images when explicitly sent, so text-only saves do not re-upload large base64 strings.
  for (const key of Object.keys(IMAGE_KEYS)) {
    if (body[key] === undefined) continue;
    const image = body[key];
    if (typeof image !== "string" || image.length > IMAGE_KEYS[key] ||
        (image !== "" && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(image))) {
      return fail("invalid_setting", 400);
    }
    values[key] = image;
  }

  if (body.currency !== undefined) {
    if (!CURRENCIES.includes(body.currency)) return fail("invalid_setting", 400);
    values.currency = body.currency;
  } else if (body.onboarding_done === undefined && body.language === undefined && body.home_header_mode === undefined) {
    return fail("invalid_setting", 400);
  }

  for (const [key, def] of Object.entries(BOOL_KEYS)) {
    if (body[key] === undefined) continue;
    const v = String(body[key]);
    if (v !== "0" && v !== "1") return fail("invalid_setting", 400);
    values[key] = v || def;
  }

  if (body.default_payment_method !== undefined) {
    if (!METHODS.includes(body.default_payment_method)) return fail("invalid_setting", 400);
    values.default_payment_method = body.default_payment_method;
  }
  if (body.default_paper_size !== undefined) {
    if (!PAPER_SIZES.includes(body.default_paper_size)) return fail("invalid_setting", 400);
    values.default_paper_size = body.default_paper_size;
  }
  if (body.default_output_format !== undefined) {
    if (!OUTPUT_FORMATS.includes(body.default_output_format)) return fail("invalid_setting", 400);
    values.default_output_format = body.default_output_format;
  }
  if (body.default_vat_percent !== undefined) {
    const vat = Number(normalizeText(body.default_vat_percent));
    if (!Number.isInteger(vat) || vat < 0 || vat > 100) return fail("invalid_setting", 400);
    values.default_vat_percent = String(vat);
  }

  if (body.theme !== undefined) {
    if (!THEMES.includes(body.theme)) return fail("invalid_setting", 400);
    values.theme = body.theme;
  }
  if (body.language !== undefined) {
    if (!LANGUAGES.includes(body.language)) return fail("invalid_setting", 400);
    values.language = body.language;
  }
  if (body.home_header_mode !== undefined) {
    if (!HOME_HEADER_MODES.includes(body.home_header_mode)) return fail("invalid_setting", 400);
    values.home_header_mode = body.home_header_mode;
  }

  await db.setSettings(env.DB, values);
  return json({ ok: true, settings: withDefaults(await db.getSettings(env.DB, { excludeImages: true })) });
}
