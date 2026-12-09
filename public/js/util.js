import { isoToJalali } from "./jalali.js";
import { t, getLang, isRtl, setLang, EN_MONTHS } from "./i18n.js";
export { t, getLang, isRtl, setLang, EN_MONTHS };

// public/js/util.js
// Small helpers: DOM builder, Persian digits, number/money formatting, messages.

// ---------- DOM builder (never uses innerHTML, so user text can't inject HTML) ----------
export function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  let deferredValue;
  if (props) {
    for (const key of Object.keys(props)) {
      const v = props[key];
      if (v === null || v === undefined || v === false) continue;
      if (key === "class") node.className = v;
      else if (key === "value") deferredValue = v;
      else if (key.startsWith("on") && typeof v === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), v);
      } else node.setAttribute(key, v === true ? "" : v);
    }
  }
  append(node, kids);
  if (deferredValue !== undefined) node.value = deferredValue; // after <option>s exist
  return node;
}

export function append(node, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    node.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

// ---------- Digits ----------
export function jalaliText(iso) {
  if (getLang() === "en") return String(iso || "");
  return toFaDigits(isoToJalali(iso));
}

export function toFaDigits(value) {
  const s = String(value === null || value === undefined ? "" : value);
  if (getLang() === "en") return s;
  return s.replace(/[0-9]/g, (d) =>
    String.fromCharCode(0x06f0 + Number(d))
  );
}

export function normalizeDigits(value) {
  return String(value)
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660));
}

// ---------- Numbers and money ----------
const nfFa = new Intl.NumberFormat("fa-IR");
const nfEn = new Intl.NumberFormat("en-US");

export function formatNumber(n) {
  return (getLang() === "en" ? nfEn : nfFa).format(n);
}

// Money is ALWAYS stored as integer Toman. The display currency (Toman or Rial) comes from
// the settings: Rial shows the amount x 10. Everything the user types is read in the
// display currency (in Rial it must be a multiple of 10, because the database keeps Toman).
let currency = "toman";

export function setCurrency(value) {
  currency = value === "rial" ? "rial" : "toman";
}

const THEME_META_COLOR = {
  warm: "#a0642a",
  ocean: "#1b6ca8",
  forest: "#217a52",
  slate: "#46566a",
  plum: "#7a3f80",
};

export function applyTheme(theme) {
  const t = THEME_META_COLOR[theme] ? theme : "ocean";
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = t;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_META_COLOR[t]);
  }
}

export function getEffectiveAppTitle(title) {
  const raw = (title !== undefined ? title : appDefaults.app_title || "").trim();
  if (!raw || (getLang() === "en" && raw === "دفتر کل")) {
    return getLang() === "en" ? "Daftar" : "دفتر کل";
  }
  return toFaDigits(raw);
}

export function applyAppTitle(title) {
  const clean = getEffectiveAppTitle(title);
  if (typeof document !== "undefined") {
    document.title = clean;
    const el = document.querySelector(".header-title");
    if (el && !el.querySelector("img.header-logo")) el.textContent = clean;
  }
}

export function applyHeaderBranding(settings, workshopLogo = "") {
  if (typeof document === "undefined") return;
  const s = settings || appDefaults;
  const mode = s.home_header_mode || "workshop";
  const wName = (s.workshop_name || "").trim();
  const appTitle = getEffectiveAppTitle(s.app_title);
  const el = document.querySelector(".header-title");
  if (mode === "logo" && workshopLogo) {
    document.title = wName || appTitle;
    if (el) {
      el.replaceChildren(h("img", { class: "header-logo", src: workshopLogo, alt: wName || appTitle }));
    }
    return;
  }
  const textTitle = (mode === "workshop" || mode === "logo") && wName ? toFaDigits(wName) : appTitle;
  document.title = textTitle;
  if (el) el.textContent = textTitle;
}

export const HOME_SHORTCUTS_CATALOG = [
  { id: "purchase", href: "#/invoices/new/purchase", icon: "🛒", label: "ثبت فاکتور خرید" },
  { id: "returns", href: "#/returns", icon: "↩️", label: "مرجوعی فروش" },
  { id: "stock", href: "#/stock", icon: "🏬", label: "انبارداری" },
  { id: "products", href: "#/products", icon: "📦", label: "کالاها" },
  { id: "accounts", href: "#/accounts", icon: "📒", label: "بدهکار و بستانکار" },
  { id: "expenses", href: "#/expenses", icon: "💸", label: "هزینه‌های عمومی" },
  { id: "employees", href: "#/employees", icon: "👷", label: "کارکنان و حقوق" },
  { id: "reports", href: "#/reports", icon: "📊", label: "گزارش‌ها و آمار" },
];

export const DEFAULT_HOME_SECTIONS = [
  { id: "summary", label: "خلاصه ماه" },
  { id: "shortcuts", label: "دسترسی سریع" },
  { id: "pending", label: "موارد نیازمند پیگیری" },
];

export function parseHomeSections(raw) {
  const byId = new Map(DEFAULT_HOME_SECTIONS.map((s) => [s.id, s]));
  const out = [];
  const seen = new Set();
  if (typeof raw === "string" && raw.trim()) {
    for (const id of raw.split(",").map((x) => x.trim())) {
      if (byId.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(byId.get(id));
      }
    }
  }
  for (const s of DEFAULT_HOME_SECTIONS) {
    if (!seen.has(s.id)) out.push(s);
  }
  return out.map((s) => ({ ...s, label: t(s.label) }));
}

export function parseHomeShortcuts(raw) {
  const byId = new Map(HOME_SHORTCUTS_CATALOG.map((x) => [x.id, x]));
  const out = [];
  const seen = new Set();
  if (typeof raw === "string" && raw.trim()) {
    for (const part of raw.split(",")) {
      const [id, flag] = part.split(":");
      const item = byId.get(id);
      if (item && !seen.has(id)) {
        seen.add(id);
        out.push({ ...item, on: flag !== "0" });
      }
    }
  }
  for (const item of HOME_SHORTCUTS_CATALOG) {
    if (!seen.has(item.id)) out.push({ ...item, on: true });
  }
  return out.map((x) => ({ ...x, label: t(x.label) }));
}

let lastSubnavGroup = null;
let lastSubnavIndex = -1;

export function resetSubnavState() {
  lastSubnavGroup = null;
  lastSubnavIndex = -1;
}

export function renderSubnav(items, activeKey) {
  const groupKey = items.map(([k]) => k).join("|");
  const idx = items.findIndex(([k]) => k === activeKey);
  let sameGroup = false;
  let dir = "";
  if (lastSubnavGroup === groupKey && lastSubnavIndex >= 0 && idx >= 0 && lastSubnavIndex !== idx) {
    sameGroup = true;
    dir = idx > lastSubnavIndex ? "left" : "right";
  }
  lastSubnavGroup = groupKey;
  lastSubnavIndex = idx;

  const view = document.getElementById("view");
  if (view) {
    view.classList.remove("tab-slide-left", "tab-slide-right");
    if (sameGroup && dir) view.classList.add("tab-slide-" + dir);
  }

  return h("nav", { class: "subnav" + (sameGroup ? " no-anim" : "") },
    items.map(([key, href, label]) =>
      h("a", { class: "subnav-item" + (key === activeKey ? " active" : ""), href }, label)
    )
  );
}

const appDefaults = {
  default_show_balance: true,
  default_return_credit_damaged: true,
  default_payment_method: "cash",
  default_paper_size: "a4",
  default_output_format: "pdf",
  default_unit: "عدد",
  default_vat_percent: 0,
  theme: "ocean",
  app_title: "دفتر کل",
  workshop_name: "",
  language: "fa",
  home_header_mode: "workshop",
  onboarding_done: "0",
  home_shortcuts: "",
  last_backup_at: "",
  show_header_backup: true,
  telegram_configured: false,
  telegram_auto_send: true,
  telegram_schedule: "off",
  telegram_invoice_target: "both",
};

export function setAppDefaults(s) {
  if (!s || typeof s !== "object") return;
  if (s.currency) setCurrency(s.currency);
  if (s.offline_kill_switch !== undefined) appDefaults.offline_kill_switch = s.offline_kill_switch === "1" ? "1" : "0";
  if (s.default_show_balance !== undefined) appDefaults.default_show_balance = s.default_show_balance !== "0";
  if (s.default_return_credit_damaged !== undefined) appDefaults.default_return_credit_damaged = s.default_return_credit_damaged !== "0";
  if (["cash", "card", "other"].includes(s.default_payment_method)) appDefaults.default_payment_method = s.default_payment_method;
  if (["a4", "a5"].includes(s.default_paper_size)) appDefaults.default_paper_size = s.default_paper_size;
  if (["pdf", "png"].includes(s.default_output_format)) appDefaults.default_output_format = s.default_output_format;
  if (typeof s.default_unit === "string" && s.default_unit.trim()) appDefaults.default_unit = s.default_unit.trim();
  if (s.default_vat_percent !== undefined) {
    const v = Number(s.default_vat_percent);
    if (Number.isInteger(v) && v >= 0 && v <= 100) appDefaults.default_vat_percent = v;
  }
  if (s.theme !== undefined) {
    appDefaults.theme = THEME_META_COLOR[s.theme] ? s.theme : "ocean";
    applyTheme(appDefaults.theme);
  }
  if (s.language === "fa" || s.language === "en") {
    appDefaults.language = s.language;
    setLang(s.language);
  }
  if (typeof s.workshop_name === "string") {
    appDefaults.workshop_name = s.workshop_name.trim();
  }
  if (["workshop", "app", "logo"].includes(s.home_header_mode)) {
    appDefaults.home_header_mode = s.home_header_mode;
  }
  if (s.onboarding_done !== undefined) {
    appDefaults.onboarding_done = s.onboarding_done === "1" ? "1" : "0";
  }
  if (s.app_title !== undefined) {
    if (typeof s.app_title === "string" && s.app_title.trim()) {
      appDefaults.app_title = s.app_title.trim();
    } else {
      appDefaults.app_title = "دفتر کل";
    }
    applyAppTitle(appDefaults.app_title);
  }
  if (typeof s.home_shortcuts === "string") {
    appDefaults.home_shortcuts = s.home_shortcuts;
  }
  if (typeof s.last_backup_at === "string") {
    appDefaults.last_backup_at = s.last_backup_at;
  }
  if (s.show_header_backup !== undefined) {
    appDefaults.show_header_backup = s.show_header_backup !== "0";
  }
  if (s.telegram_bot_token !== undefined || s.telegram_chat_id !== undefined) {
    appDefaults.telegram_configured = !!(s.telegram_bot_token && s.telegram_chat_id);
  }
  if (s.telegram_auto_send !== undefined) {
    appDefaults.telegram_auto_send = s.telegram_auto_send !== "0";
  }
  if (["off", "12h", "24h"].includes(s.telegram_schedule)) {
    appDefaults.telegram_schedule = s.telegram_schedule;
  }
  if (["private", "group", "both"].includes(s.telegram_invoice_target)) {
    appDefaults.telegram_invoice_target = s.telegram_invoice_target;
  }
}

export function getAppDefaults() {
  return { ...appDefaults };
}

export function currencyLabel() {
  return t(currency === "rial" ? "ریال" : "تومان");
}

// Toman amount -> number in the display currency.
export function displayAmount(toman) {
  return currency === "rial" ? toman * 10 : toman;
}

// Number with separators in the display currency, without the currency name.
export function formatAmount(toman) {
  return formatNumber(displayAmount(toman));
}

export function formatMoney(toman) {
  return formatAmount(toman) + " " + currencyLabel();
}

// Reads a money amount typed by the user in the display currency and returns Toman.
// Empty text means 0. Returns NaN if invalid (also when Rial is not a multiple of 10).
export function parseMoneyInput(text) {
  const n = parseAmount(text);
  if (Number.isNaN(n)) return NaN;
  if (currency === "rial") return n % 10 === 0 ? n / 10 : NaN;
  return n;
}

// Reads an amount typed by the user (Persian/English digits, with or without separators).
// Empty text means 0. Returns NaN if the text is not a valid non-negative whole number.
export function parseAmount(text) {
  const clean = normalizeDigits(text).replace(/[,\u060C\u066C\s]/g, "");
  if (clean === "") return 0;
  if (!/^\d+$/.test(clean)) return NaN;
  return Number(clean);
}

// Quantities are stored as integer thousandths ("milli-units"): 2.5 meters = 2500.
// Reads a quantity typed by the user (Persian/English digits, decimal point . or / or ٫).
// Returns an integer in milli-units, or NaN if invalid (empty text gives 0).
export function parseQty(text) {
  const clean = normalizeDigits(text)
    .replace(/[,\u060C\u066C\s]/g, "")
    .replace(/[\u066B\/]/g, ".");
  if (clean === "") return 0;
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(clean);
  if (!m) return NaN;
  return Number(m[1]) * 1000 + Number(((m[2] || "") + "000").slice(0, 3));
}

// Balance of a person (Toman, signed): positive = he owes us ("بدهکار"), negative = we owe him
// ("بستانکار"), zero = settled. Returns e.g. "۱۲۰٬۰۰۰ تومان بدهکار".
export function balanceLabel(balance) {
  return t(balance > 0 ? "بدهکار" : balance < 0 ? "بستانکار" : "تسویه");
}

export function balanceText(balance) {
  if (balance === 0) return t("صفر (تسویه)");
  return formatMoney(Math.abs(balance)) + " " + balanceLabel(balance);
}

// A percent stored in thousandths (12500 = 12.5%) as text like "۱۲٫۵٪".
export function formatPercent(milli) {
  return formatQty(milli) + (getLang() === "en" ? "%" : "٪");
}

export function formatQty(milli) {
  const sign = milli < 0 ? "\u2212" : "";
  const abs = Math.abs(milli);
  const whole = Math.trunc(abs / 1000);
  const frac = abs % 1000;
  let out = formatNumber(whole);
  if (frac !== 0) out += (getLang() === "en" ? "." : "\u066B") + toFaDigits(String(frac).padStart(3, "0").replace(/0+$/, ""));
  return sign + out;
}

// ---------- Messages ----------
const ERRORS = {
  invalid_credentials: "نام کاربری یا رمز عبور درست نیست.",
  too_many_attempts: "تعداد تلاش‌های ناموفق زیاد بود. ۱۵ دقیقه بعد دوباره امتحان کنید.",
  bad_setup_code: "کد راه‌اندازی درست نیست.",
  setup_code_not_configured: "کد راه‌اندازی هنوز در Cloudflare ساخته نشده است.",
  already_setup: "حساب قبلاً ساخته شده است. صفحه را دوباره باز کنید.",
  weak_password: "رمز عبور باید حداقل ۸ حرف باشد.",
  invalid_username: "نام کاربری باید بین ۳ تا ۴۰ حرف باشد.",
  forbidden: "درخواست مجاز نیست.",
  server_error: "خطای سرور. کمی بعد دوباره امتحان کنید.",
  network_error: "ارتباط با سرور برقرار نشد. اینترنت را بررسی کنید.",
  not_found: "مورد پیدا نشد.",
  invalid_name: "نام باید بین ۱ تا ۱۰۰ حرف باشد.",
  duplicate_name: "کالایی با این نام قبلاً ثبت شده است.",
  invalid_kind: "نوع کالا را انتخاب کنید.",
  kind_locked: "نوع کالا پس از ثبت قابل تغییر نیست.",
  invalid_unit: "واحد باید بین ۱ تا ۲۰ حرف باشد.",
  invalid_price: "مبلغ معتبر نیست. (در حالت ریال، مبلغ باید مضرب ۱۰ باشد.)",
  invalid_note: "توضیحات حداکثر ۵۰۰ حرف می‌تواند باشد.",
  invalid_variant: "نام هر تنوع باید بین ۱ تا ۶۰ حرف باشد.",
  duplicate_variant: "نام تنوع‌ها نباید تکراری باشد.",
  too_many_variants: "حداکثر ۵۰ تنوع برای هر کالا مجاز است.",
  invalid_role: "نقش شخص (مشتری یا تأمین‌کننده) را انتخاب کنید.",
  choose_one_role: "یک شخص فقط می‌تواند مشتری یا تأمین‌کننده باشد، نه هر دو.",
  invalid_phone: "شماره تلفن فقط می‌تواند عدد، + و - داشته باشد (حداکثر ۳۰ نویسه).",
  invalid_national_id: "کد ملی / شناسه حداکثر ۲۰ نویسه می‌تواند باشد.",
  invalid_address: "آدرس حداکثر ۳۰۰ حرف می‌تواند باشد.",
  invalid_type: "نوع فاکتور معتبر نیست.",
  invalid_date: "تاریخ معتبر نیست. مثال درست: ۱۴۰۵/۰۹/۰۷",
  party_required: "طرف حساب را انتخاب کنید.",
  invalid_party: "طرف حساب انتخاب‌شده برای این فاکتور مجاز نیست.",
  no_items: "حداقل یک ردیف کالا لازم است.",
  too_many_items: "حداکثر ۶۰ ردیف در هر فاکتور مجاز است.",
  invalid_item: "یکی از کالاهای انتخاب‌شده معتبر نیست یا بایگانی شده است.",
  invalid_qty: "مقدار هر ردیف باید بیشتر از صفر باشد.",
  wrong_item_kind: "در فاکتور خرید فقط مواد اولیه و در فاکتور فروش فقط محصولات نهایی مجاز است.",
  invalid_discount: "تخفیف معتبر نیست (نمی‌تواند از جمع فاکتور بیشتر باشد).",
  invalid_vat: "درصد مالیات باید عددی بین ۰ تا ۱۰۰ باشد.",
  amount_too_large: "مبلغ فاکتور بیش از حد بزرگ است.",
  already_void: "این فاکتور باطل شده و قابل تغییر نیست.",
  edit_not_allowed: "فقط فاکتور فروش قابل ویرایش است.",
  fiscal_year_changed: "تاریخ جدید باید در همان سال مالی فاکتور باشد. برای تغییر سال، فاکتور را باطل و دوباره ثبت کنید.",
  stock_not_zero: "این کالا هنوز موجودی دارد. اول موجودی را با «تعدیل موجودی» صفر کنید.",
  no_change: "موجودی جدید با موجودی فعلی یکی است.",
  invalid_setting: "مقدار یکی از تنظیمات معتبر نیست.",
  not_a_backup: "این فایل، فایل پشتیبان این برنامه نیست.",
  unsupported_backup_version: "نسخهٔ این فایل پشتیبان پشتیبانی نمی‌شود.",
  invalid_backup: "فایل پشتیبان خراب یا ناقص است. اطلاعات شما تغییری نکرد.",
  backup_too_big: "فایل پشتیبان برای بازیابی از این مسیر بیش از حد بزرگ است.",
  fiscal_year_closed: "این سال مالی بسته شده است و امکان ثبت سند در آن وجود ندارد.",
  reset_failed: "پاک‌سازی انجام نشد. اطلاعات شما تغییری نکرد.",
  restore_failed: "بازیابی انجام نشد. اطلاعات شما تغییری نکرد.",
  invalid_direction: "نوع پرداخت معتبر نیست.",
  invalid_method: "روش پرداخت را انتخاب کنید.",
  invalid_amount: "مبلغ باید یک عدد صحیح بزرگ‌تر از صفر باشد. (در حالت ریال، مضرب ۱۰)",
  invalid_invoice: "فاکتور انتخاب‌شده با این شخص یا این نوع پرداخت جور نیست.",
  invalid_opening_balance: "مانده اول دوره معتبر نیست.",
  invalid_price_change: "مقدار تغییر قیمت معتبر نیست.",
  invalid_rounding: "مقدار گرد کردن معتبر نیست.",
  invalid_condition: "وضعیت سلامت کالا معتبر نیست.",
  invalid_contract_type: "نوع قرارداد را انتخاب کنید.",
  invalid_employee: "کارمند معتبر نیست.",
  invalid_title: "عنوان معتبر نیست (حداکثر ۱۲۰ حرف).",
  wrong_current_password: "رمز عبور فعلی درست نیست.",
  invalid_telegram_token: "توکن ربات تلگرام معتبر نیست. نمونه درست: 123456789:ABCdef...",
  invalid_telegram_chat_id: "شناسه چت (Chat ID) معتبر نیست. باید عدد باشد (یا با @ شروع شود).",
  telegram_not_configured: "ابتدا ربات تلگرام را در پایین همین صفحه متصل کنید.",
  telegram_no_updates: "پیامی برای ربات پیدا نشد. ابتدا در تلگرام به ربات خود یک پیام (مثلاً /start) بفرستید و دوباره امتحان کنید.",
  telegram_api_error: "خطا در ارتباط با تلگرام. توکن ربات را بررسی کنید.",
  offline_mode_blocked: "برنامه در حالت قطع کامل اینترنت است.",
  telegram_send_failed: "ارسال به تلگرام انجام نشد. توکن، شناسه چت و دسترسی ربات را بررسی کنید.",
  invalid_telegram_schedule: "بازهٔ زمان‌بندی تلگرام معتبر نیست.",
  telegram_file_not_found: "این فایل پشتیبان در تلگرام پیدا نشد یا منقضی شده است.",
  telegram_restore_failed: "دریافت یا خواندن فایل پشتیبان از تلگرام ناموفق بود.",
  telegram_no_group_updates: "گروهی برای ربات پیدا نشد. ابتدا ربات را به گروه اضافه کنید (یا در گروه یک پیام بفرستید) و دوباره امتحان کنید.",
};

export function errorText(code) {
  return t(ERRORS[code] || "خطایی رخ داد. دوباره امتحان کنید.");
}

export function toast(text) {
  const el = h("div", { class: "toast" }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

// ---------------------------------------------------------------------------
// Route UI state persistence (search/filters preserved on Back navigation)
// ---------------------------------------------------------------------------
const ROUTE_STATE_PREFIX = "ledger_ui_state:";

export function saveRouteState(key, data) {
  try {
    sessionStorage.setItem(ROUTE_STATE_PREFIX + key, JSON.stringify(data));
  } catch {}
}

export function loadRouteState(key) {
  try {
    const raw = sessionStorage.getItem(ROUTE_STATE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearAllRouteStates() {
  try {
    const toRemove = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(ROUTE_STATE_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) sessionStorage.removeItem(k);
  } catch {}
}

export function createSearchToggle({ value = "", placeholder = t("جستجو…"), onInput }) {
  let open = !!(value && value.trim());
  const input = h("input", {
    type: "search",
    class: "search",
    placeholder,
    value,
    oninput: (e) => onInput && onInput(e.target.value),
  });
  const bar = h("div", { class: "search-expand" + (open ? " open" : "") }, input);
  const btn = h("button", {
    type: "button",
    class: "icon-btn" + (open ? " active" : ""),
    "aria-label": t("جستجو"),
    title: t("جستجو"),
    onclick: () => {
      open = !open;
      bar.classList.toggle("open", open);
      btn.classList.toggle("active", open);
      if (open) {
        setTimeout(() => input.focus(), 60);
      } else if (input.value !== "") {
        input.value = "";
        if (onInput) onInput("");
      }
    },
  });
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  return { button: btn, bar, input };
}

// Placeholder lines / list cards shown while data loads (pure CSS shimmer, see .skel in app.css).
export function skeleton(lines) {
  const w = [100, 82, 92, 70];
  const box = h("div", { class: "skel-box", "aria-busy": "true" });
  for (let i = 0; i < (lines || 3); i++) box.append(h("div", { class: "skel", style: "width:" + w[i % w.length] + "%" }));
  return box;
}

export function skeletonList(count = 5) {
  const widths = [
    ["52%", "36%", "74px"],
    ["64%", "44%", "86px"],
    ["46%", "32%", "68px"],
    ["58%", "40%", "80px"],
    ["50%", "35%", "72px"],
  ];
  const items = [];
  for (let i = 0; i < count; i++) {
    const [w1, w2, ws] = widths[i % widths.length];
    items.push(
      h("div", { class: "item skel-item", "aria-busy": "true" },
        h("div", { class: "skel-item-main" },
          h("div", { class: "skel skel-title", style: "width:" + w1 }),
          h("div", { class: "skel skel-sub", style: "width:" + w2 })
        ),
        h("div", { class: "item-side" },
          h("div", { class: "skel skel-side", style: "width:" + ws })
        )
      )
    );
  }
  return items;
}

// In-app async confirmation dialog (avoids native window.confirm focus bugs on Windows Electron).
export function confirmModal(message, opts = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey);
      backdrop.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === "Escape") finish(false);
    };
    const backdrop = h("div", { class: "modal-backdrop" });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(false);
    });
    const confirmBtn = h("button", {
      type: "button",
      class: "btn " + (opts.danger === false ? "btn-primary" : "btn-danger"),
      onclick: () => finish(true),
    }, opts.confirmText || t("تأیید"));
    const cancelBtn = h("button", {
      type: "button",
      class: "btn",
      onclick: () => finish(false),
    }, opts.cancelText || t("انصراف"));
    backdrop.append(
      h("div", { class: "modal-sheet", role: "dialog", "aria-modal": "true" },
        h("p", { style: "margin:0 0 14px;white-space:pre-line;line-height:1.7" }, message),
        h("div", { class: "btn-row" }, cancelBtn, confirmBtn)
      )
    );
    document.addEventListener("keydown", onKey);
    document.body.append(backdrop);
    confirmBtn.focus();
  });
}
