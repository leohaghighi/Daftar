// public/js/bulk-price.js
// Bulk sale price change screen for finished products (#/products/bulk-price).

import { api } from "./api.js";
import { createDateField } from "./datepicker.js";
import { moneyWords } from "./money-hint.js";
import { todayIso } from "./jalali.js";
import { h, toFaDigits, normalizeDigits, formatNumber, formatMoney, parseMoneyInput, currencyLabel, errorText, toast, renderSubnav, t } from "./util.js";

function parsePercentInput(text) {
  const clean = normalizeDigits(String(text || ""))
    .replace(/[,\u060C\u066C\s]/g, "")
    .replace(/[\u066B\/]/g, ".");
  if (clean === "") return NaN;
  if (!/^-?\d+(?:\.\d{1,3})?$/.test(clean)) return NaN;
  const n = Number(clean);
  return Number.isFinite(n) ? n : NaN;
}

function computePreviewPrice(oldPrice, mode, value, roundTo) {
  let raw;
  if (mode === "percent") {
    const percentMilli = Math.round(value * 1000);
    raw = Math.round((oldPrice * (100000 + percentMilli)) / 100000);
  } else {
    raw = oldPrice + value;
  }
  if (roundTo > 0) {
    return Math.floor((raw + Math.floor(roundTo / 2)) / roundTo) * roundTo;
  }
  return raw;
}

export async function renderBulkPrice(view) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const res = await api("/api/products?kind=finished");
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/products" }, t("بازگشت"))
    );
    return;
  }

  const products = res.products || [];
  if (products.length === 0) {
    view.replaceChildren(
      h("h1", { class: "page-title" }, t("تغییر گروهی قیمت فروش")),
      h("div", { class: "empty" }, t("هیچ محصول نهایی فعالی ثبت نشده است.")),
      h("a", { class: "btn btn-block", href: "#/products" }, t("بازگشت به کالاها"))
    );
    return;
  }

  const selected = new Set(products.map((p) => p.id));
  let searchQuery = "";
  let mode = "percent";

  const searchInput = h("input", {
    type: "search",
    class: "search",
    placeholder: t("جستجوی محصول…"),
    oninput: (e) => {
      searchQuery = normalizeDigits(e.target.value).trim();
      drawProductList();
    },
  });

  const selectAllBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      for (const p of filteredProducts()) selected.add(p.id);
      drawProductList();
      drawPreview();
    },
  }, t("انتخاب همه"));

  const clearAllBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      for (const p of filteredProducts()) selected.delete(p.id);
      drawProductList();
      drawPreview();
    },
  }, t("لغو انتخاب"));

  const listBox = h("div", { class: "bulk-list" });
  const countLabel = h("div", { class: "hint" });

  function filteredProducts() {
    if (!searchQuery) return products;
    const q = searchQuery.toLowerCase();
    return products.filter((p) => normalizeDigits(p.name).toLowerCase().includes(q));
  }

  function drawProductList() {
    const items = filteredProducts();
    countLabel.textContent = t("تعداد انتخاب‌شده: ") + toFaDigits(selected.size) + t(" از ") + toFaDigits(products.length);
    if (items.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, t("محصولی با این نام پیدا نشد.")));
      return;
    }
    listBox.replaceChildren(
      ...items.map((p) => {
        const cb = h("input", {
          type: "checkbox",
          checked: selected.has(p.id),
          onchange: (e) => {
            if (e.target.checked) selected.add(p.id);
            else selected.delete(p.id);
            countLabel.textContent = t("تعداد انتخاب‌شده: ") + toFaDigits(selected.size) + t(" از ") + toFaDigits(products.length);
            drawPreview();
          },
        });
        return h("label", { class: "bulk-pick-row" },
          cb,
          h("span", { class: "bulk-pick-name" }, toFaDigits(p.name)),
          h("span", { class: "bulk-pick-price" }, formatMoney(p.default_sale_price))
        );
      })
    );
  }

  const percentChip = h("button", { type: "button", class: "chip active" }, t("درصدی (٪)"));
  const fixedChip = h("button", { type: "button", class: "chip" }, t("مبلغ ثابت (") + currencyLabel() + ")");
  const valueLabel = h("label", null, t("درصد تغییر (مثلاً ۱۰ یا ۱۲٫۵)"));
  const valueInput = h("input", {
    type: "text",
    inputmode: "decimal",
    placeholder: t("مثلاً ۱۰"),
    oninput: () => drawPreview(),
  });
  const valueWords = moneyWords(valueInput, () => mode === "fixed");

  function setMode(next) {
    mode = next;
    percentChip.classList.toggle("active", mode === "percent");
    fixedChip.classList.toggle("active", mode === "fixed");
    valueLabel.textContent = mode === "percent"
      ? t("درصد تغییر (مثلاً ۱۰ یا ۱۲٫۵)")
      : t("مبلغ افزایش (") + currencyLabel() + ")";
    valueInput.inputMode = mode === "percent" ? "decimal" : "numeric";
    valueInput.placeholder = mode === "percent" ? t("مثلاً ۱۰") : t("مثلاً ۵۰۰۰۰");
    valueWords.refresh();
    drawPreview();
  }
  percentChip.onclick = () => setMode("percent");
  fixedChip.onclick = () => setMode("fixed");

  const roundOptions = [
    [0, t("بدون گرد کردن")],
    [100, formatMoney(100)],
    [500, formatMoney(500)],
    [1000, formatMoney(1000)],
    [5000, formatMoney(5000)],
    [10000, formatMoney(10000)],
    [50000, formatMoney(50000)],
  ];
  const roundSelect = h("select", { onchange: () => drawPreview() },
    ...roundOptions.map(([val, label]) => h("option", { value: String(val) }, label))
  );

  const dateField = createDateField(todayIso());
  const noteInput = h("input", { type: "text", placeholder: t("مثلاً: افزایش قیمت فصلی"), maxlength: 200 });
  const previewBox = h("div", { class: "bulk-preview" });
  const msg = h("div", { class: "msg bad" });
  const submitBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("اعمال تغییر قیمت"));

  function parsedValue() {
    if (mode === "percent") return parsePercentInput(valueInput.value);
    const n = parseMoneyInput(valueInput.value);
    return Number.isNaN(n) || n === 0 ? NaN : n;
  }

  function drawPreview() {
    const chosen = products.filter((p) => selected.has(p.id));
    if (chosen.length === 0) {
      previewBox.replaceChildren(h("div", { class: "hint" }, t("حداقل یک محصول انتخاب کنید.")));
      return;
    }
    const val = parsedValue();
    if (Number.isNaN(val) || val === 0) {
      previewBox.replaceChildren(h("div", { class: "hint" }, t("مقدار تغییر قیمت را وارد کنید تا پیش‌نمایش نشان داده شود.")));
      return;
    }
    const roundTo = Number(roundSelect.value) || 0;
    previewBox.replaceChildren(
      ...chosen.map((p) => {
        const next = computePreviewPrice(p.default_sale_price, mode, val, roundTo);
        const invalid = next < 0;
        return h("div", { class: "bulk-preview-row" },
          h("span", { class: "bulk-preview-name" }, toFaDigits(p.name)),
          h("span", { class: "bulk-preview-prices" + (invalid ? " bad" : "") },
            formatMoney(p.default_sale_price),
            " ← ",
            invalid ? t("نامعتبر") : formatMoney(next)
          )
        );
      })
    );
  }

  const form = h("form", { class: "card", autocomplete: "off" },
    h("h2", { class: "section-title" }, t("۱. انتخاب محصولات نهایی")),
    h("div", { class: "toolbar" }, searchInput),
    h("div", { class: "btn-row" }, selectAllBtn, clearAllBtn),
    countLabel,
    listBox,
    h("h2", { class: "section-title" }, t("۲. تنظیم تغییر قیمت")),
    h("div", { class: "seg" }, percentChip, fixedChip),
    valueLabel,
    valueInput,
    valueWords,
    h("label", null, t("گرد کردن قیمت جدید به نزدیک‌ترین")),
    roundSelect,
    h("label", null, t("تاریخ ثبت")),
    dateField.el,
    h("label", null, t("توضیحات (اختیاری)")),
    noteInput,
    h("h2", { class: "section-title" }, t("۳. پیش‌نمایش (قبل ← بعد)")),
    previewBox,
    submitBtn,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "msg bad";
    msg.textContent = "";

    const productIds = products.filter((p) => selected.has(p.id)).map((p) => p.id);
    if (productIds.length === 0) {
      msg.textContent = errorText("no_items");
      return;
    }
    const val = parsedValue();
    if (Number.isNaN(val) || val === 0) {
      msg.textContent = errorText("invalid_price_change");
      return;
    }
    const roundTo = Number(roundSelect.value) || 0;
    const date = dateField.getIso();
    if (!date) {
      msg.textContent = errorText("invalid_date");
      return;
    }

    submitBtn.disabled = true;
    msg.className = "msg ok";
    msg.textContent = t("لطفاً صبر کنید…");
    const r = await api("/api/products/bulk-price", "POST", {
      productIds,
      mode,
      value: val,
      roundTo,
      date,
      note: noteInput.value,
    });
    submitBtn.disabled = false;
    if (!r.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(r.error);
      return;
    }
    toast("قیمت " + formatNumber(r.updatedCount) + t(" کالا به‌روزرسانی شد"));
    location.hash = "#/products";
  });

  drawProductList();
  drawPreview();

  view.replaceChildren(
    renderSubnav([["stock", "#/stock", t("کالا و انبار")], ["increase", "#/stock/increase", t("موجودی")], ["bulk", "#/products/bulk-price", t("تغییر قیمت")]], "bulk"),
    h("h1", { class: "page-title" }, t("تغییر گروهی قیمت فروش")),
    form
  );
}
