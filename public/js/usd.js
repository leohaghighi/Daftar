// public/js/usd.js
// Free-market USD rate screen (#/usd): newest rate, refresh button, manual entry, recent history.

import { api } from "./api.js";
import { createDateField } from "./datepicker.js";
import { moneyWords } from "./money-hint.js";
import { isoToJalali, todayIso } from "./jalali.js";
import { h, toFaDigits, formatMoney, currencyLabel, parseMoneyInput, errorText, toast } from "./util.js";

const SOURCE_LABEL = { archive: "خودکار", manual: "دستی" };

export async function renderUsd(view) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const res = await api("/api/usd");
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/more" }, "بازگشت")
    );
    return;
  }
  draw(view, res);
}

function draw(view, data) {
  const latest = data.latest;

  const refreshBtn = h("button", {
    type: "button",
    class: "btn btn-block",
    onclick: async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "در حال دریافت…";
      const r = await api("/api/usd/sync", "POST", {});
      if (!r.ok) {
        refreshBtn.disabled = false;
        refreshBtn.textContent = "به‌روزرسانی الان";
        toast(errorText(r.error));
        return;
      }
      toast("نرخ‌ها به‌روز شد");
      draw(view, r);
    },
  }, "به‌روزرسانی الان");

  const dateField = createDateField(todayIso());
  const rateInput = h("input", { type: "text", inputmode: "numeric", placeholder: "۰", autocomplete: "off" });
  const rateHint = moneyWords(rateInput);
  const msg = h("div", { class: "msg bad" });
  const saveBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ثبت دستی");
  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", null, "ثبت دستی نرخ (فقط اگر دریافت خودکار کار نکرد)"),
    h("div", { class: "row" },
      h("div", null, h("label", null, "تاریخ"), dateField.el),
      h("div", null, h("label", null, "نرخ هر دلار (" + currencyLabel() + ")"), rateInput, rateHint)),
    saveBtn,
    msg
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    const rate = parseMoneyInput(rateInput.value);
    const date = dateField.getIso();
    if (Number.isNaN(rate) || rate <= 0) { msg.textContent = errorText("invalid_rate"); return; }
    if (!date) { msg.textContent = errorText("invalid_date"); return; }
    saveBtn.disabled = true;
    const r = await api("/api/usd/manual", "POST", { date, rate });
    saveBtn.disabled = false;
    if (!r.ok) { msg.textContent = errorText(r.error); return; }
    toast("نرخ ثبت شد");
    draw(view, r);
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, "نرخ دلار آزاد"),
    h("div", { class: "card" },
      latest
        ? h("div", null,
            h("div", { class: "page-title" }, formatMoney(latest.rate)),
            h("div", { class: "hint" },
              "نرخ هر دلار در تاریخ " + toFaDigits(isoToJalali(latest.rate_date)) + " (" + SOURCE_LABEL[latest.source] + ")"))
        : h("div", { class: "empty" }, "هنوز نرخی دریافت نشده است. دکمه‌ی به‌روزرسانی را بزنید."),
      h("div", { class: "hint", style: "margin-top:8px" },
        "نرخ فروش بازار آزاد، از آرشیو عمومی bonbast روی GitHub. ممکن است تا یک روز عقب باشد."),
      refreshBtn
    ),
    form,
    h("div", { class: "card" },
      h("label", null, "تاریخچه (۶۰ روز اخیر)"),
      h("div", { class: "quick-list" },
        ...data.rates.map((r) =>
          h("div", { class: "quick-row-item" },
            h("span", { class: "quick-row-left" }, toFaDigits(isoToJalali(r.rate_date)) + (r.source === "manual" ? " (دستی)" : "")),
            h("span", null, formatMoney(r.rate))
          )
        )
      )
    )
  );
}
