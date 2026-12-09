// public/js/welcome.js
// First-time Welcome & Setup Wizard (Language -> Workshop -> Invoice -> Telegram).

import { api, clearWorkshopImagesCache, getWorkshopImages } from "./api.js";
import {
  h, t, getLang, setLang, toFaDigits, toast, errorText, setAppDefaults,
} from "./util.js";

function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const image = new Image();
      image.onerror = reject;
      image.onload = () => {
        const max = 480;
        const scale = Math.min(1, max / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        let out = canvas.toDataURL("image/png");
        if (out.length > 350000) out = canvas.toDataURL("image/jpeg", 0.85);
        resolve(out);
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export async function renderWelcome(root, onDone) {
  let step = 1;
  const [res, imgs] = await Promise.all([api("/api/settings"), getWorkshopImages()]);
  const s = res.ok ? { ...res.settings, ...imgs } : { ...imgs };

  const state = {
    language: s.language || getLang() || "fa",
    workshop_name: s.workshop_name || "",
    workshop_phone: s.workshop_phone || "",
    workshop_address: s.workshop_address || "",
    workshop_id: s.workshop_id || "",
    home_header_mode: s.home_header_mode || "workshop",
    currency: s.currency || "toman",
    default_paper_size: s.default_paper_size || "a4",
    default_output_format: s.default_output_format || "pdf",
    default_vat_percent: s.default_vat_percent || "0",
    invoice_footer: s.invoice_footer || "",
    bank_card: s.bank_card || "",
    bank_account: s.bank_account || "",
    bank_sheba: s.bank_sheba || "",
    bank_owner: s.bank_owner || "",
    workshop_logo: s.workshop_logo || "",
    workshop_signature: s.workshop_signature || "",
    logoDirty: false,
    signatureDirty: false,
    telegram_bot_token: s.telegram_bot_token || "",
    telegram_chat_id: s.telegram_chat_id || "",
    telegram_group_chat_id: s.telegram_group_chat_id || "",
    telegram_schedule: s.telegram_schedule || "off",
  };
  setLang(state.language);

  async function savePartial(extra = {}) {
    const payload = {
      language: state.language,
      workshop_name: state.workshop_name,
      workshop_phone: state.workshop_phone,
      workshop_address: state.workshop_address,
      workshop_id: state.workshop_id,
      home_header_mode: state.home_header_mode,
      currency: state.currency,
      default_paper_size: state.default_paper_size,
      default_output_format: state.default_output_format,
      default_vat_percent: state.default_vat_percent || "0",
      invoice_footer: state.invoice_footer,
      bank_card: state.bank_card,
      bank_account: state.bank_account,
      bank_sheba: state.bank_sheba,
      bank_owner: state.bank_owner,
      ...extra,
    };
    if (state.logoDirty) payload.workshop_logo = state.workshop_logo;
    if (state.signatureDirty) payload.workshop_signature = state.workshop_signature;
    const r = await api("/api/settings", "PUT", payload);
    if (r.ok) {
      if (state.logoDirty || state.signatureDirty) clearWorkshopImagesCache();
      state.logoDirty = false;
      state.signatureDirty = false;
      setAppDefaults(r.settings);
    }
    return r;
  }

  async function finishWizard(saveTelegram) {
    if (saveTelegram && state.telegram_bot_token.trim() && state.telegram_chat_id.trim()) {
      await api("/api/telegram/settings", "PUT", {
        botToken: state.telegram_bot_token.trim(),
        chatId: state.telegram_chat_id.trim(),
        groupChatId: state.telegram_group_chat_id.trim(),
      });
    }
    if (state.telegram_schedule && state.telegram_schedule !== "off") {
      await api("/api/telegram/backup-settings", "PUT", {
        autoSend: true,
        schedule: state.telegram_schedule,
      });
    }
    await savePartial({ onboarding_done: "1" });
    try { localStorage.setItem("daftar_onboarding_done", "1"); } catch {}
    toast(t("راه‌اندازی تکمیل شد"));
    onDone();
  }

  function render() {
    const dots = [1, 2, 3, 4].map((n) =>
      h("div", {
        class: "welcome-step-dot" + (n === step ? " active" : n < step ? " done" : ""),
      })
    );

    let title = "";
    let subtitle = "";
    let bodyNodes = [];
    const msg = h("div", { class: "msg bad" });

    if (step === 1) {
      title = t("خوش آمدید");
      subtitle = t("مرحله ۱ از ۴ — زبان") + " · " + t("زبان خود را انتخاب کنید");
      const faBtn = h("button", {
        type: "button",
        class: "lang-card" + (state.language === "fa" ? " active" : ""),
        onclick: () => {
          state.language = "fa";
          setLang("fa");
          render();
        },
      }, h("span", null, "🇮🇷 فارسی"), h("span", { class: "hint", style: "margin:0" }, "راست‌به‌چپ (RTL)"));
      const enBtn = h("button", {
        type: "button",
        class: "lang-card" + (state.language === "en" ? " active" : ""),
        onclick: () => {
          state.language = "en";
          setLang("en");
          render();
        },
      }, h("span", null, "🇬🇧 English"), h("span", { class: "hint", style: "margin:0" }, "Left-to-Right (LTR)"));
      bodyNodes = [
        h("div", { class: "lang-grid" }, faBtn, enBtn),
        h("p", { class: "hint" }, t("تنظیمات اختیاری هستند؛ هر مرحله را می‌توانید بعداً از بخش «تنظیمات» تغییر دهید.")),
      ];
    } else if (step === 2) {
      title = t("مرحله ۲ از ۴ — مشخصات کارگاه");
      subtitle = t("مشخصات کارگاه خود را وارد کنید تا در فاکتورها و صفحه خانه نمایش داده شود.");
      const nameIn = h("input", { type: "text", value: state.workshop_name, oninput: (e) => { state.workshop_name = e.target.value; } });
      const phoneIn = h("input", { type: "text", inputmode: "tel", value: state.workshop_phone, oninput: (e) => { state.workshop_phone = e.target.value; } });
      const addrIn = h("textarea", { oninput: (e) => { state.workshop_address = e.target.value; } }, state.workshop_address);
      const idIn = h("input", { type: "text", value: state.workshop_id, oninput: (e) => { state.workshop_id = e.target.value; } });
      const modeSel = h("select", {
        value: state.home_header_mode,
        onchange: (e) => { state.home_header_mode = e.target.value; },
      },
        h("option", { value: "workshop" }, t("نام کارگاه (پیش‌فرض)")),
        h("option", { value: "app" }, t("نام برنامه")),
        h("option", { value: "logo" }, t("لوگوی کارگاه (فقط تصویر)"))
      );
      bodyNodes = [
        h("label", null, t("نام کارگاه / فروشنده")), nameIn,
        h("label", null, t("تلفن")), phoneIn,
        h("label", null, t("آدرس")), addrIn,
        h("label", null, t("کد اقتصادی / شناسه ملی (اختیاری)")), idIn,
        h("label", null, t("نمایش در نوار بالای خانه")), modeSel,
      ];
    } else if (step === 3) {
      title = t("مرحله ۳ از ۴ — تنظیمات فاکتور");
      subtitle = t("تنظیمات پیش‌فرض فاکتور، اطلاعات بانکی و لوگو را تنظیم کنید.");
      const curSel = h("select", { value: state.currency, onchange: (e) => { state.currency = e.target.value; } },
        h("option", { value: "toman" }, t("تومان")),
        h("option", { value: "rial" }, t("ریال"))
      );
      const paperSel = h("select", { value: state.default_paper_size, onchange: (e) => { state.default_paper_size = e.target.value; } },
        h("option", { value: "a4" }, "A4"),
        h("option", { value: "a5" }, "A5")
      );
      const fmtSel = h("select", { value: state.default_output_format, onchange: (e) => { state.default_output_format = e.target.value; } },
        h("option", { value: "pdf" }, "PDF"),
        h("option", { value: "png" }, t("تصویر (PNG)"))
      );
      const vatIn = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(state.default_vat_percent), oninput: (e) => { state.default_vat_percent = e.target.value; } });
      const footerIn = h("input", { type: "text", value: state.invoice_footer, placeholder: t("مثلاً: «کالای فروخته‌شده تا ۷ روز قابل تعویض است.»"), oninput: (e) => { state.invoice_footer = e.target.value; } });
      const cardIn = h("input", { type: "text", inputmode: "numeric", value: state.bank_card, oninput: (e) => { state.bank_card = e.target.value; } });
      const ownerIn = h("input", { type: "text", value: state.bank_owner, oninput: (e) => { state.bank_owner = e.target.value; } });
      const logoIn = h("input", { type: "file", accept: "image/*" });
      const logoPrev = h("img", { class: "settings-image-preview", hidden: !state.workshop_logo, ...(state.workshop_logo ? { src: state.workshop_logo } : {}) });
      logoIn.addEventListener("change", async () => {
        const f = logoIn.files && logoIn.files[0];
        if (!f) return;
        try {
          state.workshop_logo = await compressImage(f);
          state.logoDirty = true;
          logoPrev.src = state.workshop_logo;
          logoPrev.hidden = false;
        } catch { toast(t("خواندن تصویر ناموفق بود")); }
      });
      bodyNodes = [
        h("div", { class: "row" },
          h("div", null, h("label", null, t("واحد پول")), curSel),
          h("div", null, h("label", null, t("درصد مالیات پیش‌فرض فاکتور (۰ تا ۱۰۰)")), vatIn)
        ),
        h("div", { class: "row" },
          h("div", null, h("label", null, t("اندازهٔ کاغذ پیش‌فرض")), paperSel),
          h("div", null, h("label", null, t("فرمت خروجی پیش‌فرض")), fmtSel)
        ),
        h("label", null, t("متن پایین فاکتور (اختیاری)")), footerIn,
        h("div", { class: "row" },
          h("div", null, h("label", null, t("شماره کارت")), cardIn),
          h("div", null, h("label", null, t("به نام")), ownerIn)
        ),
        h("label", null, t("لوگوی کارگاه (بالای فاکتور)")), logoIn, logoPrev,
      ];
    } else if (step === 4) {
      title = t("مرحله ۴ از ۴ — ربات تلگرام");
      subtitle = t("برای دریافت خودکار پشتیبان و ارسال فاکتور، ربات تلگرام را متصل کنید.");
      const tokenIn = h("input", { type: "password", autocomplete: "off", value: state.telegram_bot_token, placeholder: "123456789:ABCdef...", oninput: (e) => { state.telegram_bot_token = e.target.value; } });
      const chatIn = h("input", { type: "text", autocomplete: "off", value: state.telegram_chat_id, placeholder: t("مثلاً 123456789"), oninput: (e) => { state.telegram_chat_id = e.target.value; } });
      const groupIn = h("input", { type: "text", autocomplete: "off", value: state.telegram_group_chat_id, placeholder: t("مثلاً -1001234567890 (اختیاری)"), oninput: (e) => { state.telegram_group_chat_id = e.target.value; } });
      const schedSel = h("select", { value: state.telegram_schedule, onchange: (e) => { state.telegram_schedule = e.target.value; } },
        h("option", { value: "off" }, t("خاموش (فقط هنگام زدن دکمه پشتیبان)")),
        h("option", { value: "12h" }, t("هر ۱۲ ساعت یک‌بار (۰۳:۳۰ و ۱۵:۳۰)")),
        h("option", { value: "24h" }, t("هر ۲۴ ساعت یک‌بار (۰۳:۳۰ بامداد)"))
      );
      const detectBtn = h("button", {
        type: "button",
        class: "btn btn-small",
        onclick: async () => {
          if (!state.telegram_bot_token.trim()) { toast(t("ابتدا توکن ربات تلگرام را وارد کنید.")); return; }
          const r = await api("/api/telegram/detect-chat", "POST", { botToken: state.telegram_bot_token.trim() });
          if (r.ok && r.chatId) {
            state.telegram_chat_id = String(r.chatId);
            chatIn.value = state.telegram_chat_id;
            toast(t("شناسه چت پیدا شد"));
          } else {
            msg.className = "msg bad";
            msg.textContent = errorText(r.error);
          }
        },
      }, t("دریافت خودکار شناسه چت"));
      bodyNodes = [
        h("p", { class: "hint" }, t("۱. در تلگرام به ربات @BotFather پیام دهید، دستور /newbot را بزنید و توکن (Token) را کپی کنید.")),
        h("label", null, t("توکن ربات تلگرام (Bot Token)")), tokenIn,
        h("label", null, t("شناسه چت شخصی (Chat ID)")), chatIn,
        h("div", { class: "btn-row", style: "margin-top:6px" }, detectBtn),
        h("label", null, t("شناسه گروه تلگرام (اختیاری)")), groupIn,
        h("label", null, t("پشتیبان‌گیری خودکار زمان‌بندی‌شده (به وقت تهران)")), schedSel,
      ];
    }

    const backBtn = step > 1
      ? h("button", { type: "button", class: "btn", onclick: () => { step--; render(); } }, t("قبلی"))
      : null;

    const skipBtn = h("button", {
      type: "button",
      class: "btn",
      onclick: async () => {
        if (step < 4) {
          if (step === 1) await savePartial();
          step++;
          render();
        } else {
          await finishWizard(false);
        }
      },
    }, t("رد کردن (بعداً)"));

    const nextBtn = h("button", {
      type: "button",
      class: "btn btn-primary",
      onclick: async () => {
        nextBtn.disabled = true;
        msg.textContent = "";
        if (step < 4) {
          const r = await savePartial();
          nextBtn.disabled = false;
          if (!r.ok) { msg.className = "msg bad"; msg.textContent = errorText(r.error); return; }
          step++;
          render();
        } else {
          await finishWizard(true);
        }
      },
    }, step < 4 ? t("بعدی") : t("پایان و ورود به برنامه"));

    root.replaceChildren(
      h("div", { class: "welcome-wrap" },
        h("div", { class: "welcome-card" },
          h("div", { class: "welcome-steps" }, dots),
          h("h1", { class: "page-title", style: "margin-top:0" }, title),
          h("p", { class: "note" }, subtitle),
          ...bodyNodes,
          msg,
          h("div", { class: "welcome-actions" },
            h("div", { class: "welcome-actions-right" }, backBtn, skipBtn),
            nextBtn
          )
        )
      )
    );
  }

  render();
}
