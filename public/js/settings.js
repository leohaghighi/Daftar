// public/js/settings.js
// Settings screen: collapsible sections for workshop info, app defaults & appearance,
// password change, backup/account, and data reset.

import { api, getWorkshopImages, clearWorkshopImagesCache } from "./api.js";
import {
  h, toFaDigits, errorText, toast, setCurrency, setAppDefaults,
  applyTheme, applyAppTitle, applyHeaderBranding, parseHomeShortcuts, parseHomeSections,
  t, getLang, setLang, confirmModal,
} from "./util.js";

export async function renderSettings(view) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const [res, imgs] = await Promise.all([api("/api/settings"), getWorkshopImages()]);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/more" }, t("بازگشت"))
    );
    return;
  }
  const s = { ...res.settings, ...imgs };

  const appTitleInput = h("input", { type: "text", value: toFaDigits(s.app_title || t("دفتر کل")), autocomplete: "off", placeholder: t("دفتر کل") });
  const languageSelect = h("select", {
    value: s.language || getLang() || "fa",
    onchange: () => {
      setLang(languageSelect.value);
    },
  },
    h("option", { value: "fa" }, t("فارسی (راست‌به‌چپ)")),
    h("option", { value: "en" }, t("English (چپ‌به‌راست)"))
  );
  const homeHeaderModeSelect = h("select", { value: s.home_header_mode || "workshop" },
    h("option", { value: "workshop" }, t("نام کارگاه (پیش‌فرض)")),
    h("option", { value: "app" }, t("نام برنامه")),
    h("option", { value: "logo" }, t("لوگوی کارگاه (فقط تصویر)"))
  );
  const nameInput = h("input", { type: "text", value: toFaDigits(s.workshop_name), autocomplete: "off" });
  const phoneInput = h("input", { type: "text", inputmode: "tel", value: toFaDigits(s.workshop_phone), autocomplete: "off" });
  const addressInput = h("textarea", null, toFaDigits(s.workshop_address));
  const idInput = h("input", { type: "text", value: toFaDigits(s.workshop_id), autocomplete: "off" });
  const footerInput = h("input", { type: "text", value: toFaDigits(s.invoice_footer), autocomplete: "off" });
  const cardInput = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(s.bank_card), autocomplete: "off", placeholder: t("مثلاً ۶۰۳۷-...") });
  const accountInput = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(s.bank_account), autocomplete: "off" });
  const shebaInput = h("input", { type: "text", value: toFaDigits(s.bank_sheba), autocomplete: "off", placeholder: t("مثلاً IR...") });
  const ownerInput = h("input", { type: "text", value: toFaDigits(s.bank_owner), autocomplete: "off" });
  const logoInput = h("input", { type: "file", accept: "image/*" });
  const signatureInput = h("input", { type: "file", accept: "image/*" });
  const logoPreview = h("img", { class: "settings-image-preview", alt: t("لوگوی کارگاه"), hidden: !s.workshop_logo, ...(s.workshop_logo ? { src: s.workshop_logo } : {}) });
  const signaturePreview = h("img", { class: "settings-image-preview", alt: t("امضای کارگاه"), hidden: !s.workshop_signature, ...(s.workshop_signature ? { src: s.workshop_signature } : {}) });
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

  const currencySelect = h("select", { value: s.currency },
    h("option", { value: "toman" }, t("تومان")),
    h("option", { value: "rial" }, t("ریال")));
  const showBalanceDefaultBox = h("input", { type: "checkbox", checked: s.default_show_balance !== "0" });
  const returnCreditDefaultBox = h("input", { type: "checkbox", checked: s.default_return_credit_damaged !== "0" });
  const defaultMethodSelect = h("select", { value: s.default_payment_method || "cash" },
    h("option", { value: "cash" }, t("نقد")),
    h("option", { value: "card" }, t("کارت‌به‌کارت")),
    h("option", { value: "other" }, t("سایر")));
  const defaultPaperSelect = h("select", { value: s.default_paper_size || "a4" },
    h("option", { value: "a4" }, "A4"),
    h("option", { value: "a5" }, "A5"));
  const defaultFormatSelect = h("select", { value: s.default_output_format || "pdf" },
    h("option", { value: "pdf" }, "PDF"),
    h("option", { value: "png" }, t("تصویر (PNG)")));
  const defaultUnitInput = h("input", { type: "text", value: toFaDigits(s.default_unit || t("عدد")), autocomplete: "off" });

  let selectedTheme = s.theme || "ocean";
  const THEME_OPTIONS = [
    ["ocean", t("آبی اقیانوسی"), "#1d5f8a"],
    ["warm", t("قهوه‌ای کلاسیک"), "#8a5a2b"],
    ["forest", t("سبز جنگلی"), "#236b4b"],
    ["slate", t("طوسی مدرن"), "#3e4c59"],
    ["plum", t("بادمجانی"), "#6b3a6e"],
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

  // Home shortcuts configurator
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

  // Home widgets order configurator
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
  const saveButton = h("button", { type: "submit", form: "settings-form", class: "btn btn-primary btn-block" }, t("ذخیره تنظیمات"));

  const workshopSec = h("details", { class: "card settings-sec" },
    h("summary", null, t("🏪 مشخصات کارگاه و فاکتور")),
    h("div", { class: "settings-sec-body" },
      h("label", null, t("نام کارگاه / فروشنده")), nameInput,
      h("label", null, t("تلفن")), phoneInput,
      h("label", null, t("آدرس")), addressInput,
      h("label", null, t("کد اقتصادی / شناسه ملی (اختیاری)")), idInput,
      h("label", null, t("متن پایین فاکتور (اختیاری)")), footerInput,
      h("div", { class: "hint" }, t("مثلاً: «کالای فروخته‌شده تا ۷ روز قابل تعویض است.»")),
      h("h2", { class: "section-title" }, t("اطلاعات بانکی (در پایین فاکتور فروش)")),
      h("label", null, t("شماره کارت")), cardInput,
      h("label", null, t("شماره حساب")), accountInput,
      h("label", null, t("شماره شبا")), shebaInput,
      h("label", null, t("به نام")), ownerInput,
      h("h2", { class: "section-title" }, t("تصاویر فاکتور فروش")),
      h("label", null, t("لوگوی کارگاه (بالای فاکتور)")), logoInput, logoPreview,
      h("button", { type: "button", class: "btn btn-small", onclick: () => { logo = ""; logoDirty = true; logoPreview.removeAttribute("src"); logoPreview.hidden = true; logoInput.value = ""; } }, t("حذف لوگو")),
      h("label", null, t("تصویر امضای فروشنده")), signatureInput, signaturePreview,
      h("button", { type: "button", class: "btn btn-small", onclick: () => { signature = ""; signatureDirty = true; signaturePreview.removeAttribute("src"); signaturePreview.hidden = true; signatureInput.value = ""; } }, t("حذف امضا")),
      h("div", { class: "hint" }, t("تصویرها هنگام ذخیره کوچک می‌شوند تا حجم فاکتور و تنظیمات سبک بماند."))
    )
  );

  const defaultsSec = h("details", { class: "card settings-sec" },
    h("summary", null, t("⚙️ پیش‌فرض‌های برنامه و ظاهر")),
    h("div", { class: "settings-sec-body" },
      h("label", null, t("زبان برنامه")),
      languageSelect,
      h("div", { class: "row" },
        h("div", null, h("label", null, t("نام برنامه (در نوار بالا)")), appTitleInput),
        h("div", null, h("label", null, t("نمایش در نوار بالای خانه")), homeHeaderModeSelect)),
      h("div", { class: "hint" }, t("اگر نام یا لوگوی کارگاه خالی باشد، به صورت خودکار نام برنامه نمایش داده می‌شود.")),
      h("label", null, t("تم رنگی برنامه")),
      h("div", { class: "theme-grid" }, themeBtns),
      h("label", null, t("واحد پول")),
      currencySelect,
      h("div", { class: "hint" },
        t("مبلغ‌ها در برنامه به تومان ذخیره می‌شوند. در حالت «ریال»، مبلغ‌ها ×۱۰ نمایش داده می‌شوند و باید مضرب ۱۰ باشند.")),
      h("label", { class: "check-row" }, showBalanceDefaultBox, t("چاپ مانده حساب مشتری روی فاکتور فروش به صورت پیش‌فرض روشن باشد")),
      h("label", { class: "check-row" }, returnCreditDefaultBox, t("در مرجوعی آسیب‌دیده، کسر مبلغ از حساب مشتری به صورت پیش‌فرض روشن باشد")),
      h("div", { class: "row" },
        h("div", null, h("label", null, t("روش پرداخت پیش‌فرض")), defaultMethodSelect),
        h("div", null, h("label", null, t("واحد شمارش پیش‌فرض کالا")), defaultUnitInput)),
      h("div", { class: "row" },
        h("div", null, h("label", null, t("اندازهٔ کاغذ پیش‌فرض")), defaultPaperSelect),
        h("div", null, h("label", null, t("فرمت خروجی پیش‌فرض")), defaultFormatSelect)),
      h("label", null, t("درصد مالیات پیش‌فرض فاکتور (۰ تا ۱۰۰)")),
      defaultVatInput,
      h("h2", { class: "section-title" }, t("ترتیب ویجت‌های صفحه خانه")),
      sectionsBox,
      h("h2", { class: "section-title" }, t("ترتیب و نمایش دسترسی سریع صفحه خانه")),
      shortcutsBox
    )
  );

  const form = h("form", { id: "settings-form", autocomplete: "off" },
    workshopSec,
    defaultsSec
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    await imageWork;
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = t("لطفاً صبر کنید…");
    const encodedShortcuts = shortcutItems.map((x) => x.id + ":" + (x.on ? "1" : "0")).join(",");
    const payload = {
      language: languageSelect.value,
      home_header_mode: homeHeaderModeSelect.value,
      app_title: appTitleInput.value.trim() || t("دفتر کل"),
      workshop_name: nameInput.value,
      workshop_phone: phoneInput.value,
      workshop_address: addressInput.value,
      workshop_id: idInput.value,
      invoice_footer: footerInput.value,
      bank_card: cardInput.value,
      bank_account: accountInput.value,
      bank_sheba: shebaInput.value,
      bank_owner: ownerInput.value,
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
    logoDirty = false;
    signatureDirty = false;
    const langChanged = (s.language || "fa") !== r.settings.language;
    setAppDefaults(r.settings);
    applyHeaderBranding(r.settings, logo);
    msg.textContent = "";
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast(t("تنظیمات ذخیره شد"));
    if (langChanged) {
      setTimeout(() => location.reload(), 300);
    }
  });

  const backupAccountSec = h("details", { class: "card settings-sec" },
    h("summary", null, t("💾 پشتیبان‌گیری و حساب کاربری")),
    h("div", { class: "settings-sec-body" },
      h("p", { class: "hint" }, t("پشتیبان‌گیری دستی، بازیابی فایل و اتصال به ربات تلگرام در صفحهٔ پشتیبان‌گیری انجام می‌شود.")),
      h("div", { class: "btn-row" },
        h("a", { class: "btn", href: "#/backup" }, t("💾 پشتیبان‌گیری")),
        h("a", { class: "btn", href: "#/welcome" }, t("اجرای مجدد راهنمای راه‌اندازی")),
        (!window.__daftarLocalMode || s.local_lock_enabled === "1") ? h("button", {
          type: "button",
          class: "btn",
          onclick: async () => {
            await api("/api/logout", "POST", {});
            location.reload();
          },
        }, window.__daftarLocalMode ? t("قفل برنامه") : t("خروج از حساب")) : null
      )
    )
  );

  view.replaceChildren(
    ...[
      h("h1", { class: "page-title" }, t("تنظیمات")),
      form,
      telegramCard(s),
      window.__daftarLocalMode ? offlineKillSwitchCard(s) : null,
      window.__daftarLocalMode ? localLockCard(s) : passwordCard(),
      backupAccountSec,
      resetCard(),
      h("div", { style: "margin:14px 0" }, saveButton, msg),
      h("a", { class: "btn btn-block", href: "#/more" }, t("بازگشت")),
    ].filter(Boolean)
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

const RESET_MODES = [
  { mode: "transactions", title: t("ریست فاکتورها و حساب‌ها"),
    text: t("فاکتورها، پرداخت و دریافت، بدهکاران و بستانکاران (مانده اول دوره) و صورت‌حساب اشخاص پاک می‌شود. ") +
      t("خود اشخاص، کالاها، تنظیمات و تعدیل‌های دستی انبار می‌مانند. موجودی انبار ناشی از فاکتورها هم برمی‌گردد."),
    confirm: t("فاکتورها و حساب‌ها پاک شود؟") },
  { mode: "data", title: t("ریست کل اطلاعات (به جز تنظیمات)"),
    text: t("اشخاص، کالاها، انبار، فاکتورها و پرداخت‌ها همه پاک می‌شود. فقط تنظیمات می‌ماند."),
    confirm: t("همه‌ی اطلاعات به جز تنظیمات پاک شود؟") },
  { mode: "all", title: t("ریست کامل (اطلاعات و تنظیمات)"),
    text: t("همه‌چیز پاک می‌شود، از جمله مشخصات کارگاه، لوگو، امضا و واحد پول. فقط حساب ورود شما می‌ماند."),
    confirm: t("همه‌چیز، حتی تنظیمات، پاک شود؟") },
];

function resetCard() {
  const msg = h("div", { class: "msg bad" });
  const sure = h("input", { type: "checkbox" });
  const buttons = RESET_MODES.map((m) => {
    const btn = h("button", { type: "button", class: "btn btn-danger btn-block", disabled: true, onclick: async () => {
      if (!sure.checked || !(await confirmModal(t(m.confirm) + t("\nاین کار قابل برگشت نیست.")))) return;
      buttons.forEach((b) => { b.disabled = true; });
      msg.className = "msg ok";
      msg.textContent = t("لطفاً صبر کنید…");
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
  return h("details", { class: "card settings-sec" },
    h("summary", null, t("⚠️ ریست اطلاعات")),
    h("div", { class: "settings-sec-body" },
      h("div", { class: "hint" }, t("برای پاک کردن اطلاعات آزمایشی. این کار قابل برگشت نیست؛ اگر ممکن است اطلاعات را بخواهید، اول از صفحهٔ «پشتیبان‌گیری» فایل پشتیبان بگیرید.")),
      ...RESET_MODES.flatMap((m, i) => [h("div", { class: "hint" }, m.title + ": " + m.text), buttons[i]]),
      h("label", { class: "check-row" }, sure, t(" مطمئنم و می‌دانم این کار قابل برگشت نیست")),
      msg
    )
  );
}

function offlineKillSwitchCard(s) {
  let killOn = s.offline_kill_switch === "1";
  const body = h("div", { class: "settings-sec-body" });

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
        toast(killOn ? t("دسترسی اینترنت برنامه کاملاً قطع شد") : t("حالت قطع اینترنت خاموش شد"));
      },
    }, killOn ? t("خاموش کردن قطع اینترنت") : t("روشن کردن قطع کامل اینترنت"));

    body.replaceChildren(
      h("p", { class: "hint" }, killOn
        ? t("برنامه در حالت کاملاً آفلاین است: هیچ ارتباطی با اینترنت (حتی تلگرام) برقرار نمی‌شود.")
        : t("با روشن کردن این گزینه، برنامه به هیچ وجه (حتی برای تلگرام) به اینترنت وصل نمی‌شود.")),
      btn
    );
  }

  renderBody();
  return h("details", { class: "card settings-sec" },
    h("summary", null, t("🔌 حالت کاملاً آفلاین (قطع اینترنت)")),
    body
  );
}

function localLockCard(s) {
  let lockOn = s.local_lock_enabled === "1";
  const body = h("div", { class: "settings-sec-body" });

  function renderBody() {
    const msg = h("div", { class: "msg bad" });
    const curInput = h("input", { type: "password", autocomplete: "off" });
    const newInput = h("input", { type: "password", autocomplete: "new-password" });
    const repInput = h("input", { type: "password", autocomplete: "new-password" });

    const saveBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" },
      lockOn ? t("تغییر رمز قفل") : t("فعال‌سازی رمز عبور"));

    const form = h("form", { autocomplete: "off" },
      h("p", { class: "hint" }, lockOn
        ? t("قفل برنامه روشن است. هنگام باز شدن برنامه رمز عبور پرسیده می‌شود.")
        : t("قفل برنامه خاموش است و برنامه مستقیم باز می‌شود.")),
      lockOn ? [h("label", null, t("رمز عبور فعلی")), curInput] : null,
      h("label", null, lockOn ? t("رمز عبور جدید (حداقل ۴ حرف)") : t("رمز عبور (حداقل ۴ حرف)")), newInput,
      h("label", null, t("تکرار رمز عبور")), repInput,
      saveBtn,
      msg
    );

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      msg.className = "msg bad";
      msg.textContent = "";
      if (lockOn && !curInput.value) { msg.textContent = t("رمز عبور فعلی را وارد کنید."); return; }
      if (newInput.value.length < 4) { msg.textContent = t("رمز عبور باید حداقل ۴ حرف باشد."); return; }
      if (newInput.value !== repInput.value) { msg.textContent = t("تکرار رمز عبور مطابقت ندارد."); return; }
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
        if (!curInput.value) { msg.textContent = t("برای حذف قفل، رمز عبور فعلی را وارد کنید."); return; }
        disableBtn.disabled = true;
        const r = await api("/api/local-lock", "POST", { enabled: false, currentPassword: curInput.value });
        disableBtn.disabled = false;
        if (!r.ok) { msg.textContent = errorText(r.error); return; }
        lockOn = false;
        s.local_lock_enabled = "0";
        renderBody();
        toast("قفل برنامه برداشته شد");
      },
    }, t("حذف رمز عبور (باز شدن بدون رمز)")) : null;

    body.replaceChildren(form, disableBtn);
  }

  renderBody();
  return h("details", { class: "card settings-sec" },
    h("summary", null, t("🔒 قفل برنامه با رمز عبور")),
    body
  );
}

function passwordCard() {
  const curInput = h("input", { type: "password", autocomplete: "current-password" });
  const newInput = h("input", { type: "password", autocomplete: "new-password" });
  const repInput = h("input", { type: "password", autocomplete: "new-password" });
  const msg = h("div", { class: "msg bad" });
  const btn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("تغییر رمز عبور"));

  const form = h("form", { autocomplete: "off" },
    h("label", null, t("رمز عبور فعلی")), curInput,
    h("label", null, t("رمز عبور جدید (حداقل ۸ حرف)")), newInput,
    h("label", null, t("تکرار رمز عبور جدید")), repInput,
    btn,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "msg bad";
    msg.textContent = "";
    if (!curInput.value) { msg.textContent = t("رمز عبور فعلی را وارد کنید."); return; }
    if (newInput.value.length < 8) { msg.textContent = t("رمز عبور جدید باید حداقل ۸ حرف باشد."); return; }
    if (newInput.value !== repInput.value) { msg.textContent = t("تکرار رمز عبور جدید مطابقت ندارد."); return; }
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
    msg.textContent = t("رمز عبور با موفقیت تغییر کرد.");
    toast("رمز عبور تغییر کرد");
  });

  return h("details", { class: "card settings-sec" },
    h("summary", null, t("🔒 تغییر رمز عبور")),
    h("div", { class: "settings-sec-body" }, form)
  );
}

function telegramCard(s) {
  let telegramConfigured = !!(s.telegram_bot_token && s.telegram_chat_id);
  const statusSpan = h("span", null, telegramConfigured ? t("✅ متصل") : t("متصل نشده"));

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
      toggleTokenBtn.textContent = show ? t("مخفی") : t("نمایش");
    },
  }, t("نمایش"));

  const chatIdInput = h("input", {
    type: "text",
    dir: "ltr",
    inputmode: "numeric",
    autocomplete: "off",
    value: s.telegram_chat_id || "",
    placeholder: t("مثلاً 123456789"),
  });
  const detectBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: detectChatId,
  }, t("دریافت خودکار شناسه چت"));

  const groupChatIdInput = h("input", {
    type: "text",
    dir: "ltr",
    inputmode: "numeric",
    autocomplete: "off",
    value: s.telegram_group_chat_id || "",
    placeholder: t("مثلاً -1001234567890 (اختیاری)"),
  });
  const detectGroupBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: detectGroupChatId,
  }, t("دریافت خودکار شناسه گروه"));

  const optPrivate = h("option", { value: "private" }, t("فقط چت شخصی"));
  const optGroup = h("option", { value: "group" }, t("فقط گروه"));
  const optBoth = h("option", { value: "both" }, t("هر دو (چت شخصی و گروه)"));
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
      targetHint.textContent = t("تا وقتی شناسه گروه وارد نشده، فاکتورها فقط به چت شخصی ارسال می‌شوند.");
    } else {
      targetHint.textContent = t("فایل‌های پشتیبان همیشه فقط به چت شخصی ارسال می‌شوند.");
    }
  }
  groupChatIdInput.addEventListener("input", syncTargetAvailability);
  syncTargetAvailability();

  const tgMsg = h("div", { class: "msg bad" });
  const saveTgBtn = h("button", { type: "button", class: "btn btn-primary", onclick: saveTelegram }, t("ذخیره تنظیمات تلگرام"));
  const testTgBtn = h("button", { type: "button", class: "btn", onclick: testTelegram }, t("ارسال پیام آزمایشی"));
  const disconnectTgBtn = h("button", {
    type: "button",
    class: "btn btn-danger btn-small",
    hidden: !telegramConfigured,
    onclick: disconnectTelegram,
  }, t("قطع اتصال"));

  function refreshTgStatus() {
    statusSpan.textContent = telegramConfigured ? t("✅ متصل") : t("متصل نشده");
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
      tgMsg.textContent = t("ابتدا توکن ربات تلگرام را وارد کنید.");
      return;
    }
    detectBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = t("در حال بررسی پیام‌های ربات…");
    const r = await api("/api/telegram/detect-chat", "POST", { bot_token: token });
    detectBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    chatIdInput.value = r.chat_id;
    tgMsg.className = "msg ok";
    tgMsg.textContent = t("شناسه چت پیدا شد") + (r.chat_name ? " (" + r.chat_name + ")" : "") + t(". حالا «ذخیره تنظیمات تلگرام» را بزنید.");
  }

  async function detectGroupChatId() {
    const token = tokenInput.value.trim();
    if (!token) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = t("ابتدا توکن ربات تلگرام را وارد کنید.");
      return;
    }
    detectGroupBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = t("در حال جستجوی گروه…");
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
    tgMsg.textContent = t("شناسه گروه پیدا شد") + (r.chat_name ? " (" + r.chat_name + ")" : "") + t(". حالا «ذخیره تنظیمات تلگرام» را بزنید.");
  }

  async function saveTelegram() {
    const token = tokenInput.value.trim();
    const chatId = chatIdInput.value.trim();
    const groupChatId = groupChatIdInput.value.trim();
    if (!token || !chatId) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = t("هر دو فیلد توکن ربات و شناسه چت شخصی را وارد کنید.");
      return;
    }
    saveTgBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = t("در حال ذخیره…");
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
    tgMsg.textContent = t("تنظیمات تلگرام ذخیره شد.");
    toast("تنظیمات تلگرام ذخیره شد");
  }

  async function testTelegram() {
    const token = tokenInput.value.trim();
    const chatId = chatIdInput.value.trim();
    if (!token || !chatId) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = t("ابتدا توکن ربات و شناسه چت شخصی را وارد کنید.");
      return;
    }
    testTgBtn.disabled = true;
    tgMsg.className = "msg ok";
    tgMsg.textContent = t("در حال ارسال پیام آزمایشی…");
    const r = await api("/api/telegram/test", "POST", { bot_token: token, chat_id: chatId });
    testTgBtn.disabled = false;
    if (!r.ok) {
      tgMsg.className = "msg bad";
      tgMsg.textContent = errorText(r.error);
      return;
    }
    tgMsg.className = "msg ok";
    tgMsg.textContent = t("✅ پیام آزمایشی به تلگرام ارسال شد. تلگرام خود را چک کنید.");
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
    tgMsg.textContent = t("اتصال تلگرام قطع شد.");
    toast("اتصال تلگرام قطع شد");
  }

  return h("details", { class: "card settings-sec" },
    h("summary", null, t("🤖 اتصال به ربات تلگرام ("), statusSpan, ")"),
    h("div", { class: "settings-sec-body" },
      h("div", { class: "note" },
        h("div", null, t("۱. در تلگرام به ربات @BotFather پیام دهید، دستور /newbot را بزنید و توکن (Token) را کپی کنید.")),
        h("div", null, t("۲. توکن را پایین وارد کنید، به ربات جدید خود یک پیام (مثلاً /start) بفرستید و «دریافت خودکار شناسه چت» را بزنید.")),
        h("div", null, t("۳. تنظیمات را ذخیره و با «ارسال پیام آزمایشی» تست کنید.")),
        h("div", null, t("۴. (اختیاری) برای ارسال فاکتور به گروه، ربات را به گروه اضافه کنید و «دریافت خودکار شناسه گروه» را بزنید."))
      ),
      h("label", null, t("توکن ربات تلگرام (Bot Token)")),
      h("div", { class: "btn-row", style: "align-items:center" },
        h("div", { style: "flex:1" }, tokenInput),
        toggleTokenBtn
      ),
      h("label", null, t("شناسه چت شخصی (Chat ID)")),
      h("div", { class: "btn-row", style: "align-items:center" },
        h("div", { style: "flex:1" }, chatIdInput),
        detectBtn
      ),
      h("label", null, t("شناسه گروه تلگرام (اختیاری)")),
      h("div", { class: "btn-row", style: "align-items:center" },
        h("div", { style: "flex:1" }, groupChatIdInput),
        detectGroupBtn
      ),
      h("label", null, t("مقصد ارسال فاکتورها و خروجی‌ها")),
      targetSelect,
      targetHint,
      h("div", { class: "btn-row" }, saveTgBtn, testTgBtn, disconnectTgBtn),
      tgMsg
    )
  );
}
