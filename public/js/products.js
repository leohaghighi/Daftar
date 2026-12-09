// public/js/products.js
// Unified product & stock detail screen (with collapsible sections for stock adjustment,
// stock movement history, product edit/variants, and sale price history).

import { api } from "./api.js";
import { moneyWords } from "./money-hint.js";
import { isoToJalali, todayIso } from "./jalali.js";
import { createDateField } from "./datepicker.js";
import { renderStockList } from "./stock.js";
import { h, toFaDigits, formatMoney, formatAmount, formatQty, parseMoneyInput, parseQty, currencyLabel, errorText, toast, getAppDefaults, t, confirmModal } from "./util.js";

const KIND_LABEL = { raw: t("ماده اولیه"), finished: t("محصول نهایی") };
const UNIT_SUGGESTIONS = [t("عدد"), t("متر"), t("کیلوگرم"), t("گرم"), t("لیتر"), t("بسته"), t("جفت"), t("رول"), t("دست")];
const REASON_LABEL = {
  purchase: t("فاکتور خرید"),
  sale: t("فاکتور فروش"),
  edit_sale: t("ویرایش فاکتور فروش"),
  void_purchase: t("ابطال فاکتور خرید"),
  void_sale: t("ابطال فاکتور فروش"),
  return: t("مرجوعی فروش"),
  void_return: t("ابطال مرجوعی فروش"),
  adjustment: t("تعدیل موجودی"),
  increase: t("افزایش موجودی"),
  production_in: t("تولید (ورود)"),
  production_out: t("تولید (مصرف)"),
};

function namedVariants(product) {
  return product.variants.filter((v) => v.name !== "");
}

// Kept as an export so #/products renders the unified Products & Stock screen.
export function renderProductList(view) {
  return renderStockList(view);
}

// ---------------------------------------------------------------------------
// Unified Detail / Form (create new product OR view/edit product + stock)
// ---------------------------------------------------------------------------
export async function renderProductForm(view, idText, initialVariantId = null) {
  const isNew = idText === "new";
  let product = {
    name: "", kind: "finished", unit: getAppDefaults().default_unit || t("عدد"),
    default_sale_price: 0, default_purchase_price: 0, note: "", active: 1, variants: [], price_history: [],
  };

  if (!isNew) {
    view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
    const res = await api("/api/products/" + Number(idText));
    if (!res.ok) {
      view.replaceChildren(
        h("div", { class: "empty" }, errorText(res.error)),
        h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت"))
      );
      return;
    }
    product = res.product;
  }

  // Variant rows (the hidden default variant with an empty name is not shown).
  const variants = namedVariants(product).map((v) => ({ id: v.id, name: v.name, active: !!v.active }));
  const variantBox = h("div");

  function drawVariants() {
    variantBox.replaceChildren(
      ...variants.map((v, index) =>
        h("div", { class: "variant-row" },
          h("input", {
            type: "text",
            placeholder: t("مثلاً: قرمز، یا سایز بزرگ"),
            value: toFaDigits(v.name),
            oninput: (e) => { v.name = e.target.value; },
          }),
          v.id
            ? h("label", null,
                h("input", {
                  type: "checkbox",
                  checked: v.active,
                  onchange: (e) => { v.active = e.target.checked; },
                }), t("فعال"))
            : h("button", {
                type: "button",
                class: "btn btn-danger btn-small",
                onclick: () => { variants.splice(index, 1); drawVariants(); },
              }, t("حذف"))
        )
      )
    );
  }
  drawVariants();

  function moneyInput(value) {
    const input = h("input", {
      type: "text",
      inputmode: "numeric",
      value: value > 0 ? formatAmount(value) : "",
      placeholder: t("۰"),
    });
    input.addEventListener("blur", () => {
      const n = parseMoneyInput(input.value);
      if (!Number.isNaN(n)) input.value = n > 0 ? formatAmount(n) : "";
    });
    return input;
  }

  const nameInput = h("input", { type: "text", value: toFaDigits(product.name), autocomplete: "off" });
  const kindSelect = h("select", { value: product.kind, disabled: !isNew },
    h("option", { value: "finished" }, KIND_LABEL.finished),
    h("option", { value: "raw" }, KIND_LABEL.raw));
  const unitInput = h("input", { type: "text", list: "unit-list", value: toFaDigits(product.unit) });
  const saleInput = moneyInput(product.default_sale_price);
  const purchaseInput = moneyInput(product.default_purchase_price);
  const saleWords = moneyWords(saleInput);
  const purchaseWords = moneyWords(purchaseInput);
  const saleField = h("div", null, h("label", null, t("قیمت فروش (") + currencyLabel() + ")"), saleInput, saleWords);
  const purchaseField = h("div", null, h("label", null, t("قیمت خرید (") + currencyLabel() + ")"), purchaseInput, purchaseWords);

  function syncKindFields() {
    const isFinished = kindSelect.value === "finished";
    saleField.hidden = !isFinished;
    purchaseField.hidden = isFinished;
  }
  kindSelect.addEventListener("change", syncKindFields);
  syncKindFields();

  const noteInput = h("textarea", null, toFaDigits(product.note));
  const msg = h("div", { class: "msg bad" });
  const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ذخیره مشخصات کالا"));

  const form = h("form", { autocomplete: "off" },
    h("label", null, t("نام کالا")), nameInput,
    h("label", null, t("نوع")), kindSelect,
    !isNew ? h("div", { class: "hint" }, t("نوع کالا پس از ثبت قابل تغییر نیست.")) : null,
    h("label", null, t("واحد شمارش")), unitInput,
    h("datalist", { id: "unit-list" }, UNIT_SUGGESTIONS.map((u) => h("option", { value: u }))),
    saleField,
    purchaseField,
    h("div", { class: "hint" }, t("قیمت پیش‌فرض است و در فاکتور می‌توانید تغییرش دهید.")),
    h("label", null, t("تنوع‌ها (رنگ، سایز و…)")),
    variantBox,
    h("button", {
      type: "button",
      class: "btn btn-small",
      onclick: () => {
        variants.push({ id: null, name: "", active: true });
        drawVariants();
        const inputs = variantBox.querySelectorAll('input[type="text"]');
        inputs[inputs.length - 1].focus();
      },
    }, t("+ افزودن تنوع")),
    h("div", { class: "hint" },
      t("اگر کالا تنوع ندارد، این بخش را خالی بگذارید. موجودی هر تنوع جدا نگه داشته می‌شود.")),
    h("label", null, t("توضیحات (اختیاری)")), noteInput,
    saveButton,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const isFinished = kindSelect.value === "finished";
    const sale = isFinished ? parseMoneyInput(saleInput.value) : 0;
    const purchase = isFinished ? 0 : parseMoneyInput(purchaseInput.value);
    if (Number.isNaN(sale) || Number.isNaN(purchase)) {
      msg.textContent = errorText("invalid_price");
      return;
    }
    const payload = {
      name: nameInput.value,
      kind: kindSelect.value,
      unit: unitInput.value,
      defaultSalePrice: sale,
      defaultPurchasePrice: purchase,
      note: noteInput.value,
      variants: variants
        .filter((v) => v.id || v.name.trim() !== "")
        .map((v) => ({ id: v.id || undefined, name: v.name, active: v.active })),
    };
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = t("لطفاً صبر کنید…");
    const res = isNew
      ? await api("/api/products", "POST", payload)
      : await api("/api/products/" + product.id, "PUT", payload);
    saveButton.disabled = false;
    if (!res.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(res.error);
      return;
    }
    toast("ذخیره شد");
    location.hash = "#/stock";
  });

  if (isNew) {
    view.replaceChildren(
      h("h1", { class: "page-title" }, t("کالای جدید")),
      h("div", { class: "card" }, form),
      h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت به لیست"))
    );
    return;
  }

  // Existing product: combine Stock summary, Adjustment, Movements, Edit form, and Price History
  const allVariants = product.variants || [];
  let selectedVariantId = (initialVariantId && allVariants.some((v) => v.id === Number(initialVariantId)))
    ? Number(initialVariantId)
    : (allVariants[0] ? allVariants[0].id : null);

  const unit = toFaDigits(product.unit);
  const stockQtyEl = h("div", { class: "stock-qty-big" }, "…");
  const stockSummaryCard = h("div", { class: "card stock-big" },
    h("div", { class: "note" }, t("موجودی فعلی") + (product.kind === "finished" && product.default_sale_price > 0
      ? t(" · قیمت فروش: ") + formatMoney(product.default_sale_price)
      : product.kind === "raw" && product.default_purchase_price > 0
        ? t(" · قیمت خرید: ") + formatMoney(product.default_purchase_price)
        : "")),
    stockQtyEl
  );

  const variantSelect = allVariants.length > 1
    ? h("select", {
        value: String(selectedVariantId),
        onchange: (e) => {
          selectedVariantId = Number(e.target.value);
          loadStockForVariant(selectedVariantId);
        },
      }, ...allVariants.map((v) =>
        h("option", { value: String(v.id) }, (v.name ? toFaDigits(v.name) : t("پیش‌فرض")) + (v.active ? "" : t(" (غیرفعال)")))
      ))
    : null;

  const qtyInput = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: t("۰") });
  const dateField = createDateField(todayIso());
  const stockNoteInput = h("input", { type: "text", autocomplete: "off", placeholder: t("مثلاً: موجودی اول دوره / شمارش انبار") });
  const stockMsg = h("div", { class: "msg bad" });
  const adjustBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ثبت تعدیل"));

  const adjustForm = h("form", { autocomplete: "off" },
    variantSelect ? h("div", null, h("label", null, t("انتخاب تنوع")), variantSelect) : null,
    h("p", { class: "note" },
      t("موجودی واقعی که الان در انبار دارید را بنویسید. برنامه خودش اختلاف را ثبت می‌کند.")),
    h("label", null, t("موجودی واقعی (") + unit + ")"), qtyInput,
    h("label", null, t("تاریخ")), dateField.el,
    h("label", null, t("توضیحات (اختیاری)")), stockNoteInput,
    adjustBtn,
    stockMsg
  );

  adjustForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!selectedVariantId) return;
    const qty = parseQty(qtyInput.value);
    if (Number.isNaN(qty) || qtyInput.value.trim() === "") {
      stockMsg.className = "msg bad";
      stockMsg.textContent = t("موجودی را به صورت عدد وارد کنید (مثلاً ۱۲ یا ۲٫۵).");
      return;
    }
    const vObj = allVariants.find((v) => v.id === selectedVariantId);
    const label = toFaDigits(product.name) + (vObj && vObj.name ? " — " + toFaDigits(vObj.name) : "");
    if (!(await confirmModal(t("موجودی روی این مقدار تنظیم شود؟\n") + label + ": " + formatQty(qty) + " " + unit))) return;
    adjustBtn.disabled = true;
    stockMsg.className = "msg ok";
    stockMsg.textContent = t("لطفاً صبر کنید…");
    const r = await api("/api/stock/" + selectedVariantId + "/adjust", "POST", {
      newQtyMilli: qty, date: dateField.getIso(), note: stockNoteInput.value,
    });
    adjustBtn.disabled = false;
    if (!r.ok) {
      stockMsg.className = "msg bad";
      stockMsg.textContent = errorText(r.error);
      return;
    }
    toast("موجودی تعدیل شد");
    qtyInput.value = "";
    stockNoteInput.value = "";
    stockMsg.textContent = "";
    loadStockForVariant(selectedVariantId);
  });

  const movementsBox = h("div", null, h("div", { class: "empty" }, t("در حال بارگذاری…")));

  async function loadStockForVariant(vId) {
    if (!vId) {
      stockQtyEl.textContent = t("۰ ") + unit;
      movementsBox.replaceChildren(h("div", { class: "empty" }, t("تنوع فعالی وجود ندارد.")));
      return;
    }
    const res = await api("/api/stock/" + vId);
    if (!res.ok) {
      stockQtyEl.textContent = "—";
      movementsBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }
    stockQtyEl.className = "stock-qty-big" + (res.qty_milli < 0 ? " neg" : "");
    stockQtyEl.textContent = formatQty(res.qty_milli) + " " + unit;

    const moveRows = res.movements.map((m) => {
      const label = REASON_LABEL[m.reason] || m.reason;
      const inv = m.invoice_id
        ? h("a", { class: "link", href: "#/invoices/" + m.invoice_id },
            " " + toFaDigits(m.invoice_fiscal_year + "-" + String(m.invoice_number).padStart(3, "0")))
        : m.return_id
          ? h("a", { class: "link", href: "#/returns/" + m.return_id }, t(" مرجوعی"))
          : null;
      return h("div", { class: "move-row" },
        h("div", null,
          h("div", null, label, inv),
          h("div", { class: "item-sub" }, toFaDigits(isoToJalali(m.movement_date)) + (m.note ? " · " + toFaDigits(m.note) : ""))),
        h("div", { class: "move-qty" + (m.qty_milli < 0 ? " neg" : " pos") },
          (m.qty_milli > 0 ? "+" : "") + formatQty(m.qty_milli))
      );
    });
    movementsBox.replaceChildren(
      moveRows.length ? h("div", null, ...moveRows) : h("div", { class: "empty" }, t("هنوز گردشی ثبت نشده است."))
    );
  }

  const stockSec = h("details", { class: "card settings-sec", open: "" },
    h("summary", null, t("📦 تعدیل موجودی انبار")),
    h("div", { class: "settings-sec-body" }, adjustForm)
  );

  const movementsSec = h("details", { class: "card settings-sec" },
    h("summary", null, t("📜 گردش موجودی (۱۰۰ مورد آخر)")),
    h("div", { class: "settings-sec-body" }, movementsBox)
  );

  const archiveButton = h("button", {
    type: "button",
    class: "btn btn-block" + (product.active ? " btn-danger" : ""),
    style: "margin-top:10px",
    onclick: async () => {
      archiveButton.disabled = true;
      const res = await api("/api/products/" + product.id + "/active", "POST", {
        active: !product.active,
      });
      if (!res.ok) {
        archiveButton.disabled = false;
        toast(errorText(res.error));
        return;
      }
      toast(product.active ? t("کالا بایگانی شد") : t("کالا بازگردانی شد"));
      location.hash = "#/stock";
    },
  }, product.active ? t("بایگانی کالا") : t("بازگردانی کالا"));

  const editSec = h("details", { class: "card settings-sec" },
    h("summary", null, t("✏️ مشخصات و ویرایش کالا")),
    h("div", { class: "settings-sec-body" },
      form,
      archiveButton,
      h("p", { class: "note" },
        t("کالا هرگز پاک نمی‌شود تا فاکتورها و موجودی قدیمی سالم بمانند. کالای بایگانی‌شده در فاکتور جدید نشان داده نمی‌شود."))
    )
  );

  const parts = [
    h("h1", { class: "page-title" }, toFaDigits(product.name)),
    stockSummaryCard,
    stockSec,
    movementsSec,
    editSec,
  ];

  if (product.kind === "finished" || (product.price_history && product.price_history.length > 0)) {
    const history = product.price_history || [];
    parts.push(
      h("details", { class: "card settings-sec" },
        h("summary", null, t("💰 تاریخچه قیمت فروش")),
        h("div", { class: "settings-sec-body" },
          history.length === 0
            ? h("div", { class: "hint" }, t("هنوز تغییری در قیمت فروش ثبت نشده است."))
            : h("div", null, ...history.map((item) =>
                h("div", { class: "history-row" },
                  h("div", null,
                    h("div", { class: "history-prices" },
                      formatMoney(item.old_price), " ← ", formatMoney(item.new_price),
                      item.batch_id ? h("span", { class: "badge", style: "margin-right:6px" }, t("گروهی")) : null
                    ),
                    item.note ? h("div", { class: "hint" }, toFaDigits(item.note)) : null
                  ),
                  h("div", { class: "item-sub" }, toFaDigits(isoToJalali(item.change_date)))
                )
              ))
        )
      )
    );
  }

  parts.push(h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت به لیست")));

  view.replaceChildren(...parts);
  loadStockForVariant(selectedVariantId);
}
