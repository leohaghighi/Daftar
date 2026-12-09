// public/js/datepicker.js
// Bilingual calendar picker (Jalali in Persian mode, Gregorian in English mode).

import { h, toFaDigits, t, getLang, EN_MONTHS } from "./util.js";
import {
  JALALI_MONTHS, jalaliToGregorian, jalaliMonthLength, isoToJalaliParts, todayIso,
} from "./jalali.js";

const WEEKDAYS = [t("شنبه"), t("یکشنبه"), t("دوشنبه"), t("سه‌شنبه"), t("چهارشنبه"), t("پنجشنبه"), t("جمعه")];
const WEEKDAY_SHORT = [t("ش"), t("ی"), t("د"), t("س"), t("چ"), t("پ"), t("ج")];
const EN_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function pad(n) {
  return String(n).padStart(2, "0");
}

function jalaliToIso(jy, jm, jd) {
  const g = jalaliToGregorian(jy, jm, jd);
  return g[0] + "-" + pad(g[1]) + "-" + pad(g[2]);
}

function parseGregorianIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo, d];
}

function gregorianMonthLength(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// 0 = Saturday ... 6 = Friday (the Iranian week starts on Saturday)
function weekdayIndex(jy, jm, jd) {
  const g = jalaliToGregorian(jy, jm, jd);
  const sundayBased = new Date(Date.UTC(g[0], g[1] - 1, g[2])).getUTCDay();
  return (sundayBased + 1) % 7;
}

// "2026-11-28" -> "شنبه ۷ آذر ۱۴۰۵" (fa) or "Saturday, Nov 28, 2026" (en)
export function formatDateLong(iso) {
  if (getLang() === "en") {
    const g = parseGregorianIso(iso);
    if (!g) return "";
    const dt = new Date(Date.UTC(g[0], g[1] - 1, g[2]));
    const wd = EN_WEEKDAYS[dt.getUTCDay()];
    const mon = (EN_MONTHS[g[1] - 1] || "").slice(0, 3);
    return wd + ", " + mon + " " + g[2] + ", " + g[0];
  }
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
    const isEn = getLang() === "en";
    const start = isEn ? parseGregorianIso(value) : isoToJalaliParts(value);
    const view = { y: start[0], m: start[1] };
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
      let m = view.m + delta;
      let y = view.y;
      if (m < 1) { m = 12; y -= 1; }
      if (m > 12) { m = 1; y += 1; }
      if (!isEn && (y < 1300 || y > 1600)) return;
      if (isEn && (y < 1920 || y > 2150)) return;
      view.y = y;
      view.m = m;
      render();
    }

    function render() {
      const firstYear = isEn ? Math.min(2015, view.y - 5) : Math.min(1390, view.y - 5);
      const lastYear = isEn ? Math.max(2040, view.y + 5) : Math.max(1420, view.y + 5);
      const years = [];
      for (let y = firstYear; y <= lastYear; y++) years.push(y);

      const monthsList = isEn ? EN_MONTHS : JALALI_MONTHS;
      const monthSelect = h("select", {
        value: view.m,
        onchange: (e) => { view.m = Number(e.target.value); render(); },
      }, monthsList.map((name, i) => h("option", { value: i + 1 }, name)));
      const yearSelect = h("select", {
        value: view.y,
        onchange: (e) => { view.y = Number(e.target.value); render(); },
      }, years.map((y) => h("option", { value: y }, toFaDigits(y))));

      const cells = [];
      if (isEn) {
        EN_WEEKDAY_SHORT.forEach((w) => cells.push(h("div", { class: "cal-wd" }, w)));
        const blanks = new Date(Date.UTC(view.y, view.m - 1, 1)).getUTCDay();
        for (let i = 0; i < blanks; i++) cells.push(h("div", { class: "cal-day empty" }));
        const length = gregorianMonthLength(view.y, view.m);
        for (let d = 1; d <= length; d++) {
          const iso = view.y + "-" + pad(view.m) + "-" + pad(d);
          const isSun = new Date(Date.UTC(view.y, view.m - 1, d)).getUTCDay() === 0;
          cells.push(
            h("button", {
              type: "button",
              class: "cal-day" + (iso === value ? " sel" : "") + (iso === today ? " today" : "") + (isSun ? " fri" : ""),
              onclick: () => pick(iso),
            }, String(d))
          );
        }
      } else {
        WEEKDAY_SHORT.forEach((w) => cells.push(h("div", { class: "cal-wd" }, w)));
        const blanks = weekdayIndex(view.y, view.m, 1);
        for (let i = 0; i < blanks; i++) cells.push(h("div", { class: "cal-day empty" }));
        const length = jalaliMonthLength(view.y, view.m);
        for (let d = 1; d <= length; d++) {
          const iso = jalaliToIso(view.y, view.m, d);
          const isFriday = weekdayIndex(view.y, view.m, d) === 6;
          cells.push(
            h("button", {
              type: "button",
              class: "cal-day" + (iso === value ? " sel" : "") + (iso === today ? " today" : "") + (isFriday ? " fri" : ""),
              onclick: () => pick(iso),
            }, toFaDigits(d))
          );
        }
      }

      sheet.replaceChildren(
        h("div", { class: "cal-head" },
          h("button", { type: "button", class: "cal-nav", "aria-label": t("ماه قبل"), onclick: () => stepMonth(-1) }, isEn ? "←" : "→"),
          monthSelect,
          yearSelect,
          h("button", { type: "button", class: "cal-nav", "aria-label": t("ماه بعد"), onclick: () => stepMonth(1) }, isEn ? "→" : "←")
        ),
        h("div", { class: "cal-grid" }, cells),
        h("div", { class: "cal-foot" },
          h("button", { type: "button", class: "btn btn-primary", onclick: () => pick(today) }, t("امروز")),
          h("button", { type: "button", class: "btn", onclick: close }, t("انصراف"))
        )
      );
    }

    render();
    document.body.style.overflow = "hidden";
    document.body.append(overlay);
  }

  return { el: button, getIso: () => value, setIso };
}
