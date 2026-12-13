// public/js/settings.js
// Settings hub (#/settings) and dedicated sub-pages (#/settings/:section) for workshop info,
// app defaults & appearance, Telegram bot, offline kill switch, security/password, account/backup, and reset.

import { api, getWorkshopImages, clearWorkshopImagesCache } from "./api.js";
import { iconSpan } from "./icons.js";
import {
  h, toFaDigits, errorText, toast, setCurrency, setAppDefaults, getAppDefaults,
  applyTheme, applyHeaderBranding, parseHomeShortcuts, parseHomeSections, confirmModal,
} from "./util.js";

const SECTION_TITLES = {
  workshop: "مشخصات کارگاه و فاکتور",
  defaults: "پیش‌فرض‌های برنامه و ظاهر",
  telegram: "اتصال به ربات تلگرام",
  offline: "حالت کاملاً آفلاین (قطع اینترنت)",
  security: "امنیت و رمز عبور",
  account: "پشتیبان‌گیری و حساب کاربری",
  reset: "ریست اطلاعات",
};

export async function renderSettings(view, section = "") {
  if (!section) {
    renderSettingsMenu(view);
    return;
  }
  if (!SECTION_TITLES[section]) {
    renderSettingsMenu(view);
    return;
  }

  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const needImages = section === "workshop";
  const [res, imgs] = await Promise.all([
    api("/api/settings"),
    needImages ? getWorkshopImages() : Promise.resolve({}),
  ]);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
    );
    return;
  }
  const s = { ...res.settings, ...imgs };
  setAppDefaults(res.settings);

  if (section === "workshop") renderWorkshopSection(view, s);
  else if (section === "defaults") renderDefaultsSection(view, s);
  else if (section === "telegram") renderTelegramSection(view, s);
  else if (section === "offline") {
    if (!window.__daftarLocalMode) { renderSettingsMenu(view); return; }
    renderOfflineSection(view, s);
  } else if (section === "security") renderSecuritySection(view, s);
  else if (section === "account") renderAccountSection(view, s);
  else if (section === "reset") renderResetSection(view);
}

function renderSettingsMenu(view) {
  const isLocal = !!window.__daftarLocalMode;
  const row = (icon, label, href) =>
    h("a", { class: "quick-row-item", href },
      h("span", { class: "quick-row-left" }, iconSpan(icon), label),
      h("span", { class: "quick-row-arrow" }, "←")
    );

  const items = [
    row("🏪", "مشخصات کارگاه و فاکتور", "#/settings/workshop"),
    row("⚙️", "پیش‌فرض‌های برنامه و ظاهر", "#/settings/defaults"),
    row("🤖", "اتصال به ربات تلگرام", "#/settings/telegram"),
    isLocal ? row("🔌", "حالت کاملاً آفلاین (قطع اینترنت)", "#/settings/offline") : null,
    row("🔒", isLocal ? "قفل برنامه با رمز عبور" : "تغییر رمز عبور", "#/settings/security"),
    row("💾", "پشتیبان‌گیری و حساب کاربری", "#/settings/account"),
    row("⚠️", "ریست اطلاعات", "#/settings/reset"),
  ].filter(Boolean);

  view.replaceChildren(
    h("h1", { class: "page-title" }, "تنظیمات"),
    h("div", { class: "card" }, h("div", { class: "quick-list" }, ...items)),
    h("a", { class: "btn btn-block", href: "#/more" }, "بازگشت")
  );
}

// ---------------------------------------------------------------------------
// 1. Workshop & Invoice Info (#/settings/workshop)
// ---------------------------------------------------------------------------
function renderWorkshopSection(view, s) {
  const nameInput = h("input", { type: "text", value: toFaDigits(s.workshop_name), autocomplete: "off" });
  const phoneInput = h("input", { type: "text", inputmode: "tel", value: toFaDigits(s.workshop_phone), autocomplete: "off" });
  const addressInput = h("textarea", null, toFaDigits(s.workshop_address));
  const idInput = h("input", { type: "text", value: toFaDigits(s.workshop_id), autocomplete: "off" });
  const footerInput = h("input", { type: "text", value: toFaDigits(s.invoice_footer), autocomplete: "off" });
  const cardInput = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(s.bank_card), autocomplete: "off", placeholder: "مثلاً ۶۰۳۷-..." });
  const accountInput = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(s.bank_account), autocomplete: "off" });
  const shebaInput = h("input", { type: "text", value: toFaDigits(s.bank_sheba), autocomplete: "off", placeholder: "مثلاً IR..." });
  const ownerInput = h("input", { type: "text", value: toFaDigits(s.bank_owner), autocomplete: "off" });
  const logoInput = h("input", { type: "file", accept: "image/*" });
  const signatureInput = h("input", { type: "file", accept: "image/*" });
  const logoPreview = h("img", { class: "settings-image-preview", alt: "لوگوی کارگاه", hidden: !s.workshop_logo, ...(s.workshop_logo ? { src: s.workshop_logo } : {}) });
  const signaturePreview = h("img", { class: "settings-image-preview", alt: "امضای کارگاه", hidden: !s.workshop_signature, ...(s.workshop_signature ? { src: s.workshop_signature } : {}) });
  let logo = s.workshop_logo || "";
  let signature = s.workshop_signature || "";
  let logoDirty = false;
  let signatureDirty = false;
  let imageWork = Promise.resolve();

  function bindImage(input, preview, assign) {
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) { toast("لطفاً یک تصویر انتخاب کنید"); input.value = ""; return; }
      imageWork = imageWork.then(async () => {
        try {
          const data = await compressImage(file);
          assign(data);
          preview.src = data;
          preview.hidden = false;
        } catch { toast("خواندن تصویر ناموفق بود"); }
      });
    });
  }
  bindImage(logoInput, logoPreview, (value) => { logo = value; logoDirty = true; });
  bindImage(signatureInput, signaturePreview, (value) => { signature = value; signatureDirty = true; });

  const msg = h("div", { class: "msg bad" });
  const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ذخیره مشخصات کارگاه");

  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", { style: "margin-top:0" }, "نام کارگاه / فروشنده"), nameInput,
    h("label", null, "تلفن"), phoneInput,
    h("label", null, "آدرس"), addressInput,
    h("label", null, "کد اقتصادی / شناسه ملی (اختیاری)"), idInput,
    h("label", null, "متن پایین فاکتور (اختیاری)"), footerInput,
    h("div", { class: "hint" }, "مثلاً: «کالای فروخته‌شده تا ۷ روز قابل تعویض است.»"),
    h("h2", { class: "section-title" }, "اطلاعات بانکی (در پایین فاکتور فروش)"),
    h("label", null, "شماره کارت"), cardInput,
    h("label", null, "شماره حساب"), accountInput,
    h("label", null, "شماره شبا"), shebaInput,
    h("label", null, "به نام"), ownerInput,
    h("h2", { class: "section-title" }, "تصاویر فاکتور فروش"),
    h("label", null, "لوگوی کارگاه (بالای فاکتور)"), logoInput, logoPreview,
    h("button", { type: "button", class: "btn btn-small", onclick: () => { logo = ""; logoDirty = true; logoPreview.removeAttribute("src"); logoPreview.hidden = true; logoInput.value = ""; } }, "حذف لوگو"),
    h("label", null, "تصویر امضای فروشنده"), signatureInput, signaturePreview,
    h("button", { type: "button", class: "btn btn-small", onclick: () => { signature = ""; signatureDirty = true; signaturePreview.removeAttribute("src"); signaturePreview.hidden = true; signatureInput.value = ""; } }, "حذف امضا"),
    h("div", { class: "hint" }, "تصویرها هنگام ذخیره کوچک می‌شوند تا حجم فاکتور و تنظیمات سبک بماند."),
    saveButton,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    await imageWork;
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = "لطفاً صبر کنید…";
    const payload = {
      workshop_name: nameInput.value,
      workshop_phone: phoneInput.value,
      workshop_address: addressInput.value,
      workshop_id: idInput.value,
      invoice_footer: footerInput.value,
      bank_card: cardInput.value,
      bank_account: accountInput.value,
      bank_sheba: shebaInput.value,
      bank_owner: ownerInput.value,
    };
    if (logoDirty) payload.workshop_logo = logo;
    if (signatureDirty) payload.workshop_signature = signature;
    const r = await api("/api/settings", "PUT", payload);
    saveButton.disabled = false;
    if (!r.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(r.error);
      return;
    }
    if (logoDirty || signatureDirty) clearWorkshopImagesCache();
    if (logoDirty) window.__daftarWorkshopLogo = logo;
    logoDirty = false;
    signatureDirty = false;
    setAppDefaults(r.settings);
    applyHeaderBranding(r.settings, window.__daftarWorkshopLogo || logo);
    msg.textContent = "";
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("تنظیمات ذخیره شد");
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, SECTION_TITLES.workshop),
    form,
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

// ---------------------------------------------------------------------------
// 2. App Defaults & Appearance (#/settings/defaults)
// ---------------------------------------------------------------------------
function renderDefaultsSection(view, s) {
  const appTitleInput = h("input", { type: "text", value: toFaDigits(s.app_title || "دفتر کل"), autocomplete: "off", placeholder: "دفتر کل" });
  const homeHeaderModeSelect = h("select", { value: s.home_header_mode || "workshop" },
    h("option", { value: "workshop" }, "نام کارگاه (پیش‌فرض)"),
    h("option", { value: "app" }, "نام برنامه"),
    h("option", { value: "logo" }, "لوگوی کارگاه")
  );
  const currencySelect = h("select", { value: s.currency },
    h("option", { value: "toman" }, "تومان"),
    h("option", { value: "rial" }, "ریال"));
  const showBalanceDefaultBox = h("input", { type: "checkbox", checked: s.default_show_balance !== "0" });
  const returnCreditDefaultBox = h("input", { type: "checkbox", checked: s.default_return_credit_damaged !== "0" });
  const defaultMethodSelect = h("select", { value: s.default_payment_method || "cash" },
    h("option", { value: "cash" }, "نقد"),
    h("option", { value: "card" }, "کارت‌به‌کارت"),
    h("option", { value: "other" }, "سایر"));
  const defaultPaperSelect = h("select", { value: s.default_paper_size || "a4" },
    h("option", { value: "a4" }, "A4"),
    h("option", { value: "a5" }, "A5"));
  const defaultFormatSelect = h("select", { value: s.default_output_format || "pdf" },
    h("option", { value: "pdf" }, "PDF"),
    h("option", { value: "png" }, "تصویر (PNG)"));
  const defaultUnitInput = h("input", { type: "text", value: toFaDigits(s.default_unit || "عدد"), autocomplete: "off" });

  let selectedTheme = s.theme || "ocean";
  const THEME_OPTIONS = [
    ["ocean", "آبی اقیانوسی", "#1d5f8a"],
    ["warm", "قهوه‌ای کلاسیک", "#8a5a2b"],
    ["forest", "سبز جنگلی", "#236b4b"],
    ["slate", "طوسی مدرن", "#3e4c59"],
    ["plum", "بادمجانی", "#6b3a6e"],
  ];
  const themeBtns = THEME_OPTIONS.map(([id, label, color]) =>
    h("button", {
      type: "button",
      class: "theme-swatch" + (id === selectedTheme ? " active" : ""),
      onclick: () => {
        selectedTheme = id;
        applyTheme(id);
        themeBtns.forEach((b, i) => b.classList.toggle("active", THEME_OPTIONS[i][0] === id));
      },
    }, h("span", { class: "theme-dot", style: "background:" + color }), label)
  );

  let shortcutItems = parseHomeShortcuts(s.home_shortcuts || "");
  const shortcutsBox = h("div", null);
  function drawShortcutsEditor() {
    shortcutsBox.replaceChildren(
      ...shortcutItems.map((item, idx) =>
        h("div", { class: "shortcut-cfg-row" },
          h("label", null,
            h("input", {
              type: "checkbox",
              checked: item.on,
              onchange: (e) => { item.on = e.target.checked; },
            }),
            h("span", null, item.icon + " " + item.label)),
          h("div", { class: "shortcut-move-btns" },
            h("button", {
              type: "button", class: "btn btn-small", disabled: idx === 0,
              onclick: () => {
                [shortcutItems[idx - 1], shortcutItems[idx]] = [shortcutItems[idx], shortcutItems[idx - 1]];
                drawShortcutsEditor();
              },
            }, "↑"),
            h("button", {
              type: "button", class: "btn btn-small", disabled: idx === shortcutItems.length - 1,
              onclick: () => {
                [shortcutItems[idx + 1], shortcutItems[idx]] = [shortcutItems[idx], shortcutItems[idx + 1]];
                drawShortcutsEditor();
              },
            }, "↓")
          )
        )
      )
    );
  }
  drawShortcutsEditor();

  let sectionItems = parseHomeSections(s.home_sections || "");
  const sectionsBox = h("div", null);
  function drawSectionsEditor() {
    sectionsBox.replaceChildren(
      ...sectionItems.map((item, idx) =>
        h("div", { class: "shortcut-cfg-row" },
          h("span", null, item.label),
          h("div", { class: "shortcut-move-btns" },
            h("button", {
              type: "button", class: "btn btn-small", disabled: idx === 0,
              onclick: () => {
                [sectionItems[idx - 1], sectionItems[idx]] = [sectionItems[idx], sectionItems[idx - 1]];
                drawSectionsEditor();
              },
            }, "↑"),
            h("button", {
              type: "button", class: "btn btn-small", disabled: idx === sectionItems.length - 1,
              onclick: () => {
                [sectionItems[idx + 1], sectionItems[idx]] = [sectionItems[idx], sectionItems[idx + 1]];
                drawSectionsEditor();
              },
            }, "↓")
          )
        )
      )
    );
  }
  drawSectionsEditor();

  const defaultVatInput = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(s.default_vat_percent || "0"), autocomplete: "off" });
  const msg = h("div", { class: "msg bad" });
  const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ذخیره پیش‌فرض‌ها و ظاهر");

  const form = h("form", { class: "card", autocomplete: "off" },
    h("div", { class: "row" },
      h("div", null, h("label", { style: "margin-top:0" }, "نام برنامه (در نوار بالا)"), appTitleInput),
      h("div", null, h("label", { style: "margin-top:0" }, "نمایش در نوار بالای خانه"), homeHeaderModeSelect)),
    h("div", { class: "hint" }, "اگر نام یا لوگوی کارگاه خالی باشد، به صورت خودکار نام برنامه نمایش داده می‌شود."),
    h("label", null, "تم رنگی برنامه"),
    h("div", { class: "theme-grid" }, themeBtns),
    h("label", null, "واحد پول"),
    currencySelect,
    h("div", { class: "hint" },
      "مبلغ‌ها در برنامه به تومان ذخیره می‌شوند. در حالت «ریال»، مبلغ‌ها ×۱۰ نمایش داده می‌شوند و باید مضرب ۱۰ باشند."),
    h("label", { class: "check-row" }, showBalanceDefaultBox, "چاپ مانده حساب مشتری روی فاکتور فروش به صورت پیش‌فرض روشن باشد"),
    h("label", { class: "check-row" }, returnCreditDefaultBox, "در مرجوعی آسیب‌دیده، کسر مبلغ از حساب مشتری به صورت پیش‌فرض روشن باشد"),
    h("div", { class: "row" },
      h("div", null, h("label", null, "روش پرداخت پیش‌فرض"), defaultMethodSelect),
      h("div", null, h("label", null, "واحد شمارش پیش‌فرض کالا"), defaultUnitInput)),
    h("div", { class: "row" },
      h("div", null, h("label", null, "اندازهٔ کاغذ پیش‌فرض"), defaultPaperSelect),
      h("div", null, h("label", null, "فرمت خروجی پیش‌فرض"), defaultFormatSelect)),
    h("label", null, "درصد مالیات پیش‌فرض فاکتور (۰ تا ۱۰۰)"),
    defaultVatInput,
    h("h2", { class: "section-title" }, "ترتیب ویجت‌های صفحه خانه"),
    sectionsBox,
    h("h2", { class: "section-title" }, "ترتیب و نمایش دسترسی سریع صفحه خانه"),
    shortcutsBox,
    saveButton,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = "لطفاً صبر کنید…";
    const encodedShortcuts = shortcutItems.map((x) => x.id + ":" + (x.on ? "1" : "0")).join(",");
    const payload = {
      home_header_mode: homeHeaderModeSelect.value,
      app_title: appTitleInput.value.trim() || "دفتر کل",
      currency: currencySelect.value,
      default_show_balance: showBalanceDefaultBox.checked ? "1" : "0",
      default_return_credit_damaged: returnCreditDefaultBox.checked ? "1" : "0",
      default_payment_method: defaultMethodSelect.value,
      default_paper_size: defaultPaperSelect.value,
      default_output_format: defaultFormatSelect.value,
      default_unit: defaultUnitInput.value,
      default_vat_percent: defaultVatInput.value || "0",
      theme: selectedTheme,
      home_shortcuts: encodedShortcuts,
      home_sections: sectionItems.map((x) => x.id).join(","),
    };
    const r = await api("/api/settings", "PUT", payload);
    saveButton.disabled = false;
    if (!r.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(r.error);
      return;
    }
    setAppDefaults(r.settings);
    applyHeaderBranding(r.settings, window.__daftarWorkshopLogo || "");
    msg.textContent = "";
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("تنظیمات ذخیره شد");
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, SECTION_TITLES.defaults),
    form,
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

// ---------------------------------------------------------------------------
// 3. Account & Backup (#/settings/account)
// ---------------------------------------------------------------------------
function renderAccountSection(view, s) {
  view.replaceChildren(
    h("h1", { class: "page-title" }, SECTION_TITLES.account),
    h("div", { class: "card" },
      h("p", { class: "hint", style: "margin-top:0" }, "پشتیبان‌گیری دستی، بازیابی فایل و اتصال به ربات تلگرام در صفحهٔ پشتیبان‌گیری انجام می‌شود."),
      h("div", { class: "btn-row" },
        h("a", { class: "btn", href: "#/backup" }, "💾 پشتیبان‌گیری"),
        h("a", { class: "btn", href: "#/welcome" }, "اجرای مجدد راهنمای راه‌اندازی"),
        (!window.__daftarLocalMode || s.local_lock_enabled === "1") ? h("button", {
          type: "button",
          class: "btn",
          onclick: async () => {
            await api("/api/logout", "POST", {});
            location.reload();
          },
        }, window.__daftarLocalMode ? "قفل برنامه" : "خروج از حساب") : null
      )
    ),
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

// ---------------------------------------------------------------------------
// 4. Reset Data (#/settings/reset)
// ---------------------------------------------------------------------------
const RESET_MODES = [
  { mode: "transactions", title: "ریست فاکتورها و حساب‌ها",
    text: "فاکتورها، پرداخت و دریافت، بدهکاران و بستانکاران (مانده اول دوره) و صورت‌حساب اشخاص پاک می‌شود. " +
      "خود اشخاص، کالاها، تنظیمات و تعدیل‌های دستی انبار می‌مانند. موجودی انبار ناشی از فاکتورها هم برمی‌گردد.",
    confirm: "فاکتورها و حساب‌ها پاک شود؟" },
  { mode: "data", title: "ریست کل اطلاعات (به جز تنظیمات)",
    text: "اشخاص، کالاها، انبار، فاکتورها و پرداخت‌ها همه پاک می‌شود. فقط تنظیمات می‌ماند.",
    confirm: "همه‌ی اطلاعات به جز تنظیمات پاک شود؟" },
  { mode: "all", title: "ریست کامل (اطلاعات و تنظیمات)",
    text: "همه‌چیز پاک می‌شود، از جمله مشخصات کارگاه، لوگو، امضا و واحد پول. فقط حساب ورود شما می‌ماند.",
    confirm: "همه‌چیز، حتی تنظیمات، پاک شود؟" },
];

function renderResetSection(view) {
  const msg = h("div", { class: "msg bad" });
  const sure = h("input", { type: "checkbox" });
  const buttons = RESET_MODES.map((m) => {
    const btn = h("button", { type: "button", class: "btn btn-danger btn-block", disabled: true, onclick: async () => {
      if (!sure.checked || !(await confirmModal(m.confirm + "\nاین کار قابل برگشت نیست."))) return;
      buttons.forEach((b) => { b.disabled = true; });
      msg.className = "msg ok";
      msg.textContent = "لطفاً صبر کنید…";
      const r = await api("/api/reset", "POST", { mode: m.mode, confirm: true });
      if (!r.ok) {
        msg.className = "msg bad";
        msg.textContent = errorText(r.error);
        buttons.forEach((b) => { b.disabled = !sure.checked; });
        return;
      }
      if (m.mode === "all") setCurrency("toman");
      toast("پاک‌سازی انجام شد");
      setTimeout(() => location.reload(), 800);
    } }, m.title);
    return btn;
  });
  sure.addEventListener("change", () => { buttons.forEach((b) => { b.disabled = !sure.checked; }); });

  view.replaceChildren(
    h("h1", { class: "page-title" }, SECTION_TITLES.reset),
    h("div", { class: "card" },
      h("div", { class: "hint", style: "margin-top:0" }, "برای پاک کردن اطلاعات آزمایشی. این کار قابل برگشت نیست؛ اگر ممکن است اطلاعات را بخواهید، اول از صفحهٔ «پشتیبان‌گیری» فایل پشتیبان بگیرید."),
      ...RESET_MODES.flatMap((m, i) => [h("div", { class: "hint" }, m.title + ": " + m.text), buttons[i]]),
      h("label", { class: "check-row" }, sure, " مطمئنم و می‌دانم این کار قابل برگشت نیست"),
      msg
    ),
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

// ---------------------------------------------------------------------------
// 5. Offline Kill Switch (#/settings/offline)
// ---------------------------------------------------------------------------
function renderOfflineSection(view, s) {
  let killOn = s.offline_kill_switch === "1";
  const body = h("div", { class: "card" });

  function renderBody() {
    const btn = h("button", {
      type: "button",
      class: killOn ? "btn btn-danger btn-block" : "btn btn-primary btn-block",
      onclick: async () => {
        btn.disabled = true;
        const r = await api("/api/offline-kill-switch", "POST", { enabled: !killOn });
        btn.disabled = false;
        if (!r.ok) { toast(errorText(r.error)); return; }
        killOn = !!r.enabled;
        s.offline_kill_switch = killOn ? "1" : "0";
        setAppDefaults({ ...getAppDefaults(), offline_kill_switch: s.offline_kill_switch });
        window.dispatchEvent(new CustomEvent("daftar:local-pill-update"));
        renderBody();
        toast(killOn ? "دسترسی اینترنت برنامه کاملاً قطع شد" : "حالت قطع اینترنت خاموش شد");
      },
    }, killOn ? "خاموش کردن قطع اینترنت" : "روشن کردن قطع کامل اینترنت");

    body.replaceChildren(
      h("div", { class: "kv", style: "margin-bottom:10px" },
        h("span", { class: "k" }, "وضعیت فعلی"),
        h("span", { class: "badge " + (killOn ? "void" : "paid") }, killOn ? "روشن (قطع کامل اینترنت)" : "خاموش (عادی)")
      ),
      h("p", { class: "hint" }, killOn
        ? "برنامه در حالت کاملاً آفلاین است: هیچ ارتباطی با اینترنت (حتی تلگرام) برقرار نمی‌شود."
        : "با روشن کردن این گزینه، برنامه به هیچ وجه (حتی برای تلگرام) به اینترنت وصل نمی‌شود."),
      btn
    );
  }

  renderBody();
  view.replaceChildren(
    h("h1", { class: "page-title" }, SECTION_TITLES.offline),
    body,
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

// ---------------------------------------------------------------------------
// 6. Security / Password / Local Lock (#/settings/security)
// ---------------------------------------------------------------------------
function renderSecuritySection(view, s) {
  if (window.__daftarLocalMode) {
    let lockOn = s.local_lock_enabled === "1";
    const body = h("div", { class: "card" });

    function renderBody() {
      const msg = h("div", { class: "msg bad" });
      const curInput = h("input", { type: "password", autocomplete: "off" });
      const newInput = h("input", { type: "password", autocomplete: "new-password" });
      const repInput = h("input", { type: "password", autocomplete: "new-password" });

      const saveBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" },
        lockOn ? "تغییر رمز قفل" : "فعال‌سازی رمز عبور");

      const form = h("form", { autocomplete: "off" },
        h("p", { class: "hint", style: "margin-top:0" }, lockOn
          ? "قفل برنامه روشن است. هنگام باز شدن برنامه رمز عبور پرسیده می‌شود."
          : "قفل برنامه خاموش است و برنامه مستقیم باز می‌شود."),
        lockOn ? [h("label", null, "رمز عبور فعلی"), curInput] : null,
        h("label", null, lockOn ? "رمز عبور جدید (حداقل ۴ حرف)" : "رمز عبور (حداقل ۴ حرف)"), newInput,
        h("label", null, "تکرار رمز عبور"), repInput,
        saveBtn,
        msg
      );

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        msg.className = "msg bad";
        msg.textContent = "";
        if (lockOn && !curInput.value) { msg.textContent = "رمز عبور فعلی را وارد کنید."; return; }
        if (newInput.value.length < 4) { msg.textContent = "رمز عبور باید حداقل ۴ حرف باشد."; return; }
        if (newInput.value !== repInput.value) { msg.textContent = "تکرار رمز عبور مطابقت ندارد."; return; }
        saveBtn.disabled = true;
        const r = await api("/api/local-lock", "POST", {
          enabled: true,
          currentPassword: curInput.value,
          newPassword: newInput.value,
        });
        saveBtn.disabled = false;
        if (!r.ok) { msg.textContent = errorText(r.error); return; }
        lockOn = true;
        s.local_lock_enabled = "1";
        view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
        renderBody();
        toast("رمز عبور فعال شد");
      });

      const disableBtn = lockOn ? h("button", {
        type: "button",
        class: "btn btn-danger btn-block",
        style: "margin-top:8px",
        onclick: async () => {
          msg.className = "msg bad";
          msg.textContent = "";
          if (!curInput.value) { msg.textContent = "برای حذف قفل، رمز عبور فعلی را وارد کنید."; return; }
          disableBtn.disabled = true;
          const r = await api("/api/local-lock", "POST", { enabled: false, currentPassword: curInput.value });
          disableBtn.disabled = false;
          if (!r.ok) { msg.textContent = errorText(r.error); return; }
          lockOn = false;
          s.local_lock_enabled = "0";
          view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
          renderBody();
          toast("قفل برنامه برداشته شد");
        },
      }, "حذف رمز عبور (باز شدن بدون رمز)") : null;

      body.replaceChildren(form, disableBtn);
    }

    renderBody();
    view.replaceChildren(
      h("h1", { class: "page-title" }, "قفل برنامه با رمز عبور"),
      body,
      h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
    );
    return;
  }

  const curInput = h("input", { type: "password", autocomplete: "current-password" });
  const newInput = h("input", { type: "password", autocomplete: "new-password" });
  const repInput = h("input", { type: "password", autocomplete: "new-password" });
  const msg = h("div", { class: "msg bad" });
  const btn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "تغییر رمز عبور");

  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", { style: "margin-top:0" }, "رمز عبور فعلی"), curInput,
    h("label", null, "رمز عبور جدید (حداقل ۸ حرف)"), newInput,
    h("label", null, "تکرار رمز عبور جدید"), repInput,
    btn,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "msg bad";
    msg.textContent = "";
    if (!curInput.value) { msg.textContent = "رمز عبور فعلی را وارد کنید."; return; }
    if (newInput.value.length < 8) { msg.textContent = "رمز عبور جدید باید حداقل ۸ حرف باشد."; return; }
    if (newInput.value !== repInput.value) { msg.textContent = "تکرار رمز عبور جدید مطابقت ندارد."; return; }
    btn.disabled = true;
    const r = await api("/api/change-password", "POST", {
      currentPassword: curInput.value,
      newPassword: newInput.value,
    });
    btn.disabled = false;
    if (!r.ok) {
      msg.textContent = errorText(r.error);
      return;
    }
    curInput.value = "";
    newInput.value = "";
    repInput.value = "";
    msg.className = "msg ok";
    msg.textContent = "رمز عبور با موفقیت تغییر کرد.";
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("رمز عبور تغییر کرد");
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, "تغییر رمز عبور"),
    form,
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

// ---------------------------------------------------------------------------
// 7. Telegram Bot (#/settings/telegram)
// ---------------------------------------------------------------------------
function renderTelegramSection(view, s) {
  let telegramConfigured = !!(s.telegram_bot_token && s.telegram_chat_id);
  const statusSpan = h("span", null, telegramConfigured ? "✅ متصل" : "متصل نشده");

  const tokenInput = h("input", {
    type: "password",
    dir: "ltr",
    autocomplete: "off",
    value: s.telegram_bot_token || "",
    placeholder: "123456789:ABCdef...",
  });
  const toggleTokenBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      const show = tokenInput.type === "password";
      tokenInput.type = show ? "text" : "password";
      toggleTokenBtn.textContent = show ? "مخفی" : "نمایش";
    },
  }, "نمایش");

  const chatIdInput = h("input", {
    type: "text",
    dir: "ltr",
    inputmode: "numeric",
    autocomplete: "off",
    value: s.telegram_chat_id || "",
    placeholder: "مثلاً 123456789",
  });
  const detectBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: detectChatId,
  }, "دریافت خودکار شناسه چت");

  const groupChatIdInput = h("input", {
    type: "text",
    dir: "ltr",
    inputmode: "numeric",
    autocomplete: "off",
    value: s.telegram_group_chat_id || "",
    placeholder: "مثلاً -1001234567890 (اختیاری)",
  });
  const detectGroupBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: detectGroupChatId,
  }, "دریافت خودکار شناسه گروه");

  const optPrivate = h("option", { value: "private" }, "فقط چت شخصی");
  const optGroup = h("option", { value: "group" }, "فقط گروه");
  const optBoth = h("option", { value: "both" }, "هر دو (چت شخصی و گروه)");
  const initialTarget = ["private", "group", "both"].includes(s.telegram_invoice_target) ? s.telegram_invoice_target : "both";
  const targetSelect = h("select", { value: s.telegram_group_chat_id ? initialTarget : "private" },
    optPrivate, optGroup, optBoth
  );
  const targetHint = h("div", { class: "hint" });

  function syncTargetAvailability() {
    const hasGroup = groupChatIdInput.value.trim() !== "";
    optGroup.disabled = !hasGroup;
    optBoth.disabled = !hasGroup;
    if (!hasGroup) {
      targetSelect.value = "private";
      targetHint.textContent = "تا وقتی شناسه گروه وارد نشده، فاکتورها فقط به چت شخصی ارسال می‌شوند.";
    } else {
      targetHint.textContent = "فایل‌های پشتیبان همیشه فقط به چت شخصی ارسال می‌شوند.";
    }
  }
  groupChatIdInput.addEventListener("input", syncTargetAvailability);
  syncTargetAvailability();

  const tgMsg = h("div", { class: "msg bad" });
  const saveTgBtn = h("button", { type: "button", class: "btn btn-primary", onclick: saveTelegram }, "ذخیره تنظیمات تلگرام");
  const testTgBtn = h("button", { type: "button", class: "btn", onclick: testTelegram }, "ارسال پیام آزمایشی");
  const disconnectTgBtn = h("button", {
    type: "button",
    class: "btn btn-danger btn-small",
    hidden: !telegramConfigured,
    onclick: disconnectTelegram,
  }, "قطع اتصال");

  function refreshTgStatus() {
    statusSpan.textContent = telegramConfigured ? "✅ متصل" : "متصل نشده";
    disconnectTgBtn.hidden = !telegramConfigured;
    setAppDefaults({
      telegram_bot_token: telegramConfigured ? tokenInput.value.trim() : "",
      telegram_chat_id: telegramConfigured ? chatIdInput.value.trim() : "",
      telegram_invoice_target: targetSelect.value,
    });
  }

  async function detectChatId() {
    const token = tokenInput.value.trim();
    if (!token) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = "ابتدا توکن ربات تلگرام را وارد کنید.";
      return;
    }
    detectBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = "در حال بررسی پیام‌های ربات…";
    const r = await api("/api/telegram/detect-chat", "POST", { bot_token: token });
    detectBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    chatIdInput.value = r.chat_id;
    tgMsg.className = "msg ok";
    tgMsg.textContent = "شناسه چت پیدا شد" + (r.chat_name ? " (" + r.chat_name + ")" : "") + ". حالا «ذخیره تنظیمات تلگرام» را بزنید.";
  }

  async function detectGroupChatId() {
    const token = tokenInput.value.trim();
    if (!token) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = "ابتدا توکن ربات تلگرام را وارد کنید.";
      return;
    }
    detectGroupBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = "در حال جستجوی گروه…";
    const r = await api("/api/telegram/detect-chat", "POST", { bot_token: token, kind: "group" });
    detectGroupBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    groupChatIdInput.value = r.chat_id;
    syncTargetAvailability();
    tgMsg.className = "msg ok";
    tgMsg.textContent = "شناسه گروه پیدا شد" + (r.chat_name ? " (" + r.chat_name + ")" : "") + ". حالا «ذخیره تنظیمات تلگرام» را بزنید.";
  }

  async function saveTelegram() {
    const token = tokenInput.value.trim();
    const chatId = chatIdInput.value.trim();
    const groupChatId = groupChatIdInput.value.trim();
    if (!token || !chatId) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = "هر دو فیلد توکن ربات و شناسه چت شخصی را وارد کنید.";
      return;
    }
    saveTgBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = "در حال ذخیره…";
    const r = await api("/api/telegram/config", "POST", {
      bot_token: token,
      chat_id: chatId,
      group_chat_id: groupChatId,
      invoice_target: groupChatId ? targetSelect.value : "private",
    });
    saveTgBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    telegramConfigured = !!r.configured;
    if (r.invoice_target) targetSelect.value = r.invoice_target;
    refreshTgStatus();
    tgMsg.className = "msg ok";
    tgMsg.textContent = "تنظیمات تلگرام ذخیره شد.";
    toast("تنظیمات تلگرام ذخیره شد");
  }

  async function testTelegram() {
    const token = tokenInput.value.trim();
    const chatId = chatIdInput.value.trim();
    if (!token || !chatId) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = "ابتدا توکن ربات و شناسه چت شخصی را وارد کنید.";
      return;
    }
    testTgBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = "در حال ارسال پیام آزمایشی…";
    const r = await api("/api/telegram/test", "POST", { bot_token: token, chat_id: chatId });
    testTgBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    tgMsg.className = "msg ok";
    tgMsg.textContent = "✅ پیام آزمایشی به تلگرام ارسال شد. تلگرام خود را چک کنید.";
  }

  async function disconnectTelegram() {
    disconnectTgBtn.disabled = true;
    const r = await api("/api/telegram/config", "POST", {
      bot_token: "",
      chat_id: "",
      group_chat_id: "",
      invoice_target: "private",
    });
    disconnectTgBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    tokenInput.value = "";
    chatIdInput.value = "";
    groupChatIdInput.value = "";
    syncTargetAvailability();
    telegramConfigured = false;
    refreshTgStatus();
    tgMsg.className = "msg ok";
    tgMsg.textContent = "اتصال تلگرام قطع شد.";
    toast("اتصال تلگرام قطع شد");
  }

  view.replaceChildren(
    h("h1", { class: "page-title" }, SECTION_TITLES.telegram, " (", statusSpan, ")"),
    h("div", { class: "card" },
      h("div", { class: "note", style: "margin-top:0" },
        h("div", null, "۱. در تلگرام به ربات @BotFather پیام دهید، دستور /newbot را بزنید و توکن (Token) را کپی کنید."),
        h("div", null, "۲. توکن را پایین وارد کنید، به ربات جدید خود یک پیام (مثلاً /start) بفرستید و «دریافت خودکار شناسه چت» را بزنید."),
        h("div", null, "۳. تنظیمات را ذخیره و با «ارسال پیام آزمایشی» تست کنید."),
        h("div", null, "۴. (اختیاری) برای ارسال فاکتور به گروه، ربات را به گروه اضافه کنید و «دریافت خودکار شناسه گروه» را بزنید.")
      ),
      h("label", null, "توکن ربات تلگرام (Bot Token)"),
      h("div", { class: "btn-row", style: "align-items:center" },
        h("div", { style: "flex:1" }, tokenInput),
        toggleTokenBtn
      ),
      h("label", null, "شناسه چت شخصی (Chat ID)"),
      h("div", { class: "btn-row", style: "align-items:center" },
        h("div", { style: "flex:1" }, chatIdInput),
        detectBtn
      ),
      h("label", null, "شناسه گروه تلگرام (اختیاری)"),
      h("div", { class: "btn-row", style: "align-items:center" },
        h("div", { style: "flex:1" }, groupChatIdInput),
        detectGroupBtn
      ),
      h("label", null, "مقصد ارسال فاکتورها و خروجی‌ها"),
      targetSelect,
      targetHint,
      h("div", { class: "btn-row" }, saveTgBtn, testTgBtn, disconnectTgBtn),
      tgMsg
    ),
    h("a", { class: "btn btn-block", href: "#/settings" }, "بازگشت به تنظیمات")
  );
}

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const image = new Image();
      image.onerror = reject;
      image.onload = () => {
        const MAX_LEN = 350000;
        let scale = Math.min(1, 700 / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        if (!context) return reject(new Error("canvas unavailable"));
        for (let attempt = 0; attempt < 6; attempt += 1) {
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          const png = canvas.toDataURL("image/png");
          if (png.length <= MAX_LEN) return resolve(png);
          scale *= 0.75;
        }
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const jpeg = canvas.toDataURL("image/jpeg", 0.8);
        if (jpeg.length > MAX_LEN) return reject(new Error("image is too large"));
        resolve(jpeg);
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
