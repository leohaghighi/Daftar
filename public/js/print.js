// public/js/print.js
// "Invoice output" dialog: shows a preview of the invoice (A4 or A5) and lets the owner
// share/save it as PDF or PNG image, print it (computers), or send it to Telegram.
// The drawing itself lives in invoice-render.js. Files are generated BEFORE the buttons
// are enabled, so sharing/printing runs directly inside the click (iPhone Safari requires that).

import { getWorkshopImages } from "./api.js";
import { h, toast, toFaDigits, errorText, getAppDefaults, t } from "./util.js";
import { renderInvoicePages, pagesToPdf, canvasToBlob, invoiceFileBase } from "./invoice-render.js";
import { renderStatementPages, statementFileBase } from "./statement-render.js";
import { renderReturnPages, returnFileBase } from "./return-render.js";

const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function printStyle(size) {
  let el = document.getElementById("print-page-style");
  if (!el) {
    el = document.createElement("style");
    el.id = "print-page-style";
    document.head.append(el);
  }
  el.textContent = "@page { size: " + (size === "a5" ? "A5" : "A4") + "; margin: 0; }";
}

// Output dialog for an invoice.
export function openInvoiceOutput(inv, settings = {}) {
  const kind = inv.type === "sale" ? t("فروش") : t("خرید");
  const caption = t("🧾 فاکتور ") + kind + t(" شماره ") + toFaDigits(inv.number) +
    (inv.party_name ? " — " + inv.party_name : "");
  openOutput({
    title: t("خروجی فاکتور"),
    shareTitle: t("فاکتور"),
    caption,
    needImages: inv.type === "sale",
    render: (size, imgs) => renderInvoicePages(inv, { ...settings, ...imgs }, size),
    fileBase: (size) => invoiceFileBase(inv, size),
  });
}

// Output dialog for a person's account statement. account = response of GET /api/accounts/:id.
export function openReturnOutput(ret, settings = {}) {
  const caption = t("↩️ مرجوعی فروش شماره ") + toFaDigits(ret.number) +
    (ret.party_name ? " — " + ret.party_name : "");
  openOutput({
    title: t("خروجی مرجوعی فروش"),
    shareTitle: t("مرجوعی فروش"),
    caption,
    needImages: true,
    render: (size, imgs) => renderReturnPages(ret, { ...settings, ...imgs }, size),
    fileBase: (size) => returnFileBase(ret, size),
  });
}

export function openStatementOutput(account, settings = {}) {
  const caption = t("📒 صورت‌حساب") + (account.party && account.party.name ? " " + account.party.name : "");
  openOutput({
    title: t("خروجی صورت‌حساب"),
    shareTitle: t("صورت‌حساب"),
    caption,
    needImages: false,
    render: (size) => renderStatementPages(account, settings, size),
    fileBase: (size) => statementFileBase(account.party, size),
  });
}

// Generic dialog: opts = { title, shareTitle, caption, render(size) -> canvases, fileBase(size) -> text }.
function openOutput(opts) {
  const defs = getAppDefaults();
  let size = defs.default_paper_size || "a4";
  let format = defs.default_output_format || "pdf";
  let ready = null; // { size, pdf: File, pngs: File[], urls: string[] }
  let token = 0; // ignores results of an older render when the size changed meanwhile

  const overlay = h("div", { class: "modal-backdrop" });
  const sheet = h("div", { class: "modal-sheet output-sheet", role: "dialog", "aria-modal": "true" });
  overlay.append(sheet);

  const preview = h("div", { class: "output-preview" });
  const status = h("div", { class: "hint" });
  const sizeChips = {};
  const formatChips = {};
  const mkChip = (map, key, label, onPick) => {
    map[key] = h("button", { type: "button", class: "chip", onclick: () => onPick(key) }, label);
    return map[key];
  };
  const mark = () => {
    for (const k of Object.keys(sizeChips)) sizeChips[k].classList.toggle("active", k === size);
    for (const k of Object.keys(formatChips)) formatChips[k].classList.toggle("active", k === format);
  };

  const shareBtn = h("button", { type: "button", class: "btn btn-primary", disabled: true, onclick: doShare }, t("اشتراک‌گذاری / ذخیره"));
  const downloadBtn = h("button", { type: "button", class: "btn", disabled: true, onclick: doDownload }, t("دانلود"));
  const tgBtn = h("button", { type: "button", class: "btn", disabled: true, onclick: doSendTelegram }, t("📤 ارسال به تلگرام"));
  const printBtn = h("button", { type: "button", class: "btn", disabled: true, onclick: doPrint }, t("چاپ"));
  const closeBtn = h("button", { type: "button", class: "btn", onclick: close }, t("بستن"));

  sheet.append(
    h("h2", { class: "section-title" }, opts.title),
    h("div", { class: "seg" },
      mkChip(sizeChips, "a4", "A4", pickSize), mkChip(sizeChips, "a5", "A5", pickSize)),
    h("div", { class: "seg" },
      mkChip(formatChips, "pdf", "PDF", pickFormat), mkChip(formatChips, "png", t("تصویر (PNG)"), pickFormat)),
    preview,
    status,
    h("div", { class: "btn-row" },
      navigator.canShare ? shareBtn : null,
      downloadBtn,
      defs.telegram_configured ? tgBtn : null,
      IS_IOS ? null : printBtn,
      closeBtn)
  );

  function close() {
    document.removeEventListener("keydown", onKey);
    document.body.style.overflow = "";
    overlay.remove();
    token += 1;
    clearPrintRoot();
    if (ready) ready.urls.forEach((u) => URL.revokeObjectURL(u));
  }
  function onKey(e) {
    if (e.key === "Escape") close();
  }
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener("keydown", onKey);

  function setButtons(on) {
    shareBtn.disabled = !on;
    downloadBtn.disabled = !on;
    tgBtn.disabled = !on;
    printBtn.disabled = !on;
  }
  function clearPrintRoot() {
    const root = document.getElementById("print-root");
    if (root) root.replaceChildren();
  }

  function pickSize(next) {
    if (next === size) return;
    size = next;
    build();
  }
  function pickFormat(next) {
    format = next;
    mark();
  }

  async function build() {
    mark();
    setButtons(false);
    const mine = ++token;
    if (ready) ready.urls.forEach((u) => URL.revokeObjectURL(u));
    ready = null;
    clearPrintRoot();
    preview.replaceChildren(h("div", { class: "empty" }, t("در حال آماده‌سازی…")));
    status.textContent = "";
    try {
      const imgs = opts.needImages ? await getWorkshopImages() : {};
      const pages = await opts.render(size, imgs);
      const base = opts.fileBase(size);
      const pngBlobs = await Promise.all(pages.map((c) => canvasToBlob(c, "image/png")));
      const pdfBlob = await pagesToPdf(pages, size);
      if (mine !== token) return;
      const pngs = pngBlobs.map((b, i) =>
        new File([b], base + (pages.length > 1 ? "-p" + (i + 1) : "") + ".png", { type: "image/png" }));
      const pdf = new File([pdfBlob], base + ".pdf", { type: "application/pdf" });
      const urls = pngs.map((f) => URL.createObjectURL(f));
      ready = { size, pdf, pngs, urls };
      preview.replaceChildren(...urls.map((u) => h("img", { class: "output-page", src: u, alt: opts.shareTitle })));
      // Hidden copy used only by the browser print dialog (computers).
      let root = document.getElementById("print-root");
      if (!root) {
        root = h("div", { id: "print-root" });
        document.body.append(root);
      }
      root.className = "size-" + size;
      root.replaceChildren(...urls.map((u) => h("img", { class: "print-page", src: u, alt: "" })));
      printStyle(size);
      setButtons(true);
    } catch (e) {
      if (mine !== token) return;
      preview.replaceChildren(h("div", { class: "empty" }, t("ساخت فایل ناموفق بود.")));
      status.textContent = t("لطفاً دوباره تلاش کنید.");
    }
  }

  function chosenFiles() {
    return format === "pdf" ? [ready.pdf] : ready.pngs;
  }

  async function doShare() {
    if (!ready) return;
    const files = chosenFiles();
    try {
      if (navigator.canShare && !navigator.canShare({ files })) {
        toast("این دستگاه اشتراک‌گذاری فایل را پشتیبانی نمی‌کند؛ از «دانلود» استفاده کنید");
        return;
      }
      await navigator.share({ files, title: opts.shareTitle });
    } catch (e) {
      if (e && e.name === "AbortError") return; // the owner closed the share sheet
      toast("اشتراک‌گذاری انجام نشد؛ از «دانلود» استفاده کنید");
    }
  }

  function doDownload() {
    if (!ready) return;
    for (const file of chosenFiles()) {
      const url = URL.createObjectURL(file);
      const a = h("a", { href: url, download: file.name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  async function doSendTelegram() {
    if (!ready) return;
    tgBtn.disabled = true;
    status.textContent = t("در حال ارسال به تلگرام…");
    const form = new FormData();
    for (const file of chosenFiles()) {
      form.append("file", file, file.name);
    }
    form.append("caption", opts.caption || opts.shareTitle || "");
    let res;
    let data = null;
    try {
      res = await fetch("/api/telegram/send-document", {
        method: "POST",
        credentials: "same-origin",
        body: form,
      });
      data = await res.json().catch(() => null);
    } catch {
      tgBtn.disabled = false;
      status.textContent = errorText("network_error");
      return;
    }
    tgBtn.disabled = false;
    if (!res.ok || !data || !data.ok) {
      status.textContent = errorText(data && data.error ? data.error : "telegram_send_failed");
      return;
    }
    status.textContent = data.totalTargets > 1
      ? t("✅ به تلگرام (چت شخصی و گروه) ارسال شد.")
      : t("✅ به تلگرام ارسال شد.");
    toast("به تلگرام ارسال شد");
  }

  function doPrint() {
    if (!ready) return;
    window.print();
  }

  document.body.style.overflow = "hidden";
  document.body.append(overlay);
  build();
}
