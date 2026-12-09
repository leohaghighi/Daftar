// public/js/welcome.js
// First-time Welcome & Setup Wizard (Workshop -> Invoice -> Telegram).

import { api, clearWorkshopImagesCache, getWorkshopImages } from "./api.js";
import { h, toFaDigits, toast, errorText, setAppDefaults } from "./util.js";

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
    logoDirty: false,
    telegram_bot_token: s.telegram_bot_token || "",
    telegram_chat_id: s.telegram_chat_id || "",
    telegram_group_chat_id: s.telegram_group_chat_id || "",
    telegram_schedule: s.telegram_schedule || "off",
  };

  async function savePartial(extra = {}) {
    const payload = {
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
    const r = await api("/api/settings", "PUT", payload);
    if (r.ok) {
      if (state.logoDirty) clearWorkshopImagesCache();
      state.logoDirty = false;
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
    toast("راه‌اندازی تکمیل شد");
    onDone();
  }

  function render() {
    const dots = [1, 2, 3].map((n) =>
      h("div", { class: "welcome-step-dot" + (n === step ? " active" : n < step ? " done" : "") })
    );
    let title = "";
    let subtitle = "";
    let bodyNodes = [];
    const msg = h("div", { class: "msg bad" });

    if (step === 1) {
      title = "خوش آمدید — مشخصات کارگاه";
      subtitle = "مرحله ۱ از ۳: مشخصات کارگاه خود را وارد کنید تا در فاکتورها و صفحه خانه نمایش داده شود.";
      const nameIn = h("input", { type: "text", value: state.workshop_name, oninput: (e) => { state.workshop_name = e.target.value; } });
      const phoneIn = h("input", { type: "text", inputmode: "tel", value: state.workshop_phone, oninput: (e) => { state.workshop_phone = e.target.value; } });
      const addrIn = h("textarea", { oninput: (e) => { state.workshop_address = e.target.value; } }, state.workshop_address);
      const idIn = h("input", { type: "text", value: state.workshop_id, oninput: (e) => { state.workshop_id = e.target.value; } });
      const modeSel = h("select", { value: state.home_header_mode, onchange: (e) => { state.home_header_mode = e.target.value; } },
        h("option", { value: "workshop" }, "نام کارگاه (پیش‌فرض)"),
        h("option", { value: "app" }, "نام برنامه"),
        h("option", { value: "logo" }, "لوگوی کارگاه")
      );
      bodyNodes = [
        h("label", null, "نام کارگاه / فروشنده"), nameIn,
        h("label", null, "تلفن"), phoneIn,
        h("label", null, "آدرس"), addrIn,
        h("label", null, "کد اقتصادی / شناسه ملی (اختیاری)"), idIn,
        h("label", null, "نمایش در نوار بالای خانه"), modeSel,
      ];
    } else if (step === 2) {
      title = "تنظیمات فاکتور";
      subtitle = "مرحله ۲ از ۳: تنظیمات پیش‌فرض فاکتور، اطلاعات بانکی و لوگو را وارد کنید.";
      const curSel = h("select", { value: state.currency, onchange: (e) => { state.currency = e.target.value; } },
        h("option", { value: "toman" }, "تومان"),
        h("option", { value: "rial" }, "ریال")
      );
      const paperSel = h("select", { value: state.default_paper_size, onchange: (e) => { state.default_paper_size = e.target.value; } },
        h("option", { value: "a4" }, "A4"),
        h("option", { value: "a5" }, "A5")
      );
      const fmtSel = h("select", { value: state.default_output_format, onchange: (e) => { state.default_output_format = e.target.value; } },
        h("option", { value: "pdf" }, "PDF"),
        h("option", { value: "png" }, "تصویر (PNG)")
      );
      const vatIn = h("input", { type: "text", inputmode: "numeric", value: toFaDigits(state.default_vat_percent), oninput: (e) => { state.default_vat_percent = e.target.value; } });
      const footerIn = h("input", { type: "text", value: state.invoice_footer, placeholder: "مثلاً: «کالای فروخته‌شده تا ۷ روز قابل تعویض است.»", oninput: (e) => { state.invoice_footer = e.target.value; } });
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
        } catch { toast("خواندن تصویر ناموفق بود"); }
      });
      bodyNodes = [
        h("div", { class: "row" },
          h("div", null, h("label", null, "واحد پول"), curSel),
          h("div", null, h("label", null, "درصد مالیات پیش‌فرض فاکتور (۰ تا ۱۰۰)"), vatIn)
        ),
        h("div", { class: "row" },
          h("div", null, h("label", null, "اندازهٔ کاغذ پیش‌فرض"), paperSel),
          h("div", null, h("label", null, "فرمت خروجی پیش‌فرض"), fmtSel)
        ),
        h("label", null, "متن پایین فاکتور (اختیاری)"), footerIn,
        h("div", { class: "row" },
          h("div", null, h("label", null, "شماره کارت"), cardIn),
          h("div", null, h("label", null, "به نام"), ownerIn)
        ),
        h("label", null, "لوگوی کارگاه (بالای فاکتور)"), logoIn, logoPrev,
      ];
    } else if (step === 3) {
      title = "اتصال ربات تلگرام";
      subtitle = "مرحله ۳ از ۳: برای پشتیبان خودکار و ارسال فاکتور، ربات تلگرام را متصل کنید.";
      const tokenIn = h("input", { type: "password", autocomplete: "off", value: state.telegram_bot_token, placeholder: "123456789:ABCdef...", oninput: (e) => { state.telegram_bot_token = e.target.value; } });
      const chatIn = h("input", { type: "text", autocomplete: "off", value: state.telegram_chat_id, placeholder: "مثلاً 123456789", oninput: (e) => { state.telegram_chat_id = e.target.value; } });
      const groupIn = h("input", { type: "text", autocomplete: "off", value: state.telegram_group_chat_id, placeholder: "مثلاً -1001234567890 (اختیاری)", oninput: (e) => { state.telegram_group_chat_id = e.target.value; } });
      const schedSel = h("select", { value: state.telegram_schedule, onchange: (e) => { state.telegram_schedule = e.target.value; } },
        h("option", { value: "off" }, "خاموش (فقط هنگام زدن دکمه پشتیبان)"),
        h("option", { value: "12h" }, "هر ۱۲ ساعت یک‌بار (۰۳:۳۰ و ۱۵:۳۰)"),
        h("option", { value: "24h" }, "هر ۲۴ ساعت یک‌بار (۰۳:۳۰ بامداد)")
      );
      const detectBtn = h("button", {
        type: "button",
        class: "btn btn-small",
        onclick: async () => {
          if (!state.telegram_bot_token.trim()) { toast("ابتدا توکن ربات تلگرام را وارد کنید."); return; }
          const r = await api("/api/telegram/detect-chat", "POST", { botToken: state.telegram_bot_token.trim() });
          if (r.ok && r.chatId) {
            state.telegram_chat_id = String(r.chatId);
            chatIn.value = state.telegram_chat_id;
            toast("شناسه چت پیدا شد");
          } else {
            msg.className = "msg bad";
            msg.textContent = errorText(r.error);
          }
        },
      }, "دریافت خودکار شناسه چت");
      bodyNodes = [
        h("p", { class: "hint" }, "۱. در تلگرام به ربات @BotFather پیام دهید، دستور /newbot را بزنید و توکن (Token) را کپی کنید."),
        h("label", null, "توکن ربات تلگرام (Bot Token)"), tokenIn,
        h("label", null, "شناسه چت شخصی (Chat ID)"), chatIn,
        h("div", { class: "btn-row", style: "margin-top:6px" }, detectBtn),
        h("label", null, "شناسه گروه تلگرام (اختیاری)"), groupIn,
        h("label", null, "پشتیبان‌گیری خودکار زمان‌بندی‌شده (به وقت تهران)"), schedSel,
      ];
    }

    const backBtn = step > 1 ? h("button", { type: "button", class: "btn", onclick: () => { step--; render(); } }, "قبلی") : null;
    const skipBtn = h("button", {
      type: "button",
      class: "btn",
      onclick: async () => {
        if (step < 3) { step++; render(); } else { await finishWizard(false); }
      },
    }, "رد کردن (بعداً)");
    const nextBtn = h("button", {
      type: "button",
      class: "btn btn-primary",
      onclick: async () => {
        nextBtn.disabled = true;
        msg.textContent = "";
        if (step < 3) {
          const r = await savePartial();
          nextBtn.disabled = false;
          if (!r.ok) { msg.className = "msg bad"; msg.textContent = errorText(r.error); return; }
          step++;
          render();
        } else {
          await finishWizard(true);
        }
      },
    }, step < 3 ? "بعدی" : "پایان و ورود به برنامه");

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
