// public/js/backup.js
// Backup screen: download/share a backup file, configure auto-backup & schedule for Telegram,
// toggle the home header backup badge, and safely restore from a file or the last 5 Telegram backups.

import { api } from "./api.js";
import { h, toFaDigits, formatNumber, errorText, toast, setAppDefaults, t, confirmModal } from "./util.js";
import { isoToJalali } from "./jalali.js";

const LABELS = {
  settings: t("تنظیمات"), products: t("کالا"), variants: t("تنوع کالا"), parties: t("شخص"),
  invoices: t("فاکتور"), invoice_items: t("ردیف فاکتور"), stock_movements: t("حرکت موجودی"), payments: t("دریافت/پرداخت"),
};

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes());
}

function formatTehranDateTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return t("؟");
  const tehran = new Date(n + 3.5 * 3600 * 1000);
  const iso = tehran.toISOString().slice(0, 10);
  const hm = tehran.toISOString().slice(11, 16);
  return toFaDigits(isoToJalali(iso)) + t(" — ساعت ") + toFaDigits(hm);
}

function parseTelegramBackups(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => x && x.file_id).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = h("a", { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function renderBackup(view) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const settingsRes = await api("/api/settings");
  const s = settingsRes.ok ? settingsRes.settings : {};
  if (settingsRes.ok) setAppDefaults(s);

  const telegramConfigured = !!(s.telegram_bot_token && s.telegram_chat_id);
  let telegramAutoSend = s.telegram_auto_send !== "0";
  let telegramSchedule = ["off", "12h", "24h"].includes(s.telegram_schedule) ? s.telegram_schedule : "off";
  let showHeaderBackup = s.show_header_backup !== "0";
  let tgBackups = parseTelegramBackups(s.telegram_backups);

  // ---------- 1) Make a backup ----------
  const makeMsg = h("div", { class: "hint" });
  const tgSendMsg = h("div", { class: "msg ok" });
  const readyBox = h("div", { class: "btn-row" });
  const makeBtn = h("button", { type: "button", class: "btn btn-primary btn-block", onclick: makeBackup }, t("ساخت فایل پشتیبان"));

  const headerToggleBox = h("input", {
    type: "checkbox",
    checked: showHeaderBackup,
    onchange: async () => {
      const next = headerToggleBox.checked;
      headerToggleBox.disabled = true;
      const r = await api("/api/backup/preferences", "POST", { show_header_backup: next ? "1" : "0" });
      headerToggleBox.disabled = false;
      if (!r.ok) {
        headerToggleBox.checked = !next;
        toast(errorText(r.error));
        return;
      }
      showHeaderBackup = next;
      setAppDefaults({ show_header_backup: next ? "1" : "0" });
      window.dispatchEvent(new CustomEvent("ledger:backup-ui"));
      toast(next ? t("نمایش در نوار بالای خانه روشن شد") : t("نمایش در نوار بالای خانه خاموش شد"));
    },
  });

  async function sendBackupToTelegram() {
    tgSendMsg.className = "msg ok";
    tgSendMsg.textContent = t("در حال ارسال پشتیبان به تلگرام…");
    const r = await api("/api/telegram/send-backup", "POST", {});
    if (!r.ok) {
      tgSendMsg.className = "msg bad";
      tgSendMsg.textContent = t("ارسال به تلگرام انجام نشد: ") + errorText(r.error);
      return false;
    }
    if (Array.isArray(r.backups)) {
      tgBackups = r.backups;
      drawTelegramBackupsList();
    }
    tgSendMsg.className = "msg ok";
    tgSendMsg.textContent = t("✅ فایل پشتیبان به تلگرام ارسال شد.");
    toast("پشتیبان به تلگرام ارسال شد");
    return true;
  }

  async function makeBackup() {
    makeBtn.disabled = true;
    readyBox.replaceChildren();
    tgSendMsg.textContent = "";
    makeMsg.textContent = t("لطفاً صبر کنید…");
    let res;
    try {
      res = await fetch("/api/backup", { credentials: "same-origin" });
    } catch (e) {
      makeBtn.disabled = false;
      makeMsg.textContent = errorText("network_error");
      return;
    }
    makeBtn.disabled = false;
    if (!res.ok) {
      makeMsg.textContent = errorText("server_error");
      return;
    }
    const blob = await res.blob();
    setAppDefaults({ last_backup_at: String(Date.now()) });
    window.dispatchEvent(new CustomEvent("ledger:backup-ui"));

    const file = new File([blob], "ledger-backup-" + stamp() + ".json", { type: "application/json" });
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    makeMsg.textContent = t("فایل آماده است (") + toFaDigits(sizeKb) + t(" کیلوبایت). آن را جای امنی ذخیره کنید.") +
      (file.size >= 3 * 1024 * 1024 ? t(" ⚠️ هشدار: حجم فایل به سقف مجاز بازیابی (حدود ۴ مگابایت) نزدیک است؛ پیشنهاد می‌شود سال‌های قبل را در بخش «بستن سال مالی» آرشیو کنید.") : "");
    const buttons = [];
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      buttons.push(h("button", {
        type: "button", class: "btn btn-primary",
        onclick: async () => {
          try { await navigator.share({ files: [file], title: t("پشتیبان") }); }
          catch (e) { if (!e || e.name !== "AbortError") toast("اشتراک‌گذاری انجام نشد؛ از «دانلود» استفاده کنید"); }
        },
      }, t("اشتراک‌گذاری / ذخیره")));
    }
    buttons.push(h("button", { type: "button", class: "btn", onclick: () => download(file) }, t("دانلود")));
    readyBox.replaceChildren(...buttons);

    if (telegramConfigured && telegramAutoSend) {
      await sendBackupToTelegram();
    }
  }

  // ---------- 2) Auto-backup settings (Telegram connection lives in Settings) ----------
  const autoSendBox = h("input", { type: "checkbox", checked: telegramAutoSend });
  const scheduleSelect = h("select", { value: telegramSchedule },
    h("option", { value: "off" }, t("خاموش (فقط هنگام زدن دکمه پشتیبان)")),
    h("option", { value: "12h" }, t("هر ۱۲ ساعت یک‌بار (۰۳:۳۰ و ۱۵:۳۰)")),
    h("option", { value: "24h" }, t("هر ۲۴ ساعت یک‌بار (۰۳:۳۰ بامداد)"))
  );
  const autoMsg = h("div", { class: "msg ok" });
  const saveAutoBtn = h("button", {
    type: "button",
    class: "btn btn-primary",
    onclick: saveAutoBackupPrefs,
  }, t("ذخیره تنظیمات بکاپ خودکار"));

  async function saveAutoBackupPrefs() {
    saveAutoBtn.disabled = true;
    autoMsg.className = "msg ok";
    autoMsg.textContent = t("در حال ذخیره…");
    const r = await api("/api/backup/preferences", "POST", {
      telegram_auto_send: autoSendBox.checked ? "1" : "0",
      telegram_schedule: scheduleSelect.value,
    });
    saveAutoBtn.disabled = false;
    if (!r.ok) {
      autoMsg.className = "msg bad";
      autoMsg.textContent = errorText(r.error);
      return;
    }
    telegramAutoSend = autoSendBox.checked;
    telegramSchedule = scheduleSelect.value;
    setAppDefaults({
      telegram_auto_send: telegramAutoSend ? "1" : "0",
      telegram_schedule: telegramSchedule,
    });
    autoMsg.className = "msg ok";
    autoMsg.textContent = t("تنظیمات پشتیبان خودکار ذخیره شد.");
    toast("تنظیمات بکاپ خودکار ذخیره شد");
  }

  const autoBackupCard = h("div", { class: "card" },
    h("h2", { class: "section-title" }, t("⏱️ تنظیمات پشتیبان خودکار تلگرام")),
    h("div", { class: "note" },
      telegramConfigured
        ? t("ربات تلگرام متصل است. برای تغییر توکن یا چت، به صفحهٔ «تنظیمات» بروید.")
        : t("ربات تلگرام هنوز متصل نشده است. ابتدا از صفحهٔ «تنظیمات» ربات را متصل کنید.")
    ),
    h("div", { class: "btn-row", style: "margin-bottom:10px" },
      h("a", { class: "btn btn-small", href: "#/settings" }, t("⚙️ تنظیمات اتصال تلگرام"))
    ),
    h("label", { class: "check-row" }, autoSendBox, t(" هنگام ساخت پشتیبان جدید، فایل به‌طور خودکار به تلگرام ارسال شود")),
    h("label", null, t("پشتیبان‌گیری خودکار زمان‌بندی‌شده (به وقت تهران)")),
    scheduleSelect,
    h("div", { class: "btn-row" }, saveAutoBtn),
    autoMsg
  );

  // ---------- 3) Restore (file + last 5 Telegram backups with safe confirmation) ----------
  const restoreMsg = h("div", { class: "msg bad" });
  const summary = h("div", { class: "note" });
  const confirmBox = h("input", { type: "checkbox" });
  const confirmRow = h("label", { class: "check-row" }, confirmBox,
    t(" می‌دانم که همهٔ اطلاعات فعلی پاک و با این فایل جایگزین می‌شود."));
  const restoreBtn = h("button", { type: "button", class: "btn btn-danger btn-block", disabled: true, onclick: doRestore }, t("جایگزینی اطلاعات با این پشتیبان"));
  const restorePanel = h("div", { hidden: true }, summary, confirmRow, restoreBtn);
  const fileInput = h("input", { type: "file", accept: ".json,application/json" });
  let loaded = null;

  confirmBox.addEventListener("change", () => { restoreBtn.disabled = !confirmBox.checked || !loaded; });

  fileInput.addEventListener("change", async () => {
    loaded = null;
    restorePanel.hidden = true;
    restoreMsg.textContent = "";
    confirmBox.checked = false;
    restoreBtn.disabled = true;
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (e) {
      restoreMsg.className = "msg bad";
      restoreMsg.textContent = errorText("not_a_backup");
      return;
    }
    if (!data || data.format !== "ledger-backup" || !data.tables) {
      restoreMsg.className = "msg bad";
      restoreMsg.textContent = errorText("not_a_backup");
      return;
    }
    loaded = data;
    const when = data.exported_at ? isoToJalali(String(data.exported_at).slice(0, 10)) : t("؟");
    const lines = Object.keys(LABELS)
      .filter((k) => Array.isArray(data.tables[k]) && k !== "settings")
      .map((k) => LABELS[k] + ": " + formatNumber(data.tables[k].length));
    summary.replaceChildren(
      h("div", null, t("تاریخ ساخت پشتیبان: ") + toFaDigits(when) + " (" + toFaDigits(Math.max(1, Math.round(file.size / 1024))) + t(" کیلوبایت)")),
      h("div", null, lines.join(t("، "))),
      file.size >= 3 * 1024 * 1024
        ? h("div", { style: "color:var(--bad);margin-top:4px" }, t("⚠️ حجم این فایل به سقف مجاز بازیابی (حدود ۴ مگابایت) نزدیک است."))
        : null
    );
    restorePanel.hidden = false;
  });

  async function doRestore() {
    if (!loaded || !confirmBox.checked) return;
    restoreBtn.disabled = true;
    restoreMsg.className = "msg ok";
    restoreMsg.textContent = t("در حال بازیابی… لطفاً صفحه را نبندید.");
    const r = await api("/api/restore", "POST", { confirm: true, backup: loaded });
    if (!r.ok) {
      restoreMsg.className = "msg bad";
      restoreMsg.textContent = errorText(r.error);
      restoreBtn.disabled = !confirmBox.checked;
      return;
    }
    restoreMsg.className = "msg ok";
    restoreMsg.textContent = t("بازیابی انجام شد. اطلاعات برنامه با فایل پشتیبان یکی شد.");
    loaded = null;
    restorePanel.hidden = true;
    fileInput.value = "";
    toast("بازیابی انجام شد");
  }

  // Safe Telegram backup restore (last 5)
  let selectedTgBackup = null;
  const tgListBox = h("div", { class: "tg-backup-list" });
  const tgRestoreInfo = h("div", { class: "note" });
  const tgConfirmBox = h("input", { type: "checkbox" });
  const tgConfirmRow = h("label", { class: "check-row" }, tgConfirmBox,
    t(" می‌دانم که همهٔ اطلاعات فعلی پاک و با این پشتیبان تلگرام جایگزین می‌شود."));
  const tgRestoreBtn = h("button", {
    type: "button",
    class: "btn btn-danger btn-block",
    disabled: true,
    onclick: doTelegramRestore,
  }, t("جایگزینی اطلاعات با این پشتیبان تلگرام"));
  const tgCancelSelectBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      selectedTgBackup = null;
      tgRestorePanel.hidden = true;
      tgConfirmBox.checked = false;
      tgRestoreBtn.disabled = true;
      drawTelegramBackupsList();
    },
  }, t("انصراف"));
  const tgRestorePanel = h("div", { hidden: true, style: "margin-top:10px" },
    tgRestoreInfo, tgConfirmRow, h("div", { class: "btn-row" }, tgRestoreBtn, tgCancelSelectBtn)
  );
  const tgRestoreMsg = h("div", { class: "msg bad" });

  tgConfirmBox.addEventListener("change", () => {
    tgRestoreBtn.disabled = !tgConfirmBox.checked || !selectedTgBackup;
  });

  function drawTelegramBackupsList() {
    if (!tgBackups.length) {
      tgListBox.replaceChildren(
        h("div", { class: "hint" }, t("هنوز پشتیبانی به تلگرام ارسال نشده است."))
      );
      return;
    }
    tgListBox.replaceChildren(
      ...tgBackups.map((item) => {
        const isSel = selectedTgBackup && selectedTgBackup.file_id === item.file_id;
        const kb = toFaDigits(Math.max(1, Math.round((item.size || 0) / 1024)));
        const srcText = item.source === "scheduled" ? t("زمان‌بندی‌شده") : t("دستی");
        return h("div", { class: "tg-backup-row" + (isSel ? " selected" : "") },
          h("div", { class: "tg-backup-meta" },
            h("div", { class: "tg-backup-title" }, formatTehranDateTime(item.sent_at)),
            h("div", { class: "tg-backup-sub" }, srcText + " • " + kb + t(" کیلوبایت"))
          ),
          h("button", {
            type: "button",
            class: isSel ? "btn btn-small btn-primary" : "btn btn-small",
            onclick: () => {
              selectedTgBackup = item;
              tgRestoreMsg.textContent = "";
              tgConfirmBox.checked = false;
              tgRestoreBtn.disabled = true;
              tgRestoreInfo.textContent = t("پشتیبان انتخاب‌شده: ") + formatTehranDateTime(item.sent_at) +
                " (" + srcText + t("). تا تیک تأیید را نزنید، هیچ تغییری انجام نمی‌شود.");
              tgRestorePanel.hidden = false;
              drawTelegramBackupsList();
            },
          }, isSel ? t("انتخاب‌شده") : t("انتخاب"))
        );
      })
    );
  }

  async function doTelegramRestore() {
    if (!selectedTgBackup || !tgConfirmBox.checked) return;
    const whenText = formatTehranDateTime(selectedTgBackup.sent_at);
    if (!(await confirmModal(t("آیا مطمئن هستید؟ همهٔ اطلاعات فعلی با پشتیبان «") + whenText + t("» جایگزین می‌شود و قابل برگشت نیست.")))) {
      return;
    }
    tgRestoreBtn.disabled = true;
    tgRestoreMsg.className = "msg ok";
    tgRestoreMsg.textContent = t("در حال دریافت و بازیابی از تلگرام… لطفاً صفحه را نبندید.");
    const r = await api("/api/telegram/restore", "POST", {
      confirm: true,
      file_id: selectedTgBackup.file_id,
    });
    if (!r.ok) {
      tgRestoreMsg.className = "msg bad";
      tgRestoreMsg.textContent = errorText(r.error);
      tgRestoreBtn.disabled = !tgConfirmBox.checked;
      return;
    }
    tgRestoreMsg.className = "msg ok";
    tgRestoreMsg.textContent = t("✅ بازیابی از تلگرام با موفقیت انجام شد.");
    selectedTgBackup = null;
    tgRestorePanel.hidden = true;
    tgConfirmBox.checked = false;
    tgRestoreBtn.disabled = true;
    drawTelegramBackupsList();
    toast("بازیابی از تلگرام انجام شد");
  }

  drawTelegramBackupsList();

  view.replaceChildren(
    h("h1", { class: "page-title" }, t("پشتیبان‌گیری")),
    h("div", { class: "card" },
      h("h2", { class: "section-title" }, t("گرفتن پشتیبان")),
      h("p", { class: "note" }, t("یک فایل شامل همهٔ اطلاعات (کالاها، اشخاص، فاکتورها، موجودی، تنظیمات) ساخته می‌شود. رمز عبور در فایل نیست.")),
      makeBtn, makeMsg, readyBox, tgSendMsg,
      h("label", { class: "check-row", style: "margin-top:12px" }, headerToggleBox, t(" نمایش زمان آخرین پشتیبان در نوار بالای صفحهٔ خانه"))
    ),
    autoBackupCard,
    h("div", { class: "card" },
      h("h2", { class: "section-title" }, t("بازیابی از فایل پشتیبان")),
      h("p", { class: "note" }, t("هشدار: بازیابی همهٔ اطلاعات فعلی را جایگزین می‌کند. قبل از آن حتماً یک پشتیبان تازه بگیرید.")),
      h("label", null, t("انتخاب فایل پشتیبان از دستگاه")), fileInput,
      restorePanel, restoreMsg,
      h("h3", { class: "section-title", style: "margin-top:16px" }, t("بازیابی از پشتیبان‌های تلگرام (۵ تای آخر)")),
      h("p", { class: "hint" }, t("برای جلوگیری از بازیابی اشتباهی، ابتدا یک مورد را «انتخاب» کنید، سپس تیک تأیید و دکمهٔ جایگزینی را بزنید.")),
      tgListBox, tgRestorePanel, tgRestoreMsg
    ),
    h("a", { class: "btn btn-block", href: "#/" }, t("بازگشت"))
  );
}
