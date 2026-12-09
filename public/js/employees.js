// public/js/employees.js
// Employees and payroll screens ("کارکنان و حقوق").

import { api } from "./api.js";
import { createDateField } from "./datepicker.js";
import { moneyWords } from "./money-hint.js";
import { METHOD_LABEL } from "./account-text.js";
import { JALALI_MONTHS, isoToJalali, isoToJalaliParts, todayIso } from "./jalali.js";
import { h, toFaDigits, formatMoney, formatAmount, formatQty, parseMoneyInput, parseQty, currencyLabel, errorText, toast, getAppDefaults, skeletonList, confirmModal } from "./util.js";

const CONTRACT_LABEL = { daily: "روزانه", monthly: "ماهانه ثابت" };

function currentJalaliYM() {
  const parts = isoToJalaliParts(todayIso());
  return parts ? { year: parts[0], month: parts[1] } : { year: 1405, month: 1 };
}

function monthName(m) {
  return JALALI_MONTHS[m - 1] || toFaDigits(m);
}

// ---------------------------------------------------------------------------
// Main screen: Monthly payroll overview (#/employees)
// ---------------------------------------------------------------------------
export function renderPayrollOverview(view) {
  const cur = currentJalaliYM();
  let year = cur.year;
  let month = cur.month;
  let showArchived = false;

  const yearOptions = [];
  for (let y = cur.year - 3; y <= cur.year + 1; y++) yearOptions.push(y);

  const monthBtns = JALALI_MONTHS.map((label, i) => {
    const mNum = i + 1;
    return h("button", {
      type: "button",
      class: "chip" + (mNum === month ? " active" : ""),
      onclick: () => {
        month = mNum;
        monthBtns.forEach((b, idx) => b.classList.toggle("active", idx + 1 === month));
        load();
      },
    }, label);
  });

  const yearBtns = yearOptions.map((y) =>
    h("button", {
      type: "button",
      class: "chip" + (y === year ? " active" : ""),
      onclick: () => {
        year = y;
        yearBtns.forEach((b, idx) => b.classList.toggle("active", yearOptions[idx] === year));
        load();
      },
    }, toFaDigits(y))
  );

  const archivedBox = h("input", {
    type: "checkbox",
    onchange: (e) => { showArchived = e.target.checked; load(); },
  });

  const summaryBox = h("div", { class: "totals" });
  const listBox = h("div", { class: "list" });

  view.replaceChildren(
    h("h1", { class: "page-title" }, "کارکنان و حقوق"),
    h("div", { class: "toolbar" },
      h("a", { class: "btn btn-primary btn-block", href: "#/employees/new" }, "+ کارمند جدید")),
    h("div", { class: "card" },
      h("div", { class: "h-carousel" }, ...monthBtns),
      h("div", { class: "h-carousel" }, ...yearBtns),
      summaryBox),
    h("label", { class: "check-row" }, archivedBox, "نمایش کارکنان بایگانی‌شده"),
    listBox
  );

  requestAnimationFrame(() => {
    monthBtns[month - 1]?.scrollIntoView({ inline: "center", block: "nearest" });
    const yIdx = yearOptions.indexOf(year);
    if (yIdx >= 0) yearBtns[yIdx]?.scrollIntoView({ inline: "center", block: "nearest" });
  });

  async function load() {
    listBox.replaceChildren(...skeletonList(5));
    const res = await api("/api/payroll?year=" + year + "&month=" + month);
    if (!res.ok) {
      listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }
    const t = res.totals;
    summaryBox.replaceChildren(
      h("div", { class: "tline" }, h("span", null, "جمع حقوق این ماه"), h("span", null, formatMoney(t.due))),
      h("div", { class: "tline" }, h("span", null, "پرداخت‌شده این ماه"), h("span", null, formatMoney(t.paid))),
      h("div", { class: "tline" }, h("span", null, "مانده پرداختی این ماه"), h("span", null, formatMoney(t.remaining))),
      h("div", { class: "tline grand" }, h("span", null, "جمع کل مانده پرداختی (همه ماه‌ها)"), h("span", null, formatMoney(t.all_remaining)))
    );

    const rows = showArchived ? res.rows : res.rows.filter((r) => r.active || r.has_entry || r.paid > 0);
    if (rows.length === 0) {
      listBox.replaceChildren(
        h("div", { class: "empty" }, "هنوز کارمندی ثبت نشده است. با «+ کارمند جدید» شروع کنید.")
      );
      return;
    }

    listBox.replaceChildren(
      ...rows.map((r) => {
        const sub = [CONTRACT_LABEL[r.contract_type]];
        if (r.has_entry) sub.push("حقوق ماه: " + formatMoney(r.amount_due));
        else sub.push("حقوق ماه ثبت نشده");
        if (r.paid > 0) sub.push("پرداختی: " + formatMoney(r.paid));

        const bal = r.total_remaining;
        return h("div", { class: "card" + (r.active ? "" : " item-off"), style: "padding:12px 14px; margin-bottom:8px" },
          h("div", { style: "display:flex; justify-content:space-between; align-items:flex-start; gap:10px; margin-bottom:10px" },
            h("a", { href: "#/employees/" + r.employee_id, style: "flex:1" },
              h("div", { class: "item-title" }, toFaDigits(r.name), !r.active ? h("span", { class: "badge", style: "margin-right:6px" }, "بایگانی") : null),
              h("div", { class: "item-sub" }, sub.join(" · "))),
            h("div", { class: "item-side" },
              bal !== 0
                ? h("span", { class: bal > 0 ? "bal-debtor" : "bal-creditor" },
                    formatMoney(Math.abs(bal)), bal > 0 ? " مانده کل" : " اضافه")
                : (r.has_entry ? h("span", { class: "badge paid" }, "تسویه") : null))
          ),
          h("div", { class: "btn-row" },
            h("a", {
              class: "btn btn-small" + (r.has_entry ? "" : " btn-primary"),
              href: "#/payroll/" + r.employee_id + "/" + year + "/" + month + "/work",
            }, r.has_entry ? "ویرایش حقوق" : "ثبت حقوق"),
            r.has_entry && r.active
              ? h("a", {
                  class: "btn btn-small btn-primary",
                  href: "#/payroll/" + r.employee_id + "/" + year + "/" + month + "/pay",
                }, "ثبت پرداخت")
              : null
          )
        );
      })
    );
  }

  load();
}

// ---------------------------------------------------------------------------
// Employee info & stats (#/employees/:id)
// ---------------------------------------------------------------------------
export async function renderEmployeeDetail(view, id) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const res = await api("/api/employees/" + Number(id));
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت")
    );
    return;
  }

  const emp = res.employee;
  const months = res.months || [];
  let totalDue = 0;
  let totalPaid = 0;
  for (const m of months) {
    totalDue += m.amount_due || 0;
    totalPaid += m.paid || 0;
  }
  const totalRem = totalDue - totalPaid;

  const archiveBtn = h("button", {
    type: "button",
    class: "btn btn-block" + (emp.active ? " btn-danger" : ""),
    onclick: async () => {
      archiveBtn.disabled = true;
      const r = await api("/api/employees/" + emp.id + "/active", "POST", { active: !emp.active });
      if (!r.ok) { archiveBtn.disabled = false; toast(errorText(r.error)); return; }
      toast(emp.active ? "کارمند بایگانی شد" : "کارمند بازگردانی شد");
      renderEmployeeDetail(view, emp.id);
    },
  }, emp.active ? "بایگانی کارمند" : "بازگردانی کارمند");

  view.replaceChildren(
    h("div", { class: "card" },
      h("div", { style: "display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px" },
        h("h1", { class: "page-title", style: "margin:0" }, toFaDigits(emp.name)),
        !emp.active ? h("span", { class: "badge" }, "بایگانی") : null),
      h("div", { class: "totals" },
        emp.phone ? h("div", { class: "tline" }, h("span", null, "شماره تماس"), h("span", null, toFaDigits(emp.phone))) : null,
        h("div", { class: "tline" }, h("span", null, "نوع قرارداد"), h("span", null, CONTRACT_LABEL[emp.contract_type])),
        h("div", { class: "tline" }, h("span", null, emp.contract_type === "daily" ? "دستمزد روزانه" : "حقوق ثابت ماهانه"), h("span", null, formatMoney(emp.base_rate))),
        h("div", { class: "tline" }, h("span", null, "نرخ اضافه‌کاری (ساعتی)"), h("span", null, formatMoney(emp.overtime_rate))),
        emp.monthly_bonus > 0 ? h("div", { class: "tline" }, h("span", null, "مزایای ماهانه"), h("span", null, formatMoney(emp.monthly_bonus))) : null,
        h("div", { class: "tline" }, h("span", null, "جمع کل حقوق ثبت‌شده"), h("span", null, formatMoney(totalDue))),
        h("div", { class: "tline" }, h("span", null, "جمع کل پرداخت‌شده"), h("span", null, formatMoney(totalPaid))),
        h("div", { class: "tline grand" },
          h("span", null, totalRem >= 0 ? "مانده پرداختی کل" : "اضافه‌پرداخت کل"),
          h("span", null, formatMoney(Math.abs(totalRem))))
      ),
      emp.note ? h("p", { class: "note", style: "margin-top:8px" }, toFaDigits(emp.note)) : null,
      h("a", { class: "btn btn-primary btn-block", style: "margin-top:12px", href: "#/employees/" + emp.id + "/edit" }, "ویرایش قرارداد و مشخصات")
    ),
    h("div", { class: "card" },
      h("h2", { class: "section-title" }, "خلاصه ماه‌های ثبت‌شده"),
      months.length === 0
        ? h("div", { class: "hint" }, "هنوز کارکرد یا پرداختی ثبت نشده است.")
        : h("div", null, ...months.map((m) =>
            h("div", { class: "history-row" },
              h("div", null,
                h("div", { class: "item-title" }, monthName(m.jalali_month) + " " + toFaDigits(m.jalali_year)),
                h("div", { class: "item-sub" }, "حقوق: " + formatMoney(m.amount_due) + " · پرداختی: " + formatMoney(m.paid))),
              h("div", { style: "display:flex; gap:6px; align-items:center" },
                h("a", { class: "btn btn-small", href: "#/payroll/" + emp.id + "/" + m.jalali_year + "/" + m.jalali_month + "/work" }, "حقوق"),
                h("a", { class: "btn btn-small", href: "#/payroll/" + emp.id + "/" + m.jalali_year + "/" + m.jalali_month + "/pay" }, "پرداخت"))
            )
          ))
    ),
    archiveBtn,
    h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت")
  );
}

// ---------------------------------------------------------------------------
// Employee create / edit form (#/employees/new, #/employees/:id/edit)
// ---------------------------------------------------------------------------
export async function renderEmployeeForm(view, idText) {
  const isNew = idText === "new";
  let employee = {
    name: "", phone: "", contract_type: "daily", base_rate: 0, overtime_rate: 0, monthly_bonus: 0, note: "", active: 1,
  };

  if (!isNew) {
    view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
    const res = await api("/api/employees/" + Number(idText));
    if (!res.ok) {
      view.replaceChildren(
        h("div", { class: "empty" }, errorText(res.error)),
        h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت")
      );
      return;
    }
    employee = res.employee;
  }

  const nameInput = h("input", { type: "text", value: toFaDigits(employee.name), autocomplete: "off" });
  const phoneInput = h("input", { type: "tel", inputmode: "tel", value: toFaDigits(employee.phone), autocomplete: "off" });
  const contractSelect = h("select", { value: employee.contract_type },
    h("option", { value: "daily" }, "روزانه (بر اساس روزهای کارکرد)"),
    h("option", { value: "monthly" }, "ماهانه ثابت"));
  const baseLabel = h("label", null, "");
  const baseRateInput = h("input", {
    type: "text", inputmode: "numeric",
    value: employee.base_rate ? formatAmount(employee.base_rate) : "",
    placeholder: "۰",
  });
  const baseWords = moneyWords(baseRateInput);
  const overtimeRateInput = h("input", {
    type: "text", inputmode: "numeric",
    value: employee.overtime_rate ? formatAmount(employee.overtime_rate) : "",
    placeholder: "۰",
  });
  const overtimeWords = moneyWords(overtimeRateInput);
  const bonusInput = h("input", {
    type: "text", inputmode: "numeric",
    value: employee.monthly_bonus ? formatAmount(employee.monthly_bonus) : "",
    placeholder: "۰",
  });
  const bonusWords = moneyWords(bonusInput);
  const noteInput = h("textarea", null, toFaDigits(employee.note));
  const msg = h("div", { class: "msg bad" });
  const saveBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ذخیره");

  function syncBaseLabel() {
    baseLabel.textContent = (contractSelect.value === "daily" ? "دستمزد هر روز (" : "حقوق ثابت ماهانه (") + currencyLabel() + ")";
  }
  contractSelect.onchange = syncBaseLabel;
  syncBaseLabel();

  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", null, "نام و نام خانوادگی"), nameInput,
    h("label", null, "شماره تماس (اختیاری)"), phoneInput,
    h("label", null, "نوع قرارداد"), contractSelect,
    baseLabel, baseRateInput, baseWords,
    h("label", null, "نرخ هر ساعت اضافه‌کاری (" + currencyLabel() + ")"), overtimeRateInput, overtimeWords,
    h("label", null, "مزایای ماهانه (" + currencyLabel() + " — اختیاری)"), bonusInput, bonusWords,
    h("div", { class: "hint" }, "مزایا در هر دو نوع قرارداد (روزانه و ماهانه) به‌صورت ماهانه به حقوق اضافه می‌شود."),
    h("label", null, "توضیحات (اختیاری)"), noteInput,
    saveBtn,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const baseRate = parseMoneyInput(baseRateInput.value);
    const overtimeRate = parseMoneyInput(overtimeRateInput.value);
    const monthlyBonus = parseMoneyInput(bonusInput.value);
    if (Number.isNaN(baseRate) || Number.isNaN(overtimeRate) || Number.isNaN(monthlyBonus)) {
      msg.textContent = errorText("invalid_price");
      return;
    }
    saveBtn.disabled = true;
    msg.className = "msg ok";
    msg.textContent = "لطفاً صبر کنید…";
    const payload = {
      name: nameInput.value,
      phone: phoneInput.value,
      contractType: contractSelect.value,
      baseRate,
      overtimeRate,
      monthlyBonus,
      note: noteInput.value,
    };
    const res = isNew
      ? await api("/api/employees", "POST", payload)
      : await api("/api/employees/" + employee.id, "PUT", payload);
    saveBtn.disabled = false;
    if (!res.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(res.error);
      return;
    }
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("ذخیره شد");
    location.hash = isNew ? "#/employees" : "#/employees/" + employee.id;
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, isNew ? "کارمند جدید" : "ویرایش قرارداد و مشخصات"),
    form,
    h("a", { class: "btn btn-block", href: isNew ? "#/employees" : "#/employees/" + employee.id }, "بازگشت")
  );
}

// ---------------------------------------------------------------------------
// Screen 1: Work & salary entry (#/payroll/:employeeId/:year/:month/work)
// ---------------------------------------------------------------------------
export async function renderEmployeeWork(view, employeeId, year, month) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const res = await api("/api/payroll/month?employeeId=" + employeeId + "&year=" + year + "&month=" + month);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت")
    );
    return;
  }

  const emp = res.employee;
  const entry = res.entry;
  const totals = res.totals;

  const isDaily = emp.contract_type === "daily";
  const daysInput = h("input", {
    type: "text", inputmode: "decimal",
    value: entry ? formatQty(entry.days_worked_milli) : "۰",
    placeholder: "۰",
  });
  const overtimeInput = h("input", {
    type: "text", inputmode: "decimal",
    value: entry ? formatQty(entry.overtime_hours_milli) : "۰",
    placeholder: "۰",
  });
  const prodInput = h("input", {
    type: "text", inputmode: "decimal",
    value: entry && entry.production_count_milli ? formatQty(entry.production_count_milli) : "۰",
    placeholder: "۰",
  });
  const noteInput = h("input", {
    type: "text",
    value: entry ? toFaDigits(entry.note) : "",
    placeholder: "توضیحات کارکرد (اختیاری)",
  });

  const duePreview = h("div", { class: "totals" });
  const bonus = emp.monthly_bonus || 0;
  function updateDuePreview() {
    const d = isDaily ? parseQty(daysInput.value) : 0;
    const o = parseQty(overtimeInput.value);
    if ((isDaily && Number.isNaN(d)) || Number.isNaN(o)) {
      duePreview.replaceChildren(h("div", { class: "hint" }, "مقادیر عددی معتبر وارد کنید."));
      return;
    }
    const basePay = isDaily ? Math.round((d * emp.base_rate) / 1000) : emp.base_rate;
    const otPay = Math.round((o * emp.overtime_rate) / 1000);
    duePreview.replaceChildren(
      h("div", { class: "tline" }, h("span", null, isDaily ? "حقوق روزهای کارکرد" : "حقوق ثابت ماهانه"), h("span", null, formatMoney(basePay))),
      h("div", { class: "tline" }, h("span", null, "مبلغ اضافه‌کاری"), h("span", null, formatMoney(otPay))),
      bonus > 0 ? h("div", { class: "tline" }, h("span", null, "مزایای ماهانه"), h("span", null, formatMoney(bonus))) : null,
      h("div", { class: "tline grand" }, h("span", null, "جمع حقوق محاسبه‌شده"), h("span", null, formatMoney(basePay + otPay + bonus)))
    );
  }
  daysInput.oninput = updateDuePreview;
  overtimeInput.oninput = updateDuePreview;
  updateDuePreview();

  const monthMsg = h("div", { class: "msg bad" });
  const saveMonthBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ذخیره کارکرد و حقوق ماه");
  const monthForm = h("form", { class: "card", autocomplete: "off" },
    h("h2", { class: "section-title" }, "کارکرد " + monthName(month) + " " + toFaDigits(year)),
    isDaily ? h("div", null, h("label", null, "تعداد روز کارکرد"), daysInput) : null,
    h("label", null, "ساعت اضافه‌کاری"), overtimeInput,
    h("label", null, "تعداد تولید / کارکرد (اختیاری — برای آمار بازدهی)"), prodInput,
    h("label", null, "توضیحات"), noteInput,
    duePreview,
    saveMonthBtn,
    monthMsg
  );

  monthForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = isDaily ? parseQty(daysInput.value) : 0;
    const o = parseQty(overtimeInput.value);
    const pr = parseQty(prodInput.value);
    if ((isDaily && Number.isNaN(d)) || Number.isNaN(o) || Number.isNaN(pr)) {
      monthMsg.textContent = errorText("invalid_qty");
      return;
    }
    saveMonthBtn.disabled = true;
    const r = await api("/api/payroll/month", "PUT", {
      employeeId: emp.id, year, month,
      daysWorkedMilli: d, overtimeHoursMilli: o, productionCountMilli: pr, note: noteInput.value,
    });
    saveMonthBtn.disabled = false;
    if (!r.ok) {
      monthMsg.textContent = errorText(r.error);
      return;
    }
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("حقوق ماه ذخیره شد");
    renderEmployeeWork(view, employeeId, year, month);
  });

  view.replaceChildren(
    h("div", { class: "card" },
      h("div", { class: "kv" },
        h("h1", { class: "page-title", style: "margin:0" }, toFaDigits(emp.name)),
        h("a", { class: "link", href: "#/employees/" + emp.id }, "اطلاعات کارمند")),
      h("div", { class: "item-sub" },
        CONTRACT_LABEL[emp.contract_type] + " · پایه: " + formatMoney(emp.base_rate) +
        " · اضافه‌کاری: " + formatMoney(emp.overtime_rate) + "/ساعت" +
        (bonus > 0 ? " · مزایا: " + formatMoney(bonus) : "")),
      entry ? h("div", { class: "totals" },
        h("div", { class: "tline" }, h("span", null, "حقوق ثبت‌شده ماه"), h("span", null, formatMoney(totals.due))),
        h("div", { class: "tline" }, h("span", null, "پرداخت‌شده ماه"), h("span", null, formatMoney(totals.paid))),
        h("div", { class: "tline grand" },
          h("span", null, totals.remaining >= 0 ? "مانده پرداختی این ماه" : "اضافه‌پرداخت این ماه"),
          h("span", null, formatMoney(Math.abs(totals.remaining))))) : null
    ),
    monthForm,
    entry && emp.active
      ? h("a", { class: "btn btn-block", href: "#/payroll/" + emp.id + "/" + year + "/" + month + "/pay" }, "رفتن به ثبت پرداخت حقوق")
      : null,
    h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت به کارکنان و حقوق")
  );
}

// ---------------------------------------------------------------------------
// Screen 2: Salary payments (#/payroll/:employeeId/:year/:month/pay)
// ---------------------------------------------------------------------------
export async function renderEmployeePay(view, employeeId, year, month) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const res = await api("/api/payroll/month?employeeId=" + employeeId + "&year=" + year + "&month=" + month);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت")
    );
    return;
  }

  const emp = res.employee;
  const entry = res.entry;
  const payments = res.payments || [];
  const totals = res.totals;

  if (!entry) {
    view.replaceChildren(
      h("div", { class: "card" },
        h("h1", { class: "page-title" }, toFaDigits(emp.name)),
        h("p", { class: "note" }, "ابتدا باید حقوق این ماه ثبت شود تا بتوانید پرداخت ثبت کنید."),
        h("a", { class: "btn btn-primary btn-block", href: "#/payroll/" + emp.id + "/" + year + "/" + month + "/work" }, "ثبت حقوق ماه")),
      h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت")
    );
    return;
  }

  const payAmountInput = h("input", {
    type: "text", inputmode: "numeric",
    value: totals.remaining > 0 ? formatAmount(totals.remaining) : "",
    placeholder: "۰",
  });
  const payWords = moneyWords(payAmountInput);
  const methodSelect = h("select", { value: getAppDefaults().default_payment_method || "cash" },
    h("option", { value: "cash" }, METHOD_LABEL.cash),
    h("option", { value: "card" }, METHOD_LABEL.card),
    h("option", { value: "other" }, METHOD_LABEL.other));
  const payDateField = createDateField(todayIso());
  const payNoteInput = h("input", { type: "text", placeholder: "مثلاً: مساعده / تسویه ماه" });
  const payMsg = h("div", { class: "msg bad" });
  const payBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ثبت پرداخت");

  const payForm = h("form", { class: "card", autocomplete: "off" },
    h("h2", { class: "section-title" }, "ثبت پرداخت — " + monthName(month) + " " + toFaDigits(year)),
    h("label", null, "مبلغ (" + currencyLabel() + ")"), payAmountInput, payWords,
    h("label", null, "روش پرداخت"), methodSelect,
    h("label", null, "تاریخ پرداخت"), payDateField.el,
    h("label", null, "توضیحات (اختیاری)"), payNoteInput,
    payBtn,
    payMsg
  );

  payForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = parseMoneyInput(payAmountInput.value);
    if (Number.isNaN(amount) || amount <= 0) {
      payMsg.textContent = errorText("invalid_amount");
      return;
    }
    const date = payDateField.getIso();
    if (!date) {
      payMsg.textContent = errorText("invalid_date");
      return;
    }
    payBtn.disabled = true;
    const r = await api("/api/payroll/payments", "POST", {
      employeeId: emp.id, year, month, amount, method: methodSelect.value, date, note: payNoteInput.value,
    });
    payBtn.disabled = false;
    if (!r.ok) {
      payMsg.textContent = errorText(r.error);
      return;
    }
    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
    toast("پرداخت ثبت شد");
    renderEmployeePay(view, employeeId, year, month);
  });

  const payListCard = h("div", { class: "card" },
    h("h2", { class: "section-title" }, "پرداخت‌های این ماه"),
    payments.length === 0
      ? h("div", { class: "hint" }, "هنوز پرداختی برای این ماه ثبت نشده است.")
      : h("div", null, ...payments.map((p) =>
          h("div", { class: "history-row" + (p.status === "void" ? " item-off" : "") },
            h("div", null,
              h("div", { class: "item-title" }, formatMoney(p.amount) + " (" + (METHOD_LABEL[p.method] || p.method) + ")"),
              h("div", { class: "item-sub" },
                toFaDigits(isoToJalali(p.payment_date)) + (p.note ? " · " + toFaDigits(p.note) : ""))),
            p.status === "void"
              ? h("span", { class: "badge void" }, "باطل")
              : h("button", {
                  type: "button", class: "btn btn-danger btn-small",
                  onclick: async () => {
                    if (!(await confirmModal("این پرداخت باطل شود؟"))) return;
                    const v = await api("/api/payroll/payments/" + p.id + "/void", "POST", {});
                    if (!v.ok) { toast(errorText(v.error)); return; }
                    view.dispatchEvent(new CustomEvent("ledger:clean", { bubbles: true }));
                    toast("پرداخت باطل شد");
                    renderEmployeePay(view, employeeId, year, month);
                  },
                }, "ابطال")
          )
        ))
  );

  view.replaceChildren(
    h("div", { class: "card" },
      h("div", { class: "kv" },
        h("h1", { class: "page-title", style: "margin:0" }, toFaDigits(emp.name)),
        h("a", { class: "link", href: "#/payroll/" + emp.id + "/" + year + "/" + month + "/work" }, "ویرایش حقوق")),
      h("div", { class: "totals" },
        h("div", { class: "tline" }, h("span", null, "حقوق ثبت‌شده ماه"), h("span", null, formatMoney(totals.due))),
        h("div", { class: "tline" }, h("span", null, "جمع پرداخت‌شده ماه"), h("span", null, formatMoney(totals.paid))),
        h("div", { class: "tline" },
          h("span", null, totals.remaining >= 0 ? "مانده پرداختی این ماه" : "اضافه‌پرداخت این ماه"),
          h("span", null, formatMoney(Math.abs(totals.remaining)))),
        h("div", { class: "tline grand" },
          h("span", null, totals.total_remaining >= 0 ? "جمع کل مانده پرداختی (همه ماه‌ها)" : "جمع کل اضافه‌پرداخت (مساعده)"),
          h("span", null, formatMoney(Math.abs(totals.total_remaining)))))
    ),
    emp.active ? payForm : null,
    payListCard,
    h("a", { class: "btn btn-block", href: "#/employees" }, "بازگشت به کارکنان و حقوق")
  );
}
