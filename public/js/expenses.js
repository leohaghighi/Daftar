// public/js/expenses.js
// General workshop expenses: list, new expense form, and detail (void-only).

import { api } from "./api.js";
import { h, toFaDigits, jalaliText, formatMoney, parseMoneyInput, currencyLabel, errorText, toast, getAppDefaults, skeletonList, t, confirmModal } from "./util.js";
import { JALALI_MONTHS, isoToJalali, isoToJalaliParts, todayIso } from "./jalali.js";
import { createDateField } from "./datepicker.js";
import { moneyWords } from "./money-hint.js";

const CAT_LABELS = {
  general: t("متفرقه"),
  rent: t("اجاره"),
  utilities: t("آب، برق، گاز و تلفن"),
  shipping: t("حمل‌ونقل و پست"),
  packaging: t("بسته‌بندی"),
  repairs: t("تعمیرات و نگهداری"),
  tools: t("ابزارآلات"),
  consumables: t("مواد مصرفی"),
};

const METHOD_LABELS = {
  cash: t("نقد"),
  card: t("کارت‌به‌کارت"),
  other: t("سایر"),
};


export function renderExpenseList(view) {
  const listBox = h("div", { class: "list" });
  const totalBox = h("div", { class: "totals" });
  let allExpenses = [];
  let hasMore = false;
  let loadingMore = false;
  const filters = { category: "", year: "", month: "", status: "active" };

  const catSelect = h("select", {
    value: "",
    onchange: (e) => { filters.category = e.target.value; applyFilters(); },
  },
    h("option", { value: "" }, t("همه دسته‌ها")),
    ...Object.entries(CAT_LABELS).map(([k, v]) => h("option", { value: k }, v))
  );

  const statusSelect = h("select", {
    value: "active",
    onchange: (e) => { filters.status = e.target.value; applyFilters(); },
  },
    h("option", { value: "active" }, t("فقط فعال")),
    h("option", { value: "all" }, t("همه (با باطل‌شده)")),
    h("option", { value: "void" }, t("فقط باطل‌شده"))
  );

  const yearSelect = h("select", {
    value: "",
    onchange: (e) => { filters.year = e.target.value; applyFilters(); },
  }, h("option", { value: "" }, t("همه سال‌ها")));

  const monthSelect = h("select", {
    value: "",
    onchange: (e) => { filters.month = e.target.value; applyFilters(); },
  },
    h("option", { value: "" }, t("همه ماه‌ها")),
    ...JALALI_MONTHS.map((name, i) => h("option", { value: String(i + 1) }, name))
  );

  view.replaceChildren(
    h("h1", { class: "page-title" }, t("هزینه‌های عمومی")),
    h("div", { class: "toolbar" },
      h("a", { class: "btn btn-primary btn-block", href: "#/expenses/new" }, t("+ ثبت هزینه جدید"))),
    totalBox,
    h("div", { class: "card", style: "padding:12px" },
      h("div", { class: "row" },
        h("div", null, h("label", null, t("دسته‌بندی")), catSelect),
        h("div", null, h("label", null, t("وضعیت")), statusSelect)),
      h("div", { class: "row" },
        h("div", null, h("label", null, t("سال")), yearSelect),
        h("div", null, h("label", null, t("ماه")), monthSelect))
    ),
    listBox
  );

  function applyFilters() {
    const shown = allExpenses.filter((e) => {
      if (filters.status !== "all" && e.status !== filters.status) return false;
      if (filters.category && e.category !== filters.category) return false;
      if (filters.year || filters.month) {
        const jp = isoToJalaliParts(e.expense_date);
        if (!jp) return false;
        if (filters.year && String(jp[0]) !== filters.year) return false;
        if (filters.month && String(jp[1]) !== filters.month) return false;
      }
      return true;
    });

    const activeSum = shown.filter((e) => e.status === "active").reduce((s, e) => s + e.amount, 0);
    totalBox.replaceChildren(
      h("div", { class: "tline" }, h("span", null, t("جمع هزینه‌های فیلترشده")), h("span", null, formatMoney(activeSum)))
    );

    if (shown.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, t("هزینه‌ای با این مشخصات پیدا نشد.")));
      return;
    }

    const nodes = shown.map((e) =>
      h("a", { class: "item" + (e.status === "void" ? " item-off" : ""), href: "#/expenses/" + e.id },
        h("div", null,
          h("div", { class: "item-title" }, toFaDigits(e.title)),
          h("div", { class: "item-sub" },
            (CAT_LABELS[e.category] || e.category) + " · " + jalaliText(e.expense_date) + " · " + (METHOD_LABELS[e.method] || e.method))),
        h("div", { class: "item-side" },
          h("div", { class: "item-title" }, formatMoney(e.amount)),
          e.status === "void" ? h("span", { class: "badge void" }, t("باطل")) : null)
      )
    );
    if (hasMore) {
      nodes.push(
        h("button", {
          type: "button",
          class: "btn btn-block",
          style: "margin-top:8px",
          disabled: loadingMore,
          onclick: () => loadExpenses(false),
        }, loadingMore ? t("در حال دریافت…") : t("نمایش بیشتر"))
      );
    }
    listBox.replaceChildren(...nodes);
  }

  async function loadExpenses(reset) {
    if (loadingMore) return;
    if (reset) {
      allExpenses = [];
      hasMore = false;
      listBox.replaceChildren(...skeletonList(5));
    } else {
      loadingMore = true;
      applyFilters();
    }
    const res = await api("/api/expenses?status=all&limit=100&offset=" + allExpenses.length);
    loadingMore = false;
    if (!res.ok) {
      if (reset) listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      else toast(errorText(res.error));
      return;
    }
    allExpenses = reset ? res.expenses : allExpenses.concat(res.expenses);
    hasMore = !!res.hasMore;
    const years = new Set();
    for (const e of allExpenses) {
      const jp = isoToJalaliParts(e.expense_date);
      if (jp) years.add(jp[0]);
    }
    const prevYear = yearSelect.value;
    yearSelect.replaceChildren(
      h("option", { value: "" }, t("همه سال‌ها")),
      ...Array.from(years).sort((a, b) => b - a).map((y) => h("option", { value: String(y) }, toFaDigits(y)))
    );
    yearSelect.value = prevYear;
    applyFilters();
  }

  loadExpenses(true);
}

export function renderExpenseForm(view) {
  const defaults = getAppDefaults();
  const titleInput = h("input", { type: "text", placeholder: t("مثلاً: اجاره کارگاه، هزینه پست، خرید کارتن"), autocomplete: "off" });
  const catSelect = h("select", { value: "general" },
    ...Object.entries(CAT_LABELS).map(([k, v]) => h("option", { value: k }, v))
  );
  const amountInput = h("input", { type: "text", inputmode: "numeric", placeholder: t("۰"), autocomplete: "off" });
  const amountHint = moneyWords(amountInput);
  const dateField = createDateField(todayIso());
  const methodSelect = h("select", { value: defaults.default_payment_method || "cash" },
    ...Object.entries(METHOD_LABELS).map(([k, v]) => h("option", { value: k }, v))
  );
  const noteInput = h("textarea", { placeholder: t("توضیحات (اختیاری)…") });
  const msg = h("div", { class: "msg bad" });
  const submitBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ثبت هزینه"));

  const form = h("form", { class: "card", autocomplete: "off" },
    h("h1", { class: "page-title" }, t("ثبت هزینه جدید")),
    h("label", null, t("عنوان هزینه")), titleInput,
    h("label", null, t("دسته‌بندی")), catSelect,
    h("label", null, t("مبلغ (") + currencyLabel() + ")"), amountInput, amountHint,
    h("div", { class: "row" },
      h("div", null, h("label", null, t("تاریخ")), dateField.el),
      h("div", null, h("label", null, t("روش پرداخت")), methodSelect)),
    h("label", null, t("توضیحات")), noteInput,
    submitBtn,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    const title = titleInput.value.trim();
    const amount = parseMoneyInput(amountInput.value);
    const date = dateField.getIso();
    if (!title) { msg.textContent = t("عنوان هزینه را وارد کنید."); return; }
    if (Number.isNaN(amount) || amount <= 0) { msg.textContent = t("مبلغ معتبر وارد کنید."); return; }
    if (!date) { msg.textContent = t("تاریخ را انتخاب کنید."); return; }

    submitBtn.disabled = true;
    const res = await api("/api/expenses", "POST", {
      title,
      category: catSelect.value,
      amount,
      date,
      method: methodSelect.value,
      note: noteInput.value.trim(),
    });
    submitBtn.disabled = false;
    if (!res.ok) {
      msg.textContent = errorText(res.error);
      return;
    }
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("هزینه ثبت شد");
    location.hash = "#/expenses";
  });

  view.replaceChildren(form);
}

export async function renderExpenseDetail(view, id) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const res = await api("/api/expenses/" + id);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/expenses" }, t("بازگشت"))
    );
    return;
  }
  const exp = res.expense;
  const isVoid = exp.status === "void";

  const editBox = h("div", { hidden: true });
  const editToggleBtn = !isVoid ? h("button", {
    type: "button",
    class: "btn btn-block",
    onclick: () => {
      editBox.hidden = !editBox.hidden;
    },
  }, t("ویرایش نام و توضیحات")) : null;

  if (!isVoid) {
    const eTitle = h("input", { type: "text", value: toFaDigits(exp.title), autocomplete: "off" });
    const eCat = h("select", { value: exp.category },
      Object.entries(CAT_LABELS).map(([k, l]) => h("option", { value: k }, l)));
    const eNote = h("textarea", null, toFaDigits(exp.note || ""));
    const eMsg = h("div", { class: "msg bad" });
    const eSave = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ذخیره تغییرات"));
    const eForm = h("form", { class: "card", autocomplete: "off" },
      h("h2", { class: "section-title" }, t("ویرایش اطلاعات هزینه")),
      h("label", null, t("عنوان")), eTitle,
      h("label", null, t("دسته‌بندی")), eCat,
      h("label", null, t("توضیحات")), eNote,
      eSave, eMsg);
    eForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      eSave.disabled = true;
      eMsg.className = "msg ok";
      eMsg.textContent = t("لطفاً صبر کنید…");
      const r = await api("/api/expenses/" + id, "PUT", {
        title: eTitle.value,
        category: eCat.value,
        note: eNote.value,
      });
      eSave.disabled = false;
      if (!r.ok) { eMsg.className = "msg bad"; eMsg.textContent = errorText(r.error); return; }
      toast("تغییرات ذخیره شد");
      renderExpenseDetail(view, id);
    });
    editBox.replaceChildren(eForm);
  }

  const voidBtn = !isVoid ? h("button", {
    type: "button",
    class: "btn btn-danger btn-block",
    onclick: async () => {
      if (!(await confirmModal(t("این هزینه باطل شود؟")))) return;
      voidBtn.disabled = true;
      const r = await api("/api/expenses/" + id + "/void", "POST", {});
      if (!r.ok) {
        voidBtn.disabled = false;
        toast(errorText(r.error));
        return;
      }
      toast("هزینه باطل شد");
      renderExpenseDetail(view, id);
    },
  }, t("ابطال هزینه")) : null;

  view.replaceChildren(
    h("div", { class: "card" },
      h("h1", { class: "page-title" }, toFaDigits(exp.title)),
      isVoid ? h("div", { class: "badge void", style: "margin-bottom:10px" }, t("باطل‌شده")) : null,
      h("div", { class: "totals" },
        h("div", { class: "tline" }, h("span", null, t("مبلغ")), h("span", null, formatMoney(exp.amount))),
        h("div", { class: "tline" }, h("span", null, t("دسته‌بندی")), h("span", null, CAT_LABELS[exp.category] || exp.category)),
        h("div", { class: "tline" }, h("span", null, t("تاریخ")), h("span", null, jalaliText(exp.expense_date))),
        h("div", { class: "tline" }, h("span", null, t("روش پرداخت")), h("span", null, METHOD_LABELS[exp.method] || exp.method))
      ),
      exp.note ? h("p", { class: "note", style: "margin-top:10px" }, toFaDigits(exp.note)) : null
    ),
    editToggleBtn,
    editBox,
    voidBtn,
    h("a", { class: "btn btn-block", href: "#/expenses" }, t("بازگشت به فهرست هزینه‌ها"))
  );
}
