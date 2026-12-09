// public/js/payments.js
// Payments: money received from people ("in") and paid to people ("out").
// Screens: list (#/payments), new payment form (#/payments/new/in|out?party=ID&invoice=ID),
// detail with "void" (#/payments/ID).

import { api } from "./api.js";
import { h, toFaDigits, jalaliText, formatMoney, formatAmount, parseMoneyInput, currencyLabel, balanceText, errorText, toast, renderSubnav, getAppDefaults, skeletonList, t, confirmModal } from "./util.js";
import { todayIso } from "./jalali.js";
import { createDateField } from "./datepicker.js";
import { METHOD_LABEL, invoiceRefText } from "./account-text.js";
import { createPartyPicker, PICK_ERROR } from "./party-picker.js";
import { moneyWords } from "./money-hint.js";

const DIR_TITLE = { in: t("دریافت از"), out: t("پرداخت به") };


// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------
export function renderPaymentList(view) {
  const state = { direction: "" };
  const listBox = h("div", { class: "list" });
  const defs = [["", t("همه")], ["in", t("دریافتی‌ها")], ["out", t("پرداختی‌ها")]];
  const chips = defs.map(([dir, label]) =>
    h("button", {
      type: "button", class: "chip" + (dir === state.direction ? " active" : ""),
      onclick: () => {
        state.direction = dir;
        chips.forEach((b, i) => b.classList.toggle("active", defs[i][0] === dir));
        load();
      },
    }, label));

  view.replaceChildren(
    renderSubnav([["accounts", "#/accounts", t("بدهکار و بستانکار")], ["parties", "#/parties", t("اشخاص")], ["payments", "#/payments", t("دریافت و پرداخت")]], "payments"),
    h("h1", { class: "page-title" }, t("دریافت و پرداخت")),
    h("div", { class: "btn-row" },
      h("a", { class: "btn btn-primary", href: "#/payments/new/in" }, t("+ ثبت دریافت")),
      h("a", { class: "btn btn-primary", href: "#/payments/new/out" }, t("+ ثبت پرداخت"))),
    h("div", { class: "chips", style: "margin-top:12px" }, chips),
    listBox,
    h("a", { class: "btn btn-block", href: "#/accounts" }, t("بدهکاران و بستانکاران"))
  );

  async function load() {
    listBox.replaceChildren(...skeletonList(5));
    const res = await api("/api/payments" + (state.direction ? "?direction=" + state.direction : ""));
    if (!res.ok) {
      listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }
    if (res.payments.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, t("هنوز پرداختی ثبت نشده است.")));
      return;
    }
    listBox.replaceChildren(...res.payments.map(paymentCard));
  }
  load();
}

function paymentCard(y) {
  const isVoid = y.status === "void";
  return h("a", { class: "item" + (isVoid ? " item-off" : ""), href: "#/payments/" + y.id },
    h("div", null,
      h("div", { class: "item-title" }, DIR_TITLE[y.direction] + " " + toFaDigits(y.party_name)),
      h("div", { class: "item-sub" },
        jalaliText(y.payment_date) + " · " + (METHOD_LABEL[y.method] || y.method) +
        (y.invoice_id ? " · " + invoiceRefText({ type: y.invoice_type, fiscal_year: y.invoice_fiscal_year, number: y.invoice_number }) : ""))
    ),
    h("div", { class: "item-side" },
      h("span", { class: y.direction === "in" ? "pay-in" : "pay-out" }, formatMoney(y.amount)),
      isVoid ? h("div", null, h("span", { class: "badge void" }, t("باطل"))) : null)
  );
}

// ---------------------------------------------------------------------------
// New payment form. direction: "in" | "out". params: { party, invoice } (numbers or undefined)
// ---------------------------------------------------------------------------
export async function renderPaymentForm(view, direction, params = {}) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  let partiesRes;
  try {
    partiesRes = await api("/api/parties");
  } catch {
    partiesRes = { ok: false, error: "network_error" };
  }
  if (!partiesRes.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(partiesRes.error)),
      h("a", { class: "btn btn-block", href: "#/payments" }, t("بازگشت")));
    return;
  }
  const parties = partiesRes.parties;
  if (parties.length === 0) {
    view.replaceChildren(
      h("h1", { class: "page-title" }, direction === "in" ? t("ثبت دریافت") : t("ثبت پرداخت")),
      h("div", { class: "card" }, h("p", null, t("ابتدا باید یک شخص ثبت کنید. ")),
        h("a", { class: "btn btn-small", href: "#/parties/new" }, t("+ شخص جدید"))),
      h("a", { class: "btn btn-block", href: "#/payments" }, t("بازگشت")));
    return;
  }

  // Customers first for "received", suppliers first for "paid"; everybody stays selectable.
  const preferred = (p) => (direction === "in" ? p.is_customer : p.is_supplier);
  const sorted = parties.filter(preferred).concat(parties.filter((p) => !preferred(p)));

  const picker = createPartyPicker({
    parties: sorted,
    onChange: (p) => { if (p) loadParty(null); else clearSelection(); },
  });

  const balanceBox = h("div", { class: "hint" });
  const invoiceSelect = h("select", null, h("option", { value: "" }, t("— بدون اتصال به فاکتور —")));
  const dateField = createDateField(todayIso());
  const amountInput = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", placeholder: t("۰") });
  const amountWords = moneyWords(amountInput);
  const noteInput = h("textarea", null, "");
  const msg = h("div", { class: "msg bad" });
  const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" },
    direction === "in" ? t("ثبت دریافت") : t("ثبت پرداخت"));

  let method = getAppDefaults().default_payment_method || "cash";
  const methodChips = {};
  const methodBox = h("div", { class: "seg" },
    Object.keys(METHOD_LABEL).map((key) => {
      methodChips[key] = h("button", {
        type: "button", class: "chip" + (key === method ? " active" : ""),
        onclick: () => {
          method = key;
          for (const k of Object.keys(methodChips)) methodChips[k].classList.toggle("active", k === method);
        },
      }, METHOD_LABEL[key]);
      return methodChips[key];
    }));

  let openInvoices = []; // invoices of the chosen person that can be linked: { id, label, remaining }
  let loadToken = 0;

  function clearSelection() {
    loadToken++; // ignore any answer still on its way
    balanceBox.textContent = "";
    openInvoices = [];
    invoiceSelect.replaceChildren(h("option", { value: "" }, t("— بدون اتصال به فاکتور —")));
  }

  async function loadParty(preselectInvoice) {
    const mine = ++loadToken;
    balanceBox.textContent = t("در حال بارگذاری مانده…");
    invoiceSelect.replaceChildren(h("option", { value: "" }, t("— بدون اتصال به فاکتور —")));
    const res = await api("/api/accounts/" + picker.getSelected().id);
    if (mine !== loadToken) return;
    if (!res.ok) {
      balanceBox.textContent = errorText(res.error);
      return;
    }
    balanceBox.textContent = t("مانده فعلی حساب: ") + balanceText(res.balance);
    const wantType = direction === "in" ? "sale" : "purchase";
    openInvoices = res.entries
      .filter((e) => e.kind === "invoice" && e.type === wantType && e.paid < e.total) // fully paid ones are hidden
      .map((e) => ({
        id: e.id, remaining: e.total - e.paid,
        label: invoiceRefText(e) + " — " + formatMoney(e.total) +
          (e.paid > 0 ? t(" (پرداخت‌شده: ") + formatMoney(e.paid) + ")" : ""),
      }))
      .reverse();
    for (const inv of openInvoices) invoiceSelect.append(h("option", { value: inv.id }, inv.label));
    if (preselectInvoice && openInvoices.some((i) => i.id === preselectInvoice)) {
      invoiceSelect.value = String(preselectInvoice);
      fillAmountFromInvoice();
    }
  }

  function fillAmountFromInvoice() {
    const inv = openInvoices.find((i) => String(i.id) === invoiceSelect.value);
    if (inv && inv.remaining > 0 && amountInput.value.trim() === "") {
      amountInput.value = formatAmount(inv.remaining);
      amountWords.refresh();
    }
  }

  invoiceSelect.addEventListener("change", fillAmountFromInvoice);
  amountInput.addEventListener("blur", () => {
    const n = parseMoneyInput(amountInput.value);
    if (!Number.isNaN(n) && n > 0) amountInput.value = formatAmount(n);
  });

  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", null, direction === "in" ? t("دریافت از") : t("پرداخت به")),
    picker.el, balanceBox,
    h("label", null, t("تاریخ")), dateField.el,
    h("label", null, t("مبلغ (") + currencyLabel() + ")"), amountInput, amountWords,
    h("label", null, t("روش")), methodBox,
    h("label", null, t("مربوط به فاکتور (اختیاری)")), invoiceSelect,
    h("div", { class: "hint" }, t("اگر اتصال نمی‌خواهید، خالی بگذارید و در توضیحات بنویسید.")),
    h("label", null, t("توضیحات (اختیاری)")), noteInput,
    saveButton, msg);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = parseMoneyInput(amountInput.value);
    if (Number.isNaN(amount) || amount < 1) {
      msg.className = "msg bad";
      msg.textContent = errorText("invalid_amount");
      return;
    }
    const chosen = picker.resolve();
    if (!chosen.ok || !chosen.party) {
      msg.className = "msg bad";
      msg.textContent = PICK_ERROR;
      return;
    }
    const payload = {
      partyId: chosen.party.id, direction, amount, method,
      date: dateField.getIso(),
      invoiceId: invoiceSelect.value ? Number(invoiceSelect.value) : null,
      note: noteInput.value,
    };
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = t("لطفاً صبر کنید…");
    const res = await api("/api/payments", "POST", payload);
    saveButton.disabled = false;
    if (!res.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(res.error);
      return;
    }
    toast(direction === "in" ? t("دریافت ثبت شد") : t("پرداخت ثبت شد"));
    location.hash = "#/accounts/" + payload.partyId;
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, direction === "in" ? t("ثبت دریافت") : t("ثبت پرداخت")),
    form,
    h("a", { class: "btn btn-block", href: "#/payments" }, t("انصراف")));
  const pre = params && params.party ? sorted.find((p) => p.id === params.party) : null;
  if (pre) {
    picker.setParty(pre, false);
    loadParty((params && params.invoice) || null);
  }
}

// ---------------------------------------------------------------------------
// Detail (with void)
// ---------------------------------------------------------------------------
export async function renderPaymentDetail(view, id) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const res = await api("/api/payments/" + id);
  if (!res.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/payments" }, t("بازگشت")));
    return;
  }
  const y = res.payment;
  const isVoid = y.status === "void";
  const kv = (k, v) => h("div", { class: "kv" }, h("span", { class: "k" }, k), h("span", null, v));

  const parts = [
    h("h1", { class: "page-title" },
      (y.direction === "in" ? t("دریافت") : t("پرداخت")) + t(" شمارهٔ ") + toFaDigits(y.id), " ",
      isVoid ? h("span", { class: "badge void" }, t("باطل")) : null),
    h("div", { class: "card" },
      kv(y.direction === "in" ? t("دریافت از") : t("پرداخت به"),
        h("a", { class: "link", href: "#/accounts/" + y.party_id }, toFaDigits(y.party_name))),
      kv(t("مبلغ"), formatMoney(y.amount)),
      kv(t("تاریخ"), jalaliText(y.payment_date)),
      kv(t("روش"), METHOD_LABEL[y.method] || y.method),
      y.invoice_id ? kv(t("فاکتور"), h("a", { class: "link", href: "#/invoices/" + y.invoice_id },
        invoiceRefText({ type: y.invoice_type, fiscal_year: y.invoice_fiscal_year, number: y.invoice_number }))) : null,
      y.note ? kv(t("توضیحات"), toFaDigits(y.note)) : null),
  ];
  if (isVoid) {
    parts.push(h("p", { class: "note" }, t("این مورد باطل شده و در مانده‌حساب حساب نمی‌شود.")));
  } else {
    const voidButton = h("button", {
      type: "button", class: "btn btn-danger btn-block",
      onclick: async () => {
        if (!(await confirmModal(t("این مورد باطل شود؟ مانده‌حساب شخص دوباره حساب می‌شود و این کار قابل بازگشت نیست.")))) return;
        voidButton.disabled = true;
        const r = await api("/api/payments/" + y.id + "/void", "POST", {});
        if (!r.ok) {
          voidButton.disabled = false;
          toast(errorText(r.error));
          return;
        }
        toast("باطل شد");
        renderPaymentDetail(view, id);
      },
    }, t("ابطال"));
    parts.push(voidButton);
    parts.push(h("p", { class: "note" }, t("ثبت اشتباه ویرایش نمی‌شود؛ آن را باطل کنید و مورد درست را دوباره ثبت کنید.")));
  }
  parts.push(h("a", { class: "btn btn-block", href: "#/accounts/" + y.party_id }, t("حساب این شخص")));
  parts.push(h("a", { class: "btn btn-block", href: "#/payments" }, t("بازگشت به لیست")));
  view.replaceChildren(...parts);
}
