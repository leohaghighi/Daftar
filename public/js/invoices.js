// public/js/invoices.js
// Invoice screens: list, new/edit invoice form, and invoice detail (edit, print, void).
// Works for both PURCHASE invoices (raw materials, from a supplier, stock goes up) and
// SALE invoices (finished products, to a customer, stock goes down).

import { api } from "./api.js";
import { h, toFaDigits, jalaliText, formatNumber, formatMoney, formatAmount, formatQty, formatPercent, parseAmount, parseMoneyInput, parseQty, currencyLabel, errorText, toast, getAppDefaults, renderSubnav, normalizeDigits, debounce, saveRouteState, loadRouteState, createSearchToggle, skeletonList, confirmModal } from "./util.js";
import { openInvoiceOutput } from "./print.js";
import { JALALI_MONTHS, isoToJalali, isoToJalaliParts, todayIso } from "./jalali.js";
import { createDateField } from "./datepicker.js";
import { createPartyPicker, PICK_ERROR } from "./party-picker.js";
import { createProductPicker } from "./product-picker.js";
import { moneyWords } from "./money-hint.js";

const TYPE_LABEL = { purchase: "فاکتور خرید", sale: "فاکتور فروش" };

// Everything that differs between the two invoice types.
const CONFIG = {
  purchase: {
    title: "فاکتور خرید جدید",
    partyLabel: "تأمین‌کننده",
    partyRole: "supplier",
    partyRequired: true,
    kind: "raw",
    priceKey: "default_purchase_price",
    rowsLabel: "ردیف‌ها (فقط مواد اولیه)",
    savedToast: "فاکتور ثبت شد و موجودی افزایش یافت",
    newPartyLink: ["#/parties/new", "+ تأمین‌کننده جدید"],
    newProductText: "ابتدا باید حداقل یک ماده اولیه ثبت کنید. ",
    showStock: false,
  },
  sale: {
    title: "فاکتور فروش جدید",
    editTitle: "ویرایش فاکتور فروش",
    partyLabel: "مشتری",
    partyRole: "customer",
    partyRequired: false,
    kind: "finished",
    priceKey: "default_sale_price",
    rowsLabel: "ردیف‌ها (فقط محصولات نهایی)",
    savedToast: "فاکتور ثبت شد و موجودی کم شد",
    editedToast: "فاکتور ویرایش شد و موجودی اصلاح شد",
    newPartyLink: null,
    newProductText: "ابتدا باید حداقل یک محصول نهایی ثبت کنید. ",
    showStock: true,
    percentDiscount: true, // sale invoices can use a percent discount
  },
};

export function invoiceNumber(inv) {
  return toFaDigits(inv.fiscal_year + "-" + String(inv.number).padStart(3, "0"));
}


// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------
export function renderInvoiceList(view, type, initialPay = "") {
  const stateKey = "invoices:" + type;
  const saved = !initialPay ? loadRouteState(stateKey) : null;
  const listBox = h("div", { class: "list" });
  const countEl = h("div", { class: "hint", style: "margin-bottom:6px" });

  let allInvoices = [];
  let hasMore = false;
  let loadingMore = false;
  const filters = {
    q: saved?.q || "",
    sort: saved?.sort || "date_desc",
    pay: initialPay || saved?.pay || "",
    year: saved?.year || "",
    month: saved?.month || "",
  };
  const searchToggle = createSearchToggle({
    value: filters.q,
    placeholder: "جستجوی نام شخص یا شماره فاکتور…",
    onInput: debounce((val) => {
      filters.q = val.trim();
      saveRouteState(stateKey, filters);
      applyFilters();
    }, 150),
  });

  const sortSelect = h("select", {
    value: filters.sort,
    onchange: (e) => { filters.sort = e.target.value; saveRouteState(stateKey, filters); applyFilters(); },
  },
    h("option", { value: "date_desc" }, "جدیدترین تاریخ"),
    h("option", { value: "date_asc" }, "قدیمی‌ترین تاریخ"),
    h("option", { value: "num_desc" }, "شماره فاکتور (بیشترین)"),
    h("option", { value: "num_asc" }, "شماره فاکتور (کمترین)"),
    h("option", { value: "total_desc" }, "بیشترین مبلغ"),
    h("option", { value: "total_asc" }, "کمترین مبلغ")
  );

  const paySelect = h("select", {
    value: filters.pay,
    onchange: (e) => { filters.pay = e.target.value; saveRouteState(stateKey, filters); applyFilters(); },
  },
    h("option", { value: "" }, "همه وضعیت‌ها"),
    h("option", { value: "paid" }, "پرداخت شده"),
    h("option", { value: "partial" }, "پرداخت ناقص"),
    h("option", { value: "unpaid" }, "پرداخت نشده"),
    h("option", { value: "void" }, "باطل‌شده")
  );

  const yearSelect = h("select", {
    value: filters.year,
    onchange: (e) => { filters.year = e.target.value; saveRouteState(stateKey, filters); loadInvoices(true); },
  }, h("option", { value: "" }, "همه سال‌ها"));

  const monthSelect = h("select", {
    value: filters.month,
    onchange: (e) => { filters.month = e.target.value; saveRouteState(stateKey, filters); applyFilters(); },
  },
    h("option", { value: "" }, "همه ماه‌ها"),
    ...JALALI_MONTHS.map((m, i) => h("option", { value: String(i + 1) }, m))
  );

  const filterPanel = h("div", { class: "card", hidden: !filters.pay },
    h("label", { style: "margin-top:0" }, "مرتب‌سازی بر اساس"), sortSelect,
    h("div", { class: "row" },
      h("div", null, h("label", null, "سال"), yearSelect),
      h("div", null, h("label", null, "ماه"), monthSelect)),
    h("label", null, "وضعیت پرداخت"), paySelect,
    h("button", {
      type: "button",
      class: "btn btn-small btn-block",
      onclick: () => {
        const yearChanged = filters.year !== "";
        filters.sort = "date_desc"; filters.pay = ""; filters.year = ""; filters.month = "";
        sortSelect.value = "date_desc"; paySelect.value = ""; yearSelect.value = ""; monthSelect.value = "";
        saveRouteState(stateKey, filters);
        if (yearChanged) loadInvoices(true); else applyFilters();
      },
    }, "پاک کردن فیلترها")
  );

  const toggleBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => { filterPanel.hidden = !filterPanel.hidden; },
  }, "فیلتر و مرتب‌سازی");

  view.replaceChildren(
    renderSubnav([["sale", "#/invoices/sale", "فاکتور فروش"], ["purchase", "#/invoices/purchase", "فاکتور خرید"], ["shipping", "#/invoices/shipping", "وضعیت ارسال"], ["returns", "#/returns", "مرجوعی فروش"]], type),
    h("h1", { class: "page-title" }, "فاکتورها"),
    h("div", { class: "toolbar" },
      searchToggle.button,
      h("a", { class: "btn btn-primary btn-small", href: "#/invoices/new/" + type },
        "+ " + TYPE_LABEL[type] + " جدید"),
      toggleBtn),
    searchToggle.bar,
    filterPanel,
    countEl,
    listBox
  );

  function payStatusOf(inv) {
    if (inv.status === "void") return "void";
    const isPaid = (inv.total > 0 && inv.paid >= inv.total) || inv.settled === true;
    if (isPaid) return "paid";
    if (inv.paid > 0 && inv.paid < inv.total) return "partial";
    return "unpaid";
  }

  function applyFilters() {
    let rows = allInvoices.filter((inv) => {
      if (filters.pay && payStatusOf(inv) !== filters.pay) return false;
      const jp = isoToJalaliParts(inv.invoice_date);
      if (filters.year && (!jp || String(jp[0]) !== filters.year)) return false;
      if (filters.month && (!jp || String(jp[1]) !== filters.month)) return false;
      if (filters.q) {
        const q = normalizeDigits(filters.q).toLowerCase();
        const hay = normalizeDigits((inv.party_name || "") + " " + invoiceNumber(inv)).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    rows = rows.slice().sort((a, b) => {
      if (filters.sort === "date_asc") return a.invoice_date < b.invoice_date ? -1 : a.invoice_date > b.invoice_date ? 1 : a.id - b.id;
      if (filters.sort === "num_desc") return (b.fiscal_year - a.fiscal_year) || (b.number - a.number);
      if (filters.sort === "num_asc") return (a.fiscal_year - b.fiscal_year) || (a.number - b.number);
      if (filters.sort === "total_desc") return b.total - a.total;
      if (filters.sort === "total_asc") return a.total - b.total;
      return a.invoice_date > b.invoice_date ? -1 : a.invoice_date < b.invoice_date ? 1 : b.id - a.id;
    });

    countEl.textContent = "نمایش " + toFaDigits(rows.length) + " از " + toFaDigits(allInvoices.length) + " فاکتور" + (hasMore ? " (موارد بیشتر موجود است)" : "");
    if (rows.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, "فاکتوری با این فیلتر پیدا نشد."));
      return;
    }
    listBox.replaceChildren(
      ...rows.map(invoiceCard),
      ...(hasMore
        ? [h("button", {
            type: "button",
            class: "btn btn-block",
            disabled: loadingMore,
            onclick: () => loadInvoices(false),
          }, loadingMore ? "در حال دریافت…" : "نمایش بیشتر")]
        : [])
    );
  }

  function refreshPartyOptions() {
    const prev = filters.party;
    const partyMap = new Map();
    let hasWalkIn = false;
    for (const inv of allInvoices) {
      if (inv.party_id === null) hasWalkIn = true;
      else if (!partyMap.has(inv.party_id)) partyMap.set(inv.party_id, inv.party_name);
    }
    const partyEntries = Array.from(partyMap.entries()).sort((a, b) => a[1].localeCompare(b[1], "fa"));
    partySelect.replaceChildren(
      h("option", { value: "" }, "همه اشخاص"),
      ...(hasWalkIn ? [h("option", { value: "__none__" }, type === "sale" ? "مشتری متفرقه" : "بدون طرف حساب")] : []),
      ...partyEntries.map(([id, name]) => h("option", { value: String(id) }, toFaDigits(name)))
    );
    if (prev && (prev === "__none__" ? hasWalkIn : partyMap.has(Number(prev)))) partySelect.value = prev;
    else { partySelect.value = ""; filters.party = ""; }
  }

  async function loadInvoices(reset) {
    if (loadingMore) return;
    if (reset) {
      allInvoices = [];
      hasMore = false;
      listBox.replaceChildren(...skeletonList(5));
    } else {
      loadingMore = true;
      applyFilters();
    }
    const qs = new URLSearchParams({ type, limit: "100", offset: String(allInvoices.length) });
    if (filters.year) qs.set("year", filters.year);
    const res = await api("/api/invoices?" + qs.toString());
    loadingMore = false;
    if (!res.ok) {
      if (reset) listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      else toast(errorText(res.error));
      return;
    }
    if (reset) allInvoices = res.invoices;
    else allInvoices = allInvoices.concat(res.invoices);
    hasMore = !!res.hasMore;

    const years = Array.isArray(res.years) ? res.years : [];
    const curYear = filters.year;
    yearSelect.replaceChildren(
      h("option", { value: "" }, "همه سال‌ها"),
      ...years.map((y) => h("option", { value: String(y) }, toFaDigits(y)))
    );
    yearSelect.value = curYear;

    if (allInvoices.length === 0) {
      countEl.textContent = "";
      listBox.replaceChildren(h("div", { class: "empty" }, filters.year ? "فاکتوری در این سال ثبت نشده است." : "هنوز فاکتوری ثبت نشده است."));
      return;
    }

    applyFilters();
  }

  loadInvoices(true);
}

function invoiceCard(inv) {
  const isVoid = inv.status === "void";
  const noParty = inv.type === "sale" ? "مشتری متفرقه" : "بدون طرف حساب";
  // "settled" = the person's account reached zero after this invoice, so it counts as paid
  // even when the money was not linked to this invoice.
  const isPaid = !isVoid && ((inv.total > 0 && inv.paid >= inv.total) || inv.settled === true);
  const isPartial = !isVoid && !isPaid && inv.paid > 0 && inv.paid < inv.total;
  const isUnpaid = !isVoid && !isPaid && !isPartial;
  return h("a", { class: "item" + (isVoid ? " item-off" : ""), href: "#/invoices/" + inv.id },
    h("div", null,
      h("div", { class: "item-title" }, TYPE_LABEL[inv.type] + " " + invoiceNumber(inv)),
      h("div", { class: "item-sub" },
        (inv.party_name ? toFaDigits(inv.party_name) : noParty) + " · " + jalaliText(inv.invoice_date))
    ),
    h("div", { class: "item-side" },
      formatMoney(inv.total),
      h("div", { class: "stmt-badges" },
        isVoid ? h("span", { class: "badge void" }, "باطل") : null,
        isPaid ? h("span", { class: "badge paid" }, "پرداخت شده") : null,
        isPartial ? h("span", { class: "badge partial" }, "پرداخت ناقص") : null,
        isUnpaid ? h("span", { class: "badge unpaid" }, "پرداخت نشده") : null,
        !isVoid && inv.type === "sale"
          ? (inv.shipped
              ? h("span", { class: "badge shipped" }, "ارسال شده")
              : h("span", { class: "badge unshipped" }, "ارسال نشده"))
          : null
      )
    )
  );
}

// ---------------------------------------------------------------------------
// New / edit invoice form (purchase or sale). editId = invoice id when editing (sale only).
// ---------------------------------------------------------------------------
export async function renderInvoiceForm(view, type, editId, prePartyId = null) {
  const cfg = CONFIG[type];
  const editing = editId !== undefined && editId !== null;
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));

  const requests = [
    api("/api/parties?role=" + cfg.partyRole),
    api("/api/products?kind=" + cfg.kind),
  ];
  if (cfg.showStock) requests.push(api("/api/stock"));
  if (editing) requests.push(api("/api/invoices/" + editId));
  const results = await Promise.all(requests);
  const failed = results.find((r) => !r.ok);
  if (failed) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(failed.error)),
      h("a", { class: "btn btn-block", href: "#/invoices/" + type }, "بازگشت")
    );
    return;
  }
  const partiesRes = results[0];
  const productsRes = results[1];
  const stockRes = cfg.showStock ? results[2] : null;
  const old = editing ? results[results.length - 1].invoice : null;

  if (editing && (old.type !== type || old.status !== "active")) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(old.status !== "active" ? "already_void" : "edit_not_allowed")),
      h("a", { class: "btn btn-block", href: "#/invoices/" + editId }, "بازگشت")
    );
    return;
  }

  const parties = partiesRes.parties.slice();
  const stockMap = new Map();
  if (stockRes) for (const s of stockRes.stock) stockMap.set(s.variant_id, s.qty_milli);
  if (editing) {
    // The stock already includes what this invoice took out: give it back for the warning.
    for (const it of old.items) stockMap.set(it.variant_id, (stockMap.get(it.variant_id) || 0) + it.qty_milli);
    // The customer may have been archived since: keep him selectable.
    if (old.party_id !== null && !parties.some((p) => p.id === old.party_id)) {
      parties.push({ id: old.party_id, name: old.party_name });
    }
  }

  // Every active variant of every active product of the right kind becomes one choice.
  const choices = [];
  for (const p of productsRes.products) {
    for (const v of p.variants) {
      if (!v.active) continue;
      choices.push({
        variantId: v.id,
        label:
          toFaDigits(p.name) + (v.name ? " — " + toFaDigits(v.name) : "") +
          " (" + toFaDigits(p.unit) + ")",
        unit: p.unit,
        price: p[cfg.priceKey],
      });
    }
  }
  if (editing) {
    // Variants already on the invoice stay choosable even if archived since.
    for (const it of old.items) {
      if (choices.some((c) => c.variantId === it.variant_id)) continue;
      choices.push({
        variantId: it.variant_id,
        label:
          toFaDigits(it.product_name) + (it.variant_name ? " — " + toFaDigits(it.variant_name) : "") +
          " (" + toFaDigits(it.unit) + ") — بایگانی‌شده",
        unit: it.unit,
        price: it.unit_price,
      });
    }
  }



  const picker = createPartyPicker({
    parties,
    allowNone: !cfg.partyRequired,
    placeholder: cfg.partyRequired ? "نام را تایپ کنید…" : "مشتری متفرقه (بدون نام) — برای انتخاب، نام را تایپ کنید",
    initial: editing && old.party_id !== null ? parties.find((p) => p.id === old.party_id) || null : (prePartyId ? parties.find((p) => p.id === prePartyId) || null : null),
  });
  const dateField = createDateField(editing ? old.invoice_date : todayIso());

  // Lines
  const lines = editing
    ? old.items.map((it) => {
        const hasPct = it.item_discount_percent_milli !== null && it.item_discount_percent_milli !== undefined && it.item_discount_percent_milli > 0;
        const hasDisc = (it.item_discount || 0) > 0 || hasPct;
        return {
          variantId: it.variant_id,
          qtyText: it.qty_milli ? formatQty(it.qty_milli) : "",
          priceText: formatAmount(it.unit_price),
          discountMode: hasPct ? "percent" : "amount",
          discountText: hasPct
            ? formatQty(it.item_discount_percent_milli).replace("٫", "/")
            : (it.item_discount > 0 ? formatAmount(it.item_discount) : ""),
          showDiscount: hasDisc,
          note: it.note ? toFaDigits(it.note) : "",
          showNote: !!(it.note && it.note.trim()),
          showMarkup: false,
        };
      })
    : [{ variantId: null, qtyText: "", priceText: "", discountMode: "amount", discountText: "", showDiscount: false, note: "", showNote: false, showMarkup: false }];
  const linesBox = h("div");
  const totalsBox = h("div", { class: "totals" });
  const stickyTotalVal = h("span", null, "۰");
  const stickyTotalBar = h("div", { class: "sticky-total-bar" },
    h("span", null, "جمع نهایی فاکتور"),
    stickyTotalVal
  );

  // Discount: a plain amount, or (sale invoices) a percent.
  let discountMode =
    editing && old.discount_percent_milli !== null && old.discount_percent_milli !== undefined ? "percent" : "amount";
  const discountInput = h("input", { type: "text", inputmode: "decimal", placeholder: "۰", value:
    editing
      ? (discountMode === "percent"
          ? formatQty(old.discount_percent_milli).replace("٫", "/")
          : (old.discount > 0 ? formatAmount(old.discount) : ""))
      : undefined });
  const discountLabel = h("label", null, "");
  const defs = getAppDefaults();
  const vatInput = h("input", { type: "text", inputmode: "numeric", placeholder: "۰",
    value: editing ? (old.vat_percent > 0 ? formatNumber(old.vat_percent) : undefined) : (defs.default_vat_percent > 0 ? formatNumber(defs.default_vat_percent) : undefined) });
  const noteInput = h("textarea", { placeholder: "توضیحات کلی فاکتور (در چاپ نمایش داده می‌شود)…" }, editing ? toFaDigits(old.note) : "");
  let showInvoiceNote = !!(editing && old.note && old.note.trim());
  const noteBox = h("div", { hidden: !showInvoiceNote, style: "margin-top:6px" }, h("label", { style: "margin-top:0" }, "توضیحات فاکتور"), noteInput);
  const noteToggleBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      showInvoiceNote = !showInvoiceNote;
      noteBox.hidden = !showInvoiceNote;
      noteToggleBtn.textContent = showInvoiceNote ? "بستن توضیحات فاکتور" : (noteInput.value.trim() ? "توضیحات فاکتور (دارد)" : "+ توضیحات فاکتور");
      if (showInvoiceNote) noteInput.focus();
    },
  }, showInvoiceNote ? "بستن توضیحات فاکتور" : "+ توضیحات فاکتور");

  const privateNoteInput = h("textarea", { placeholder: "یادداشت شخصی (فقط در جزئیات نمایش داده می‌شود و چاپ نمی‌شود)…" }, editing ? toFaDigits(old.private_note || "") : "");
  let showPrivateNote = !!(editing && old.private_note && old.private_note.trim());
  const privateNoteBox = h("div", { hidden: !showPrivateNote, style: "margin-top:6px" }, h("label", { style: "margin-top:0" }, "یادداشت شخصی (چاپ نمی‌شود)"), privateNoteInput);
  const privateNoteToggleBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      showPrivateNote = !showPrivateNote;
      privateNoteBox.hidden = !showPrivateNote;
      privateNoteToggleBtn.textContent = showPrivateNote ? "بستن یادداشت شخصی" : (privateNoteInput.value.trim() ? "یادداشت شخصی (دارد)" : "+ یادداشت شخصی");
      if (showPrivateNote) privateNoteInput.focus();
    },
  }, showPrivateNote ? "بستن یادداشت شخصی" : "+ یادداشت شخصی");
  // Sale invoices: print the customer's account balance on the invoice (on by default).
  const showBalanceBox = h("input", { type: "checkbox", checked: editing ? !!old.show_balance : defs.default_show_balance });
  const msg = h("div", { class: "msg bad" });
  const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" },
    editing ? "ذخیره‌ی تغییرات" : "ثبت فاکتور");

  function choiceById(id) {
    return choices.find((c) => c.variantId === id);
  }

  function refreshDiscountLabel() {
    discountLabel.textContent =
      discountMode === "percent" ? "تخفیف (درصد)" : "تخفیف (" + currencyLabel() + ")";
  }
  refreshDiscountLabel();

  // Computes numbers the same way the server does.
  function compute() {
    let subtotal = 0;
    let ok = true;
    const lineDiscounts = [];
    const lineTotals = lines.map((l) => {
      const qty = parseQty(l.qtyText);
      const price = parseMoneyInput(l.priceText);
      if (Number.isNaN(qty) || Number.isNaN(price) || qty <= 0) {
        ok = false;
        lineDiscounts.push(0);
        return null;
      }
      const gross = Math.round((qty * price) / 1000);
      let itemDisc = 0;
      if (cfg.percentDiscount) {
        if (l.discountMode === "percent") {
          const pm = parseQty(l.discountText);
          if (Number.isNaN(pm) || pm > 100000) {
            ok = false;
          } else {
            itemDisc = Number((BigInt(gross) * BigInt(pm) + 50000n) / 100000n);
          }
        } else {
          const d = parseMoneyInput(l.discountText);
          if (Number.isNaN(d) || d > gross) {
            ok = false;
          } else {
            itemDisc = d;
          }
        }
      }
      const total = gross - itemDisc;
      subtotal += total;
      lineDiscounts.push(itemDisc);
      return total;
    });
    let discount = 0;
    let percentMilli = null;
    if (discountMode === "percent") {
      percentMilli = parseQty(discountInput.value);
      if (Number.isNaN(percentMilli) || percentMilli > 100000) { ok = false; percentMilli = null; }
      else discount = Number((BigInt(subtotal) * BigInt(percentMilli) + 50000n) / 100000n);
    } else {
      discount = parseMoneyInput(discountInput.value);
      if (Number.isNaN(discount) || discount > subtotal) { ok = false; discount = 0; }
    }
    let vatPercent = parseAmount(vatInput.value);
    if (Number.isNaN(vatPercent) || vatPercent > 100) { ok = false; vatPercent = 0; }
    const taxable = subtotal - discount;
    const vat = Math.round((taxable * vatPercent) / 100);
    return { ok, lineTotals, lineDiscounts, subtotal, discount, percentMilli, vatPercent, vat, total: taxable + vat };
  }

  // Sales only: how much of each variant is requested in all lines together.
  function requestedByVariant() {
    const totals = new Map();
    for (const l of lines) {
      if (!l.variantId) continue;
      const qty = parseQty(l.qtyText);
      if (Number.isNaN(qty)) continue;
      totals.set(l.variantId, (totals.get(l.variantId) || 0) + qty);
    }
    return totals;
  }

  function updateTotals() {
    const c = compute();
    const requested = cfg.showStock ? requestedByVariant() : null;
    const totalEls = linesBox.querySelectorAll(".line-total");
    const stockEls = linesBox.querySelectorAll(".stock-note");
    lines.forEach((l, i) => {
      if (totalEls[i]) {
        if (c.lineTotals[i] === null) {
          totalEls[i].textContent = "جمع ردیف: —";
        } else {
          const disc = c.lineDiscounts[i] || 0;
          totalEls[i].textContent =
            "جمع ردیف: " + formatMoney(c.lineTotals[i]) + (disc > 0 ? " (تخفیف: " + formatMoney(disc) + ")" : "");
        }
      }
      if (cfg.showStock && stockEls[i]) {
        const ch = l.variantId ? choiceById(l.variantId) : null;
        if (!ch) { stockEls[i].textContent = ""; stockEls[i].className = "stock-note"; return; }
        const stock = stockMap.get(l.variantId) || 0;
        const unit = toFaDigits(ch.unit);
        const over = requested.get(l.variantId) > stock;
        stockEls[i].textContent =
          (editing ? "موجودی (بدون احتساب این فاکتور): " : "موجودی فعلی: ") + formatQty(stock) + " " + unit +
          (over ? " — هشدار: مقدار فروش از موجودی بیشتر است (فروش ثبت می‌شود و موجودی منفی می‌شود)" : "");
        stockEls[i].className = "stock-note" + (over ? " warn" : "");
      }
    });
    const row = (label, value, cls) =>
      h("div", { class: "tline" + (cls ? " " + cls : "") }, h("span", null, label), h("span", null, value));
    totalsBox.replaceChildren(
      row("جمع ردیف‌ها", formatMoney(c.subtotal)),
      row(c.percentMilli !== null ? "تخفیف (" + formatPercent(c.percentMilli) + ")" : "تخفیف", formatMoney(c.discount)),
      row("مالیات (" + formatNumber(c.vatPercent) + "٪)", formatMoney(c.vat)),
      row("مبلغ نهایی", formatMoney(c.total), "grand")
    );
    stickyTotalVal.textContent = formatMoney(c.total);
  }

  const discountWords = moneyWords(discountInput, () => discountMode === "amount");

  function drawLines() {
    linesBox.replaceChildren(
      ...lines.map((l, index) => {
        const itemControl = createProductPicker({
          choices,
          initialVariantId: l.variantId,
          onChange: (choice) => {
            l.variantId = choice.variantId;
            l.priceText = choice.price > 0 ? formatAmount(choice.price) : "";
            drawLines();
          },
        }).el;
        const qtyInput = h("input", {
          type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "۰",
          value: l.qtyText,
          oninput: (e) => { l.qtyText = e.target.value; updateTotals(); },
        });
        const priceInput = h("input", {
          type: "text", inputmode: "numeric", autocomplete: "off", placeholder: "۰",
          value: l.priceText,
          oninput: (e) => { l.priceText = e.target.value; updatePriceStyle(); updateTotals(); },
        });
        const updatePriceStyle = () => {
          const ch = l.variantId ? choiceById(l.variantId) : null;
          const n = parseMoneyInput(priceInput.value);
          const isCustom = !!(ch && !Number.isNaN(n) && n !== ch.price);
          priceInput.classList.toggle("price-custom", isCustom);
        };
        priceInput.addEventListener("blur", () => {
          const n = parseMoneyInput(priceInput.value);
          if (!Number.isNaN(n)) {
            const ch = l.variantId ? choiceById(l.variantId) : null;
            const finalPrice = (n === 0 && ch && ch.price > 0) ? ch.price : n;
            l.priceText = finalPrice > 0 ? formatAmount(finalPrice) : "";
            priceInput.value = l.priceText;
            priceWords.refresh();
            updatePriceStyle();
            updateTotals();
          }
        });
        updatePriceStyle();
        const priceWords = moneyWords(priceInput);

        // Percentage markup toggle & inline input next to unit price (for this invoice only)
        const markupInput = h("input", {
          type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "درصد افزایش (مثلاً ۱۰)",
        });
        const applyMarkup = () => {
          const pctMilli = parseQty(markupInput.value);
          if (Number.isNaN(pctMilli) || pctMilli < 0 || pctMilli > 1000000) {
            toast("درصد را درست وارد کنید");
            return;
          }
          const curPrice = parseMoneyInput(l.priceText);
          if (Number.isNaN(curPrice) || curPrice < 0) {
            toast("ابتدا قیمت واحد را وارد کنید");
            return;
          }
          const nextPrice = Math.round((curPrice * (100000 + pctMilli)) / 100000);
          l.priceText = formatAmount(nextPrice);
          priceInput.value = l.priceText;
          priceWords.refresh();
          updatePriceStyle();
          l.showMarkup = false;
          markupBox.hidden = true;
          markupInput.value = "";
          updateTotals();
        };
        markupInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); applyMarkup(); }
        });
        const markupBox = h("div", { class: "inline-markup-box", hidden: !l.showMarkup },
          markupInput,
          h("button", { type: "button", class: "btn btn-primary btn-small", onclick: applyMarkup }, "اعمال")
        );
        const markupBtn = h("button", {
          type: "button",
          class: "btn btn-small btn-inline-plus",
          title: "افزودن درصد به قیمت واحد",
          onclick: () => {
            l.showMarkup = !l.showMarkup;
            markupBox.hidden = !l.showMarkup;
            if (l.showMarkup) markupInput.focus();
          },
        }, "+");

        // Per-item discount toggle & input (sale invoices only)
        let itemDiscountBox = null;
        let itemDiscountBtn = null;
        if (cfg.percentDiscount) {
          const itemDiscountInput = h("input", {
            type: "text", inputmode: "decimal", autocomplete: "off", placeholder: "۰",
            value: l.discountText || "",
            oninput: (e) => { l.discountText = e.target.value; updateTotals(); },
          });
          const itemDiscountWords = moneyWords(itemDiscountInput, () => l.discountMode === "amount");
          itemDiscountInput.addEventListener("blur", () => {
            if (l.discountMode === "amount") {
              const n = parseMoneyInput(itemDiscountInput.value);
              if (!Number.isNaN(n)) {
                l.discountText = n > 0 ? formatAmount(n) : "";
                itemDiscountInput.value = l.discountText;
                itemDiscountWords.refresh();
              }
            }
            updateTotals();
          });
          const itemDiscLabel = h("label", null, l.discountMode === "percent" ? "تخفیف ردیف (درصد)" : "تخفیف ردیف (" + currencyLabel() + ")");
          const itemModeChips = [];
          for (const [mKey, mLabel] of [["amount", "مبلغ ثابت"], ["percent", "درصد"]]) {
            const chip = h("button", {
              type: "button",
              class: "chip" + (l.discountMode === mKey ? " active" : ""),
              onclick: () => {
                if (l.discountMode === mKey) return;
                l.discountMode = mKey;
                l.discountText = "";
                itemDiscountInput.value = "";
                itemDiscountWords.refresh();
                itemModeChips.forEach((c) => c.el.classList.toggle("active", c.mode === l.discountMode));
                itemDiscLabel.textContent = l.discountMode === "percent" ? "تخفیف ردیف (درصد)" : "تخفیف ردیف (" + currencyLabel() + ")";
                updateTotals();
              },
            }, mLabel);
            itemModeChips.push({ mode: mKey, el: chip });
          }
          itemDiscountBox = h("div", { class: "line-note-box", hidden: !l.showDiscount },
            h("div", { class: "seg", style: "margin-bottom:6px" }, itemModeChips.map((c) => c.el)),
            itemDiscLabel,
            itemDiscountInput,
            itemDiscountWords
          );
          const hasDiscVal = () => !!(l.discountText && l.discountText.trim() && l.discountText.trim() !== "0" && l.discountText.trim() !== "۰");
          itemDiscountBtn = h("button", {
            type: "button",
            class: "btn btn-small",
            onclick: () => {
              l.showDiscount = !l.showDiscount;
              itemDiscountBox.hidden = !l.showDiscount;
              itemDiscountBtn.textContent = l.showDiscount ? "بستن تخفیف" : (hasDiscVal() ? "تخفیف (دارد)" : "+ تخفیف");
              if (l.showDiscount) itemDiscountInput.focus();
            },
          }, l.showDiscount ? "بستن تخفیف" : (hasDiscVal() ? "تخفیف (دارد)" : "+ تخفیف"));
        }

        // Per-item note toggle & input
        const itemNoteInput = h("input", {
          type: "text", autocomplete: "off", placeholder: "توضیحات این ردیف (اختیاری)…",
          value: l.note || "",
          oninput: (e) => { l.note = e.target.value; },
        });
        const itemNoteBox = h("div", { class: "line-note-box", hidden: !l.showNote }, itemNoteInput);
        const itemNoteBtn = h("button", {
          type: "button",
          class: "btn btn-small",
          onclick: () => {
            l.showNote = !l.showNote;
            itemNoteBox.hidden = !l.showNote;
            itemNoteBtn.textContent = l.showNote ? "بستن توضیحات" : (l.note && l.note.trim() ? "توضیحات (دارد)" : "+ توضیحات");
            if (l.showNote) itemNoteInput.focus();
          },
        }, l.showNote ? "بستن توضیحات" : (l.note && l.note.trim() ? "توضیحات (دارد)" : "+ توضیحات"));

        return h("div", { class: "line-card" },
          itemControl,
          h("div", { class: "row" },
            h("div", null, h("label", null, "مقدار" + (l.variantId && choiceById(l.variantId) ? " (" + toFaDigits(choiceById(l.variantId).unit) + ")" : "")), qtyInput),
            h("div", null,
              h("label", null, "قیمت واحد (" + currencyLabel() + ")"),
              h("div", { class: "price-input-wrap" }, priceInput, markupBtn),
              markupBox,
              priceWords)),
          itemDiscountBox,
          itemNoteBox,
          h("div", { class: "line-total" }, ""),
          cfg.showStock ? h("div", { class: "stock-note" }, "") : null,
          h("div", { class: "line-actions" },
            itemDiscountBtn,
            itemNoteBtn,
            lines.length > 1
              ? h("button", {
                  type: "button", class: "btn btn-danger btn-small",
                  onclick: () => { lines.splice(index, 1); drawLines(); },
                }, "حذف ردیف")
              : null
          )
        );
      })
    );
    updateTotals();
  }

  discountInput.addEventListener("input", updateTotals);
  vatInput.addEventListener("input", updateTotals);
  discountInput.addEventListener("blur", () => {
    if (discountMode === "amount") {
      const n = parseMoneyInput(discountInput.value);
      if (!Number.isNaN(n)) discountInput.value = n > 0 ? formatAmount(n) : "";
    }
    updateTotals();
  });
  drawLines();

  // Amount / percent switch (sale invoices only).
  const modeChips = [];
  function setMode(mode) {
    if (mode === discountMode) return;
    discountMode = mode;
    discountInput.value = "";
    discountWords.refresh();
    modeChips.forEach((b) => b.el.classList.toggle("active", b.mode === discountMode));
    refreshDiscountLabel();
    updateTotals();
  }
  let discountModeBox = null;
  if (cfg.percentDiscount) {
    for (const [mode, label] of [["amount", "مبلغ ثابت"], ["percent", "درصد"]]) {
      const el = h("button", {
        type: "button", class: "chip" + (mode === discountMode ? " active" : ""),
        onclick: () => setMode(mode),
      }, label);
      modeChips.push({ mode, el });
    }
    discountModeBox = h("div", { class: "seg" }, modeChips.map((b) => b.el));
  }

  function openQuickPartyModal() {
    const backdrop = h("div", { class: "modal-backdrop" });
    const close = () => backdrop.remove();
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    const nameIn = h("input", { type: "text", autocomplete: "off", placeholder: "نام " + cfg.partyLabel });
    const phoneIn = h("input", { type: "text", inputmode: "tel", autocomplete: "off", placeholder: "شماره تماس (اختیاری)" });
    const qMsg = h("div", { class: "msg bad" });
    const subBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ثبت و انتخاب");
    const qForm = h("form", { autocomplete: "off" },
      h("label", null, "نام"), nameIn,
      h("label", null, "تلفن (اختیاری)"), phoneIn,
      subBtn, qMsg
    );
    qForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      subBtn.disabled = true;
      qMsg.textContent = "";
      const r = await api("/api/parties", "POST", {
        name: nameIn.value,
        phone: phoneIn.value,
        isCustomer: type === "sale",
        isSupplier: type === "purchase",
      });
      subBtn.disabled = false;
      if (!r.ok) { qMsg.textContent = errorText(r.error); return; }
      parties.push(r.party);
      picker.setParty(r.party, true);
      toast("شخص اضافه شد");
      close();
    });
    backdrop.append(h("div", { class: "modal-sheet" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "افزودن سریع " + cfg.partyLabel),
        h("button", { type: "button", class: "btn btn-small", onclick: close }, "بستن")),
      qForm
    ));
    document.body.append(backdrop);
    nameIn.focus();
  }

  function openQuickProductModal() {
    const backdrop = h("div", { class: "modal-backdrop" });
    const close = () => backdrop.remove();
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    const nameIn = h("input", { type: "text", autocomplete: "off", placeholder: "نام کالا" });
    const unitIn = h("input", { type: "text", autocomplete: "off", value: toFaDigits(defs.default_unit || "عدد") });
    const priceIn = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", placeholder: "۰" });
    const qMsg = h("div", { class: "msg bad" });
    const subBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ثبت و افزودن به فاکتور");
    const qForm = h("form", { autocomplete: "off" },
      h("label", null, "نام کالا (" + (cfg.kind === "raw" ? "ماده اولیه" : "محصول نهایی") + ")"), nameIn,
      h("div", { class: "row" },
        h("div", null, h("label", null, "واحد"), unitIn),
        h("div", null, h("label", null, "قیمت پیش‌فرض (" + currencyLabel() + ")"), priceIn)),
      subBtn, qMsg
    );
    qForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const price = parseMoneyInput(priceIn.value);
      if (Number.isNaN(price)) { qMsg.textContent = errorText("invalid_price"); return; }
      subBtn.disabled = true;
      qMsg.textContent = "";
      const r = await api("/api/products", "POST", {
        name: nameIn.value,
        kind: cfg.kind,
        unit: unitIn.value,
        defaultSalePrice: cfg.kind === "finished" ? price : 0,
        defaultPurchasePrice: cfg.kind === "raw" ? price : 0,
        note: "",
        variants: [],
      });
      subBtn.disabled = false;
      if (!r.ok) { qMsg.textContent = errorText(r.error); return; }
      const prod = r.product;
      const v = prod.variants && prod.variants[0];
      if (v) {
        const opt = {
          variantId: v.id,
          label: toFaDigits(prod.name) + " (" + toFaDigits(prod.unit) + ")",
          unit: prod.unit,
          price: prod[cfg.priceKey],
        };
        choices.push(opt);
        const emptyLine = lines.find((l) => !l.variantId);
        if (emptyLine) {
          emptyLine.variantId = opt.variantId;
          emptyLine.priceText = opt.price > 0 ? formatAmount(opt.price) : "";
        } else {
          lines.push({ variantId: opt.variantId, qtyText: "", priceText: opt.price > 0 ? formatAmount(opt.price) : "", discountMode: "amount", discountText: "", showDiscount: false, note: "", showNote: false, showMarkup: false });
        }
        drawLines();
      }
      toast("کالا اضافه شد");
      close();
    });
    backdrop.append(h("div", { class: "modal-sheet" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "افزودن سریع کالا"),
        h("button", { type: "button", class: "btn btn-small", onclick: close }, "بستن")),
      qForm
    ));
    document.body.append(backdrop);
    nameIn.focus();
  }

  const form = h("form", { class: "card", autocomplete: "off" },
    h("div", { class: "summary-header" },
      h("label", { style: "margin:0" }, cfg.partyLabel),
      h("button", { type: "button", class: "btn btn-small", onclick: openQuickPartyModal }, "+ شخص جدید")),
    picker.el,
    h("label", null, "تاریخ"), dateField.el,
    h("label", null, cfg.rowsLabel),
    linesBox,
    h("div", { class: "btn-row" },
      h("button", {
        type: "button", class: "btn btn-small",
        onclick: () => {
          lines.push({ variantId: null, qtyText: "", priceText: "", discountMode: "amount", discountText: "", showDiscount: false, note: "", showNote: false, showMarkup: false });
          drawLines();
        },
      }, "+ افزودن ردیف"),
      h("button", {
        type: "button",
        class: "btn btn-small",
        onclick: async () => {
          if (!(await confirmModal("هشدار: با این دکمه یک کالای جدید برای همیشه به لیست کالاهای برنامه اضافه می‌شود (نه ردیف جدید در فاکتور). آیا می‌خواهید کالای جدید بسازید؟", { danger: false }))) return;
          openQuickProductModal();
        },
      }, "+ کالای جدید")),
    h("label", null, "نوع تخفیف"),
    discountModeBox || h("div", { class: "hint" }, "تخفیف به مبلغ ثابت است."),
    h("div", { class: "row" },
      h("div", null, discountLabel, discountInput, discountWords),
      h("div", null, h("label", null, "مالیات بر ارزش افزوده (٪)"), vatInput)),
    h("div", { class: "hint" }, "تخفیف و مالیات اختیاری هستند. اگر نمی‌خواهید، خالی بگذارید."),
    h("div", { class: "btn-row", style: "margin-top:12px" }, noteToggleBtn, privateNoteToggleBtn),
    noteBox,
    privateNoteBox,
    cfg.percentDiscount
      ? h("label", { class: "check-row" }, showBalanceBox, "چاپ مانده حساب مشتری روی فاکتور")
      : null,
    totalsBox,
    saveButton,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (lines.some((l) => !l.variantId)) {
      msg.className = "msg bad";
      msg.textContent = errorText("invalid_item");
      return;
    }
    const c = compute();
    if (!c.ok) {
      msg.className = "msg bad";
      msg.textContent = "مقدار و قیمت همه‌ی ردیف‌ها، تخفیف و مالیات را درست وارد کنید.";
      return;
    }
    const chosen = picker.resolve();
    if (!chosen.ok || (cfg.partyRequired && !chosen.party)) {
      msg.className = "msg bad";
      msg.textContent = PICK_ERROR;
      return;
    }
    const payload = {
      type,
      partyId: chosen.party ? chosen.party.id : null,
      date: dateField.getIso(),
      discount: c.percentMilli !== null ? 0 : c.discount,
      discountPercentMilli: c.percentMilli,
      vatPercent: c.vatPercent,
      note: noteInput.value,
      privateNote: privateNoteInput.value,
      showBalance: showBalanceBox.checked,
      items: lines.map((l) => {
        let discount = 0;
        let discountPercentMilli = null;
        if (cfg.percentDiscount) {
          if (l.discountMode === "percent") {
            const pm = parseQty(l.discountText);
            if (!Number.isNaN(pm) && pm > 0) discountPercentMilli = pm;
          } else {
            const d = parseMoneyInput(l.discountText);
            if (!Number.isNaN(d) && d > 0) discount = d;
          }
        }
        return {
          variantId: l.variantId,
          qtyMilli: parseQty(l.qtyText),
          unitPrice: parseMoneyInput(l.priceText),
          discount,
          discountPercentMilli,
          note: l.note || "",
        };
      }),
    };
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = "لطفاً صبر کنید…";
    const res = editing
      ? await api("/api/invoices/" + editId, "PUT", payload)
      : await api("/api/invoices", "POST", payload);
    saveButton.disabled = false;
    if (!res.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(res.error);
      return;
    }
    toast(editing ? cfg.editedToast : cfg.savedToast);
    location.hash = "#/invoices/" + res.id;
  });

  view.replaceChildren(
    h("h1", { class: "page-title" },
      editing ? cfg.editTitle + " " + invoiceNumber(old) : cfg.title),
    ...(editing
      ? [h("p", { class: "note" },
          "با ذخیره‌ی تغییرات، موجودی انبار به‌صورت خودکار اصلاح می‌شود (فقط اختلاف قبل و بعد ثبت می‌شود).")]
      : []),
    stickyTotalBar,
    form,
    h("a", { class: "btn btn-block", href: editing ? "#/invoices/" + editId : "#/invoices/" + type }, "انصراف")
  );
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------
export async function renderInvoiceDetail(view, id) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const [res, settingsRes] = await Promise.all([api("/api/invoices/" + id), api("/api/settings")]);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/invoices" }, "بازگشت")
    );
    return;
  }
  const inv = res.invoice;
  const printSettings = settingsRes.ok ? settingsRes.settings : {};
  const isVoid = inv.status === "void";

  // Balance of the customer before/after this invoice (computed by the server as of the moment the
  // invoice was registered); it is printed only when the invoice asks for it.
  if (!(inv.type === "sale" && inv.show_balance && inv.party_id && !isVoid)) delete inv.balance_info;
  const kv = (k, v) => h("div", { class: "kv" }, h("span", { class: "k" }, k), h("span", null, v));

  const hasRowDiscount = inv.items.some((it) => (it.item_discount || 0) > 0 || (it.item_discount_percent_milli !== null && it.item_discount_percent_milli !== undefined && it.item_discount_percent_milli > 0));
  const rows = inv.items.map((it, i) => {
    const rowDisc = (it.item_discount || 0) > 0
      ? (it.item_discount_percent_milli !== null && it.item_discount_percent_milli !== undefined && it.item_discount_percent_milli > 0
          ? formatPercent(it.item_discount_percent_milli) + " (" + formatAmount(it.item_discount) + ")"
          : formatAmount(it.item_discount))
      : "—";
    return h("tr", null,
      h("td", null, toFaDigits(String(i + 1))),
      h("td", null,
        toFaDigits(it.product_name) + (it.variant_name ? " — " + toFaDigits(it.variant_name) : ""),
        it.note ? h("div", { class: "hint", style: "margin-top:2px" }, toFaDigits(it.note)) : null),
      h("td", null, formatQty(it.qty_milli) + " " + toFaDigits(it.unit)),
      h("td", null, formatAmount(it.unit_price)),
      hasRowDiscount ? h("td", null, rowDisc) : null,
      h("td", null, formatAmount(it.line_total))
    );
  });

  const totalRow = (label, value, cls) =>
    h("div", { class: "tline" + (cls ? " " + cls : "") }, h("span", null, label), h("span", null, value));

  const partyLabel = inv.type === "purchase" ? "تأمین‌کننده" : "مشتری";
  const noParty = inv.type === "sale" ? "مشتری متفرقه" : "—";
  const hasPercent = inv.discount_percent_milli !== null && inv.discount_percent_milli !== undefined;

  const parts = [
    h("h1", { class: "page-title" },
      TYPE_LABEL[inv.type] + " " + invoiceNumber(inv), " ",
      isVoid ? h("span", { class: "badge void" }, "باطل") : null),
    h("div", { class: "card" },
      kv(partyLabel, inv.party_name ? toFaDigits(inv.party_name) : noParty),
      kv("تاریخ", jalaliText(inv.invoice_date)),
      inv.note ? kv("توضیحات", toFaDigits(inv.note)) : null,
      inv.private_note ? kv("یادداشت شخصی (چاپ نمی‌شود)", toFaDigits(inv.private_note)) : null,
      h("div", { class: "table-wrap" },
        h("table", { class: "items" },
          h("thead", null, h("tr", null,
            h("th", null, "ردیف"),
            h("th", null, "کالا"), h("th", null, "مقدار"),
            h("th", null, "قیمت واحد (" + currencyLabel() + ")"),
            hasRowDiscount ? h("th", null, "تخفیف (" + currencyLabel() + ")") : null,
            h("th", null, "جمع (" + currencyLabel() + ")"))),
          h("tbody", null, rows))),
      h("div", { class: "totals" },
        (inv.discount > 0 || inv.vat_percent > 0) ? totalRow("جمع ردیف‌ها", formatMoney(inv.subtotal)) : null,
        inv.discount > 0
          ? totalRow(hasPercent ? "تخفیف (" + formatPercent(inv.discount_percent_milli) + ")" : "تخفیف", formatMoney(inv.discount))
          : null,
        inv.vat_percent > 0 ? totalRow("مالیات (" + formatNumber(inv.vat_percent) + "٪)", formatMoney(inv.vat)) : null,
        totalRow("مبلغ نهایی", formatMoney(inv.total), "grand"),
        inv.party_id && !isVoid
          ? totalRow(inv.type === "sale" ? "دریافت‌شده برای این فاکتور" : "پرداخت‌شده برای این فاکتور", formatMoney(inv.paid))
          : null,
        inv.party_id && !isVoid
          ? totalRow("باقی‌مانده این فاکتور", formatMoney(inv.settled ? 0 : Math.max(inv.total - inv.paid, 0)))
          : null)
    ),
  ];
  if (inv.edited_at) {
    const when = new Date(inv.edited_at).toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" });
    parts.push(h("p", { class: "note" }, "این فاکتور ویرایش شده است (آخرین ویرایش: " + when + ")."));
  }

  // Output (PDF / image / print) works for every invoice (a void one gets a "باطل" mark).
  parts.push(h("div", { class: "btn-row" },
    h("button", { type: "button", class: "btn btn-primary", onclick: () => openInvoiceOutput(inv, printSettings) },
      "خروجی فاکتور (PDF / تصویر / چاپ)")));

  if (isVoid) {
    parts.push(h("p", { class: "note" }, "این فاکتور باطل شده و اثر آن روی موجودی برگردانده شده است."));
  } else {
    if (inv.party_id) {
      const dir = inv.type === "sale" ? "in" : "out";
      parts.push(h("a", {
        class: "btn btn-block",
        href: "#/payments/new/" + dir + "?party=" + inv.party_id + "&invoice=" + inv.id,
      }, inv.type === "sale" ? "ثبت دریافت برای این فاکتور" : "ثبت پرداخت برای این فاکتور"));
      parts.push(h("a", { class: "btn btn-block", href: "#/accounts/" + inv.party_id }, "حساب این شخص"));
    }
    if (inv.type === "sale") {
      parts.push(h("a", { class: "btn btn-block", href: "#/invoices/" + inv.id + "/edit" }, "ویرایش فاکتور"));
    }
    const voidButton = h("button", {
      type: "button",
      class: "btn btn-danger btn-block",
      onclick: async () => {
        const ok = await confirmModal(
          "این فاکتور باطل شود؟ موجودی انبار به حالت قبل از این فاکتور برمی‌گردد و این کار قابل بازگشت نیست."
        );
        if (!ok) return;
        voidButton.disabled = true;
        const r = await api("/api/invoices/" + inv.id + "/void", "POST", {});
        if (!r.ok) {
          voidButton.disabled = false;
          toast(errorText(r.error));
          return;
        }
        toast("فاکتور باطل شد");
        renderInvoiceDetail(view, id);
      },
    }, "ابطال فاکتور");
    parts.push(voidButton);
    parts.push(h("p", { class: "note" },
      inv.type === "sale"
        ? "ویرایش یا ابطال فاکتور فروش، موجودی انبار را خودکار درست می‌کند."
        : "فاکتور خرید قابل ویرایش نیست. اگر اشتباهی هست، آن را باطل کنید و فاکتور جدید بزنید."));
  }
  parts.push(h("a", { class: "btn btn-block", href: "#/invoices/" + inv.type }, "بازگشت به لیست"));
  view.replaceChildren(...parts);
}

// ---------------------------------------------------------------------------
// Shipping status tab (active sale invoices only)
// ---------------------------------------------------------------------------
export function renderShippingList(view, initialFilter = "all") {
  const shipStateKey = "invoices:shipping";
  const savedShip = initialFilter === "all" ? loadRouteState(shipStateKey) : null;
  let allInvoices = [];
  let hasMore = false;
  let loadingMore = false;
  let filter = initialFilter !== "all"
    ? (["all", "unshipped", "shipped"].includes(initialFilter) ? initialFilter : "all")
    : (savedShip?.filter || "all");
  let query = savedShip?.q || "";

  const listBox = h("div", { class: "list" });
  const countEl = h("div", { class: "hint", style: "margin-bottom:6px" });

  const filterChips = [
    ["all", "همه"],
    ["unshipped", "ارسال نشده"],
    ["shipped", "ارسال شده"],
  ].map(([val, label]) =>
    h("button", {
      type: "button",
      class: "chip" + (filter === val ? " active" : ""),
      onclick: () => {
        filter = val;
        saveRouteState(shipStateKey, { filter, q: query });
        filterChips.forEach((b, i) => b.classList.toggle("active", ["all", "unshipped", "shipped"][i] === val));
        draw();
      },
    }, label)
  );

  const searchToggle = createSearchToggle({
    value: query,
    placeholder: "جستجوی نام مشتری یا شماره فاکتور…",
    onInput: debounce((val) => { query = val.trim(); saveRouteState(shipStateKey, { filter, q: query }); draw(); }, 150),
  });

  const shipAllBtn = h("button", {
    type: "button",
    class: "btn btn-primary btn-small",
    onclick: async () => {
      if (!(await confirmModal("آیا مطمئن هستید همهٔ فاکتورهای فروش به حالت «ارسال شده» تغییر کنند؟"))) return;
      shipAllBtn.disabled = true;
      const res = await api("/api/invoices/ship-all", "POST", {});
      shipAllBtn.disabled = false;
      if (!res.ok) { toast(errorText(res.error)); return; }
      for (const inv of allInvoices) inv.shipped = true;
      toast("همهٔ سفارشات ارسال شد");
      draw();
    },
  }, "همه سفارشات ارسال شد");

  view.replaceChildren(
    renderSubnav([["sale", "#/invoices/sale", "فاکتور فروش"], ["purchase", "#/invoices/purchase", "فاکتور خرید"], ["shipping", "#/invoices/shipping", "وضعیت ارسال"], ["returns", "#/returns", "مرجوعی فروش"]], "shipping"),
    h("h1", { class: "page-title" }, "وضعیت ارسال سفارشات"),
    h("div", { class: "toolbar" }, searchToggle.button, shipAllBtn),
    searchToggle.bar,
    h("div", { class: "chips" }, ...filterChips),
    countEl,
    listBox
  );

  async function toggleShipped(inv, nextShipped, btn) {
    btn.disabled = true;
    const res = await api("/api/invoices/" + inv.id + "/ship", "POST", { shipped: nextShipped });
    btn.disabled = false;
    if (!res.ok) { toast(errorText(res.error)); return; }
    inv.shipped = nextShipped;
    toast(nextShipped ? "به حالت ارسال‌شده تغییر کرد" : "به حالت ارسال‌نشده برگشت");
    draw();
  }

  function draw() {
    const q = query.toLowerCase();
    const rows = allInvoices.filter((inv) => {
      if (filter === "shipped" && !inv.shipped) return false;
      if (filter === "unshipped" && inv.shipped) return false;
      if (q) {
        const hay = ((inv.party_name || "") + " " + invoiceNumber(inv)).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    countEl.textContent = "نمایش " + toFaDigits(rows.length) + " از " + toFaDigits(allInvoices.length) + " فاکتور فروش";
    if (rows.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, "فاکتوری با این مشخصات پیدا نشد."));
      return;
    }
    listBox.replaceChildren(
      ...rows.map((inv) => {
        const shipped = !!inv.shipped;
        const actionBtn = h("button", {
          type: "button",
          class: (shipped ? "btn" : "btn btn-primary") + " ship-action-btn",
          onclick: (e) => {
            e.preventDefault();
            toggleShipped(inv, !shipped, actionBtn);
          },
        }, shipped ? "↩ برگشت به ارسال نشده" : "✓ ثبت به عنوان ارسال شده");

        return h("div", { class: "item ship-item" },
          h("div", { class: "ship-item-top" },
            h("a", { class: "ship-item-info", href: "#/invoices/" + inv.id },
              h("div", { class: "item-title" }, "فاکتور فروش " + invoiceNumber(inv)),
              h("div", { class: "item-sub" },
                (inv.party_name ? toFaDigits(inv.party_name) : "مشتری متفرقه") + " · " + jalaliText(inv.invoice_date) + " · " + formatMoney(inv.total))
            ),
            h("span", { class: "badge " + (shipped ? "shipped" : "unshipped") }, shipped ? "ارسال شده" : "ارسال نشده")
          ),
          h("div", { class: "ship-item-actions" }, actionBtn)
        );
      }),
      ...(hasMore
        ? [h("button", {
            type: "button",
            class: "btn btn-block",
            disabled: loadingMore,
            onclick: () => load(false),
          }, loadingMore ? "در حال بارگذاری…" : "نمایش بیشتر")]
        : [])
    );
  }

  async function load(reset) {
    if (loadingMore) return;
    if (reset) {
      allInvoices = [];
      hasMore = false;
      listBox.replaceChildren(...skeletonList(5));
    } else {
      loadingMore = true;
      draw();
    }
    const qs = new URLSearchParams({ type: "sale", status: "active", limit: "100", offset: String(allInvoices.length) });
    const res = await api("/api/invoices?" + qs.toString());
    loadingMore = false;
    if (!res.ok) {
      if (reset) listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      else toast(errorText(res.error));
      return;
    }
    allInvoices = reset ? res.invoices : allInvoices.concat(res.invoices);
    hasMore = !!res.hasMore;
    draw();
  }

  load(true);
}
