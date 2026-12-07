// public/js/datepicker.js
// Jalali calendar picker. Use it wherever a date must be chosen (invoices, later: cheques...).
//
//   const field = createDateField(todayIso(), (iso) => { ... });
//   container.append(field.el);   // a button that shows the date; tap it to open the calendar
//   field.getIso();               // "2026-11-28" (Gregorian ISO, what the server expects)
//   field.setIso("2026-11-29");

import { h, toFaDigits } from "./util.js";
import {
  JALALI_MONTHS, jalaliToGregorian, jalaliMonthLength, isoToJalaliParts, todayIso,
} from "./jalali.js";

const WEEKDAYS = ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"];
const WEEKDAY_SHORT = ["ش", "ی", "د", "س", "چ", "پ", "ج"];

function pad(n) {
  return String(n).padStart(2, "0");
}

function jalaliToIso(jy, jm, jd) {
  const g = jalaliToGregorian(jy, jm, jd);
  return g[0] + "-" + pad(g[1]) + "-" + pad(g[2]);
}

// 0 = Saturday ... 6 = Friday (the Iranian week starts on Saturday)
function weekdayIndex(jy, jm, jd) {
  const g = jalaliToGregorian(jy, jm, jd);
  const sundayBased = new Date(Date.UTC(g[0], g[1] - 1, g[2])).getUTCDay();
  return (sundayBased + 1) % 7;
}

// "2026-11-28" -> "شنبه ۷ آذر ۱۴۰۵"
export function formatDateLong(iso) {
  const p = isoToJalaliParts(iso);
  if (!p) return "";
  return (
    WEEKDAYS[weekdayIndex(p[0], p[1], p[2])] + " " +
    toFaDigits(p[2]) + " " + JALALI_MONTHS[p[1] - 1] + " " + toFaDigits(p[0])
  );
}

export function createDateField(initialIso, onChange) {
  let value = isoToJalaliParts(initialIso) ? initialIso : todayIso();

  const label = h("span", null, formatDateLong(value));
  const button = h("button", { type: "button", class: "date-btn", onclick: () => openPicker() },
    label, h("span", null, "📅"));

  function setIso(iso) {
    if (!isoToJalaliParts(iso)) return;
    value = iso;
    label.textContent = formatDateLong(value);
  }

  function openPicker() {
    const start = isoToJalaliParts(value);
    const view = { jy: start[0], jm: start[1] };
    const today = todayIso();

    const overlay = h("div", { class: "modal-backdrop" });
    const sheet = h("div", { class: "modal-sheet", role: "dialog", "aria-modal": "true" });
    overlay.append(sheet);

    function close() {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      overlay.remove();
    }
    function onKey(e) {
      if (e.key === "Escape") close();
    }
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    document.addEventListener("keydown", onKey);

    function pick(iso) {
      setIso(iso);
      close();
      if (onChange) onChange(iso);
    }

    function stepMonth(delta) {
      let m = view.jm + delta;
      let y = view.jy;
      if (m < 1) { m = 12; y -= 1; }
      if (m > 12) { m = 1; y += 1; }
      if (y < 1300 || y > 1600) return;
      view.jy = y;
      view.jm = m;
      render();
    }

    function render() {
      const firstYear = Math.min(1390, view.jy - 5);
      const lastYear = Math.max(1420, view.jy + 5);
      const years = [];
      for (let y = firstYear; y <= lastYear; y++) years.push(y);

      const monthSelect = h("select", {
        value: view.jm,
        onchange: (e) => { view.jm = Number(e.target.value); render(); },
      }, JALALI_MONTHS.map((name, i) => h("option", { value: i + 1 }, name)));
      const yearSelect = h("select", {
        value: view.jy,
        onchange: (e) => { view.jy = Number(e.target.value); render(); },
      }, years.map((y) => h("option", { value: y }, toFaDigits(y))));

      const cells = [];
      WEEKDAY_SHORT.forEach((w) => cells.push(h("div", { class: "cal-wd" }, w)));
      const blanks = weekdayIndex(view.jy, view.jm, 1);
      for (let i = 0; i < blanks; i++) cells.push(h("div", { class: "cal-day empty" }));
      const length = jalaliMonthLength(view.jy, view.jm);
      for (let d = 1; d <= length; d++) {
        const iso = jalaliToIso(view.jy, view.jm, d);
        const isFriday = weekdayIndex(view.jy, view.jm, d) === 6;
        cells.push(
          h("button", {
            type: "button",
            class: "cal-day" + (iso === value ? " sel" : "") + (iso === today ? " today" : "") + (isFriday ? " fri" : ""),
            onclick: () => pick(iso),
          }, toFaDigits(d))
        );
      }

      sheet.replaceChildren(
        h("div", { class: "cal-head" },
          h("button", { type: "button", class: "cal-nav", "aria-label": "ماه قبل", onclick: () => stepMonth(-1) }, "→"),
          monthSelect,
          yearSelect,
          h("button", { type: "button", class: "cal-nav", "aria-label": "ماه بعد", onclick: () => stepMonth(1) }, "←")
        ),
        h("div", { class: "cal-grid" }, cells),
        h("div", { class: "cal-foot" },
          h("button", { type: "button", class: "btn btn-primary", onclick: () => pick(today) }, "امروز"),
          h("button", { type: "button", class: "btn", onclick: close }, "انصراف")
        )
      );
    }

    render();
    document.body.style.overflow = "hidden";
    document.body.append(overlay);
  }

  return { el: button, getIso: () => value, setIso };
}
