// public/js/parties.js
// Customers and suppliers: list screen and form screen.

import { api } from "./api.js";
import { moneyWords } from "./money-hint.js";
import { h, debounce, toFaDigits, errorText, toast, formatAmount, parseMoneyInput, currencyLabel, renderSubnav, saveRouteState, loadRouteState, createSearchToggle, skeletonList, t } from "./util.js";

export function renderPartyList(view) {
  const stateKey = "parties:list";
  const saved = loadRouteState(stateKey);
  const state = { q: saved?.q || "", role: saved?.role !== undefined ? saved.role : "customer", archived: !!saved?.archived };
  const listBox = h("div", { class: "list" });

  const searchToggle = createSearchToggle({
    value: state.q,
    placeholder: t("جستجوی نام یا تلفن…"),
    onInput: debounce((val) => { state.q = val.trim(); load(); }, 250),
  });

  const chipDefs = [["", t("همه")], ["customer", t("مشتری‌ها")], ["supplier", t("تأمین‌کنندگان")]];
  const chipButtons = chipDefs.map(([role, label]) =>
    h("button", {
      type: "button",
      class: "chip" + (role === state.role ? " active" : ""),
      onclick: () => {
        state.role = role;
        chipButtons.forEach((b, i) => b.classList.toggle("active", chipDefs[i][0] === role));
        load();
      },
    }, label)
  );

  const archivedBox = h("input", {
    type: "checkbox",
    onchange: (e) => { state.archived = e.target.checked; load(); },
  });

  view.replaceChildren(
    renderSubnav([["accounts", "#/accounts", t("بدهکار و بستانکار")], ["parties", "#/parties", t("اشخاص")], ["payments", "#/payments", t("دریافت و پرداخت")]], "parties"),
    h("h1", { class: "page-title" }, t("مشتری‌ها و تأمین‌کنندگان")),
    h("div", { class: "toolbar" },
      searchToggle.button,
      h("a", { class: "btn btn-primary btn-small", href: "#/parties/new" }, t("+ شخص جدید"))),
    searchToggle.bar,
    h("div", { class: "chips" }, chipButtons),
    h("label", { class: "check-row" }, archivedBox, t("نمایش بایگانی‌شده‌ها")),
    listBox
  );

  async function load() {
    saveRouteState(stateKey, state);
    listBox.replaceChildren(...skeletonList(5));
    const params = new URLSearchParams();
    if (state.q) params.set("q", state.q);
    if (state.role) params.set("role", state.role);
    if (state.archived) params.set("archived", "1");
    const res = await api("/api/parties?" + params.toString());
    if (!res.ok) {
      listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }
    if (res.parties.length === 0) {
      listBox.replaceChildren(
        h("div", { class: "empty" },
          state.q || state.role || state.archived
            ? t("موردی با این مشخصات پیدا نشد.")
            : t("هنوز کسی ثبت نشده است. با دکمه‌ی «شخص جدید» شروع کنید."))
      );
      return;
    }
    listBox.replaceChildren(...res.parties.map(partyCard));
  }

  load();
}

function roleBadges(p) {
  return [
    p.is_customer ? h("span", { class: "badge" }, t("مشتری")) : null,
    p.is_supplier ? h("span", { class: "badge" }, t("تأمین‌کننده")) : null,
    !p.active ? h("span", { class: "badge" }, t("بایگانی")) : null,
  ];
}

function partyCard(p) {
  return h("a", { class: "item" + (p.active ? "" : " item-off"), href: "#/accounts/" + p.id },
    h("div", null,
      h("div", { class: "item-title" }, toFaDigits(p.name)),
      p.phone ? h("div", { class: "item-sub" }, toFaDigits(p.phone)) : null
    ),
    h("div", { class: "item-side" }, h("div", { class: "badges" }, roleBadges(p)))
  );
}

export async function renderPartyForm(view, idText) {
  const isNew = idText === "new";
  let party = {
    name: "", is_customer: 1, is_supplier: 0, phone: "", national_id: "",
    address: "", note: "", active: 1, opening_balance: 0,
  };

  if (!isNew) {
    view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
    const res = await api("/api/parties/" + Number(idText));
    if (!res.ok) {
      view.replaceChildren(
        h("div", { class: "empty" }, errorText(res.error)),
        h("a", { class: "btn btn-block", href: "#/parties" }, t("بازگشت"))
      );
      return;
    }
    party = res.party;
  }

  const nameInput = h("input", { type: "text", value: toFaDigits(party.name), autocomplete: "off" });
  let role = party.is_supplier && !party.is_customer ? "supplier" : "customer";
  const roleBtns = [["customer", t("مشتری (به او می‌فروشم)")], ["supplier", t("تأمین‌کننده (از او می‌خرم)")]].map(([val, label]) =>
    h("button", {
      type: "button",
      class: "seg-switch-btn" + (role === val ? " active" : ""),
      onclick: () => {
        role = val;
        roleBtns.forEach((b, i) => b.classList.toggle("active", (i === 0 ? "customer" : "supplier") === role));
      },
    }, label));
  const phoneInput = h("input", {
    type: "tel", inputmode: "tel", value: toFaDigits(party.phone), autocomplete: "off",
  });
  const idInput = h("input", { type: "text", value: toFaDigits(party.national_id), autocomplete: "off" });
  const addressInput = h("textarea", null, toFaDigits(party.address));
  const noteInput = h("textarea", null, toFaDigits(party.note));
  // Opening balance: what was owed BEFORE the app was used. Debtor = he owes us, creditor = we owe him.
  let obSign = party.opening_balance < 0 ? -1 : 1;
  const obInput = h("input", {
    type: "text", inputmode: "numeric", autocomplete: "off", placeholder: t("۰"),
    value: party.opening_balance !== 0 ? formatAmount(Math.abs(party.opening_balance)) : "",
  });
  const obWords = moneyWords(obInput);
  const obChips = [[1, t("بدهکار (او به من بدهکار است)")], [-1, t("بستانکار (من به او بدهکارم)")]].map(([sign, label]) =>
    h("button", {
      type: "button", class: "chip" + (sign === obSign ? " active" : ""),
      onclick: () => {
        obSign = sign;
        obChips.forEach((b, i) => b.classList.toggle("active", i === (sign === 1 ? 0 : 1)));
      },
    }, label));
  const msg = h("div", { class: "msg bad" });
  const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ذخیره"));

  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", null, t("نام (شخص یا شرکت)")), nameInput,
    h("label", null, t("نقش")),
    h("div", { class: "seg-switch", style: "margin-top:6px;margin-bottom:4px" }, ...roleBtns),
    h("label", null, t("تلفن")), phoneInput,
    h("label", null, t("کد ملی / شناسه ملی (اختیاری)")), idInput,
    h("label", null, t("آدرس (اختیاری)")), addressInput,
    h("label", null, t("توضیحات (اختیاری)")), noteInput,
    h("label", null, t("مانده اول دوره (") + currencyLabel() + t(") — اختیاری")), obInput, obWords,
    h("div", { class: "seg" }, obChips),
    h("div", { class: "hint" }, t("فقط اگر قبل از شروع کار با این برنامه، بین شما و این شخص بدهی یا طلبی بوده وارد کنید. خالی = صفر.")),
    saveButton,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ob = parseMoneyInput(obInput.value);
    if (Number.isNaN(ob)) {
      msg.className = "msg bad";
      msg.textContent = errorText("invalid_opening_balance");
      return;
    }
    const payload = {
      openingBalance: ob * obSign,
      name: nameInput.value,
      isCustomer: role === "customer",
      isSupplier: role === "supplier",
      phone: phoneInput.value,
      nationalId: idInput.value,
      address: addressInput.value,
      note: noteInput.value,
    };
    saveButton.disabled = true;
    msg.className = "msg ok";
    msg.textContent = t("لطفاً صبر کنید…");
    const res = isNew
      ? await api("/api/parties", "POST", payload)
      : await api("/api/parties/" + party.id, "PUT", payload);
    saveButton.disabled = false;
    if (!res.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(res.error);
      return;
    }
    toast("ذخیره شد");
    if (window.__ledgerAfterSave) window.__ledgerAfterSave("#/parties");
    else location.hash = "#/parties";
  });

  const parts = [h("h1", { class: "page-title" }, isNew ? t("شخص جدید") : t("ویرایش")), form];

  if (!isNew) {
    parts.push(h("a", { class: "btn btn-block", href: "#/accounts/" + party.id }, t("حساب و صورت‌حساب این شخص")));
    const archiveButton = h("button", {
      type: "button",
      class: "btn btn-block" + (party.active ? " btn-danger" : ""),
      onclick: async () => {
        archiveButton.disabled = true;
        const res = await api("/api/parties/" + party.id + "/active", "POST", { active: !party.active });
        if (!res.ok) {
          archiveButton.disabled = false;
          toast(errorText(res.error));
          return;
        }
        toast(party.active ? t("بایگانی شد") : t("بازگردانی شد"));
        location.hash = "#/parties";
      },
    }, party.active ? t("بایگانی") : t("بازگردانی"));
    parts.push(archiveButton);
    parts.push(h("p", { class: "note" },
      t("شخص هرگز پاک نمی‌شود تا فاکتورهای قبلی سالم بمانند. بایگانی‌شده‌ها در فاکتور جدید نشان داده نمی‌شوند.")));
  }
  parts.push(h("a", { class: "btn btn-block", href: "#/parties" }, t("بازگشت به لیست")));

  view.replaceChildren(...parts);
}
