// public/js/reports.js
// Reports and statistics screen (#/reports) + employee production detail (#/reports/production).

import { api } from "./api.js";
import { JALALI_MONTHS, isoToJalaliParts, todayIso } from "./jalali.js";
import { h, toFaDigits, formatMoney, formatQty, formatPercent, errorText, toast } from "./util.js";

function currentJalaliYM() {
  const parts = isoToJalaliParts(todayIso());
  return parts ? { year: parts[0], month: parts[1] } : { year: 1405, month: 1 };
}

function drawComparisonSvg(series) {
  const ns = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, kids = []) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    for (const k of kids) node.append(k);
    return node;
  };

  const W = 600;
  const H = 240;
  const padL = 10;
  const padR = 10;
  const padT = 16;
  const padB = 28;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const maxVal = Math.max(1, ...series.flatMap((s) => [Math.max(0, s.netSales), Math.max(0, s.expenses)]));

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "report-chart" });
  const baseY = padT + chartH;
  svg.append(el("line", { x1: padL, y1: baseY, x2: W - padR, y2: baseY, stroke: "#d7cfc2", "stroke-width": 1 }));

  const slotW = chartW / 12;
  const barW = Math.max(6, Math.floor(slotW * 0.28));

  series.forEach((item, idx) => {
    const cx = W - padR - (idx + 0.5) * slotW;
    const sH = Math.round((Math.max(0, item.netSales) / maxVal) * chartH);
    const eH = Math.round((Math.max(0, item.expenses) / maxVal) * chartH);

    if (sH > 0) {
      svg.append(el("rect", {
        x: cx + 1, y: baseY - sH, width: barW, height: sH, rx: 2, fill: "#1a7f37",
      }));
    }
    if (eH > 0) {
      svg.append(el("rect", {
        x: cx - barW - 1, y: baseY - eH, width: barW, height: eH, rx: 2, fill: "#b42318",
      }));
    }

    const label = el("text", {
      x: cx, y: H - 8, "text-anchor": "middle", "font-size": "11.5", fill: "#6b665d",
    });
    label.textContent = JALALI_MONTHS[item.month - 1].slice(0, 3);
    svg.append(label);
  });

  return svg;
}

function drawBarSeriesSvg(items, getVal, getLabel, color) {
  const ns = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, kids = []) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    for (const k of kids) node.append(k);
    return node;
  };
  const W = 600;
  const H = 170;
  const padL = 10;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const maxVal = Math.max(1, ...items.map((x) => Math.max(0, getVal(x))));

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "report-chart" });
  const baseY = padT + chartH;
  svg.append(el("line", { x1: padL, y1: baseY, x2: W - padR, y2: baseY, stroke: "#d7cfc2", "stroke-width": 1 }));

  const n = Math.max(1, items.length);
  const slotW = chartW / n;
  const barW = Math.min(34, Math.max(10, Math.floor(slotW * 0.45)));

  items.forEach((item, idx) => {
    const cx = W - padR - (idx + 0.5) * slotW;
    const val = Math.max(0, getVal(item));
    const bh = Math.round((val / maxVal) * chartH);
    if (bh > 0) {
      svg.append(el("rect", { x: cx - barW / 2, y: baseY - bh, width: barW, height: bh, rx: 3, fill: color }));
    }
    const label = el("text", { x: cx, y: H - 7, "text-anchor": "middle", "font-size": "10", fill: "#6b665d" });
    label.textContent = getLabel(item);
    svg.append(label);
  });

  return svg;
}


const YEAR_LINE_COLORS = ["#1d4ed8", "#d97706", "#7c3aed", "#0f766e", "#b42318"];

function yearColor(idx, isPrimary) {
  if (isPrimary) return "#1a7f37";
  return YEAR_LINE_COLORS[idx % YEAR_LINE_COLORS.length];
}

function formatCompactAxis(val) {
  if (!val) return "۰";
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return toFaDigits((val / 1_000_000_000).toFixed(1).replace(/\.0$/, "")) + " م‌د";
  if (abs >= 1_000_000) return toFaDigits((val / 1_000_000).toFixed(1).replace(/\.0$/, "")) + " م";
  if (abs >= 1_000) return toFaDigits(Math.round(val / 1_000)) + " ه";
  return toFaDigits(val);
}

function drawMultiYearSalesSvg(years, series, primaryYear) {
  const ns = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, kids = []) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    for (const k of kids) node.append(k);
    return node;
  };

  const W = 600;
  const H = 250;
  const padL = 46;
  const padR = 12;
  const padT = 16;
  const padB = 28;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const baseY = padT + chartH;

  const allVals = years.flatMap((y) => (series[String(y)] || []).map((v) => Math.max(0, v)));
  const maxVal = Math.max(1, ...allVals);

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "report-chart" });

  // Horizontal grid lines + compact Y labels
  [0, 1 / 3, 2 / 3, 1].forEach((frac) => {
    const y = Math.round(baseY - frac * chartH);
    svg.append(el("line", {
      x1: padL, y1: y, x2: W - padR, y2: y,
      stroke: frac === 0 ? "#d7cfc2" : "#ede7dc",
      "stroke-width": 1,
      ...(frac > 0 ? { "stroke-dasharray": "3 3" } : {}),
    }));
    const lbl = el("text", {
      x: padL - 6, y: y + 3.5, "text-anchor": "end", "font-size": "10", fill: "#6b665d",
    });
    lbl.textContent = formatCompactAxis(Math.round(maxVal * frac));
    svg.append(lbl);
  });

  const slotW = chartW / 12;
  for (let mIdx = 0; mIdx < 12; mIdx++) {
    const cx = W - padR - (mIdx + 0.5) * slotW;
    const label = el("text", {
      x: cx, y: H - 8, "text-anchor": "middle", "font-size": "11", fill: "#6b665d",
    });
    label.textContent = JALALI_MONTHS[mIdx].slice(0, 3);
    svg.append(label);
  }

  // Draw older years first so primary/latest year sits on top
  const ordered = years.slice().sort((a, b) => (a === primaryYear ? 1 : b === primaryYear ? -1 : a - b));
  let nonPrimaryIdx = 0;
  const colorMap = new Map();
  for (const y of years) {
    if (y === primaryYear) colorMap.set(y, yearColor(0, true));
    else colorMap.set(y, yearColor(nonPrimaryIdx++, false));
  }

  for (const y of ordered) {
    const vals = series[String(y)] || Array(12).fill(0);
    const color = colorMap.get(y);
    const isPrimary = y === primaryYear;
    const pts = [];
    for (let mIdx = 0; mIdx < 12; mIdx++) {
      const cx = (W - padR - (mIdx + 0.5) * slotW).toFixed(1);
      const val = Math.max(0, vals[mIdx] || 0);
      const cy = (baseY - (val / maxVal) * chartH).toFixed(1);
      pts.push(`${cx},${cy}`);
    }
    svg.append(el("polyline", {
      fill: "none",
      stroke: color,
      "stroke-width": isPrimary ? 2.8 : 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      points: pts.join(" "),
      ...(isPrimary ? {} : { opacity: "0.88" }),
    }));
    for (let mIdx = 0; mIdx < 12; mIdx++) {
      const cx = (W - padR - (mIdx + 0.5) * slotW).toFixed(1);
      const val = Math.max(0, vals[mIdx] || 0);
      const cy = (baseY - (val / maxVal) * chartH).toFixed(1);
      const tip = el("title");
      tip.textContent = JALALI_MONTHS[mIdx] + " " + toFaDigits(y) + ": " + formatMoney(vals[mIdx] || 0);
      const dot = el("circle", {
        cx, cy, r: isPrimary ? 3.5 : 2.6, fill: color, stroke: "#fff", "stroke-width": 1,
      }, [tip]);
      svg.append(dot);
    }
  }

  return { svg, colorMap };
}

function buildPeriodCarousels(year, month, onChange) {
  const cur = currentJalaliYM();
  const yearOptions = [];
  for (let y = cur.year - 6; y <= cur.year + 1; y++) yearOptions.push(y);
  const monthOptions = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  const monthBtns = monthOptions.map((m) =>
    h("button", {
      type: "button",
      class: "chip" + (m === month ? " active" : ""),
      onclick: () => {
        month = m;
        monthBtns.forEach((b, i) => b.classList.toggle("active", monthOptions[i] === month));
        onChange(year, month);
      },
    }, m === 0 ? "کل سال" : JALALI_MONTHS[m - 1])
  );

  const yearBtns = yearOptions.map((y) =>
    h("button", {
      type: "button",
      class: "chip" + (y === year ? " active" : ""),
      onclick: () => {
        year = y;
        yearBtns.forEach((b, i) => b.classList.toggle("active", yearOptions[i] === year));
        onChange(year, month);
      },
    }, toFaDigits(y))
  );

  requestAnimationFrame(() => {
    const mIdx = monthOptions.indexOf(month);
    if (mIdx >= 0) monthBtns[mIdx]?.scrollIntoView({ inline: "center", block: "nearest" });
    const yIdx = yearOptions.indexOf(year);
    if (yIdx >= 0) yearBtns[yIdx]?.scrollIntoView({ inline: "center", block: "nearest" });
  });

  return h("div", { class: "card" },
    h("div", { class: "h-carousel" }, ...monthBtns),
    h("div", { class: "h-carousel" }, ...yearBtns)
  );
}

// Two-line chart: dollar versus the average price of the best sellers, both 100 at the first month.
function drawTrendSvg(months, dollar, prices) {
  const ns = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const W = 600, H = 210, padL = 12, padR = 12, padT = 16, padB = 28;
  const chartW = W - padL - padR, chartH = H - padT - padB;
  const all = [...dollar, ...prices, 1000];
  const lo = Math.floor(Math.min(...all) / 100) * 100;
  const hi = Math.ceil(Math.max(...all) / 100) * 100 || lo + 100;
  const n = months.length;
  const x = (i) => W - padR - (n === 1 ? 0 : (i / (n - 1)) * chartW); // oldest month on the right (RTL)
  const y = (v) => padT + chartH - ((v - lo) / (hi - lo)) * chartH;

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "report-chart" });
  svg.append(el("line", { x1: padL, y1: y(1000), x2: W - padR, y2: y(1000), stroke: "#d7cfc2", "stroke-width": 1, "stroke-dasharray": "4 4" }));
  const line = (vals, color) => {
    if (vals.length === 0) return;
    svg.append(el("polyline", { points: vals.map((v, i) => x(i) + "," + y(v)).join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round" }));
    const last = vals.length - 1;
    svg.append(el("circle", { cx: x(last), cy: y(vals[last]), r: 4, fill: color }));
  };
  line(dollar, "#d97706");
  line(prices, "#1d4ed8");
  months.forEach((m, i) => {
    if (n > 6 && i % 2 === 1 && i !== n - 1) return;
    const t = el("text", { x: x(i), y: H - 8, "text-anchor": "middle", "font-size": "10", fill: "#6b665d" });
    t.textContent = JALALI_MONTHS[m.month - 1].slice(0, 3);
    svg.append(t);
  });
  return svg;
}

function growthText(idx10) {
  const milli = (idx10 - 1000) * 100;
  return (milli >= 0 ? formatPercent(milli) + " رشد" : formatPercent(-milli) + " کاهش");
}

// Dollar versus the prices of the best-selling products over the last 12 months.
function buildUsdTrendCard() {
  const body = h("div", { class: "hint" }, "در حال محاسبه…");
  const card = h("div", { class: "card" },
    h("div", { class: "summary-header" },
      h("h2", { class: "section-title", style: "margin:0" }, "دلار در برابر قیمت پرفروش‌ها"),
      h("a", { class: "summary-link", href: "#/reports/usd-gap" }, "جزئیات ←")
    ),
    body
  );
  api("/api/usd/trend").then((res) => {
    if (!res.ok) { body.textContent = "نرخ دلار در دسترس نیست."; return; }
    if (res.dollar.length === 0) { body.textContent = "نرخ دلار هنوز دریافت نشده است. (بیشتر ← نرخ دلار آزاد)"; return; }
    if (res.prices.length === 0) { body.textContent = "در ۱۲ ماه اخیر فروشی برای مقایسه ثبت نشده است."; return; }
    const last = res.months.length - 1;
    const first = res.months[0];
    body.replaceWith(h("div", null,
      h("div", { class: "chart-legend" },
        h("span", null, h("i", { class: "dot", style: "background:#d97706" }), "دلار آزاد"),
        h("span", null, h("i", { class: "dot", style: "background:#1d4ed8" }), "قیمت " + toFaDigits(res.products.length) + " کالای پرفروش")),
      h("div", { class: "chart-scroll" }, drawTrendSvg(res.months, res.dollar, res.prices)),
      h("div", { class: "hint" },
        "از " + JALALI_MONTHS[first.month - 1] + " " + toFaDigits(first.year) + ": دلار " + growthText(res.dollar[last]) +
        "، قیمت پرفروش‌ها " + growthText(res.prices[last]) + ". هر دو خط در ماه اول ۱۰۰ هستند؛ هرچه خط دلار بالاتر از خط قیمت‌ها باشد، قیمت‌ها از دلار عقب‌ترند."),
      h("div", { class: "hint" }, "پرفروش‌ها (بر اساس مبلغ فروش): " + res.products.map(toFaDigits).join("، "))
    ));
  });
  return card;
}

export function renderReports(view) {
  const cur = currentJalaliYM();
  let year = cur.year;
  let month = cur.month;
  const bodyBox = h("div");

  view.replaceChildren(
    h("h1", { class: "page-title" }, "گزارش‌ها و آمار"),
    buildPeriodCarousels(year, month, (y, m) => { year = y; month = m; load(); }),
    bodyBox
  );

  async function load() {
    bodyBox.replaceChildren(h("div", { class: "empty" }, "در حال محاسبهٔ گزارش…"));
    const res = await api("/api/reports?year=" + year + "&month=" + month);
    if (!res.ok) {
      bodyBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }

    const s = res.summary;
    const sv = res.stockValue;
    const profitCls = s.approxProfit >= 0 ? "bal-creditor" : "bal-debtor";

    const qParams = "?year=" + year + "&month=" + month;
    const chartCard = h("div", { class: "card" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "مقایسهٔ ماه به ماه (" + toFaDigits(year) + ")"),
        h("a", { class: "summary-link", href: "#/reports/monthly?year=" + year }, "جزئیات ماه به ماه ←")
      ),
      h("div", { class: "chart-legend" },
        h("span", null, h("i", { class: "dot ok" }), "فروش خالص (فاکتورها)"),
        h("span", null, h("i", { class: "dot bad" }), "هزینه‌ها (خرید + حقوق + عمومی)")),
      h("div", { class: "chart-scroll" }, drawComparisonSvg(res.monthlySeries))
    );

    const yms = res.yearlyMonthlySales || { years: [year], series: { [String(year)]: res.monthlySeries.map((r) => r.netSales) } };
    let chartYears = yms.years.slice(-4);
    if (yms.years.includes(year) && !chartYears.includes(year)) {
      chartYears = [year, ...chartYears.slice(1)].sort((a, b) => a - b);
    }
    const primaryChartYear = chartYears.includes(year) ? year : chartYears[chartYears.length - 1];
    const multiChart = drawMultiYearSalesSvg(chartYears, yms.series, primaryChartYear);
    const yearlySalesCard = h("div", { class: "card" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "مقایسهٔ فروش ماهانه با سال‌های گذشته"),
        h("a", { class: "summary-link", href: "#/reports/yearly-sales" }, "جزئیات بیشتر ←")
      ),
      h("div", { class: "chart-legend" },
        ...chartYears.slice().reverse().map((y) =>
          h("span", null,
            h("i", { class: "dot", style: "background:" + multiChart.colorMap.get(y) }),
            "سال " + toFaDigits(y))
        )
      ),
      h("div", { class: "chart-scroll" }, multiChart.svg),
      h("div", { class: "hint" },
        chartYears.length > 1
          ? "هم‌شکلی خط‌ها یعنی الگوی فصلی فروش در سال‌ها ثابت بوده است؛ فاصله یا جابه‌جایی قله‌ها تغییر فصل فروش را نشان می‌دهد."
          : "فعلاً دادهٔ فروش فقط برای یک سال ثبت شده است؛ با ثبت فروش در سال‌های دیگر، مقایسهٔ سالانه همین‌جا نمایش داده می‌شود.")
    );

    const empProdCard = h("a", { class: "card", style: "display:block", href: "#/reports/production" },
      h("div", { class: "kv" },
        h("h2", { class: "section-title", style: "margin:0" }, "آمار تولید و بازدهی کارکنان"),
        h("span", { class: "link" }, "جزئیات هر کارمند ←")),
      h("div", { class: "hint" }, "جمع کارکرد ثبت‌شده در این بازه: " + formatQty(s.employeeProductionTotalMilli || 0)),
      h("div", { class: "chart-scroll" }, drawBarSeriesSvg(
        res.monthlySeries,
        (r) => r.employeeProductionMilli || 0,
        (r) => JALALI_MONTHS[r.month - 1].slice(0, 3),
        "#8a5a2b"
      ))
    );

    const topCustCard = h("div", { class: "card" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "مشتریان برتر"),
        h("a", { class: "summary-link", href: "#/reports/customers" + qParams }, "مشاهده همه ←")
      ),
      res.topCustomers.length === 0
        ? h("div", { class: "hint" }, "در این بازه فروشی برای مشتریان ثبت نشده است.")
        : h("div", null, ...res.topCustomers.map((c, i) =>
            h("a", { class: "history-row", href: "#/reports/customers/" + c.party_id + qParams },
              h("span", null, toFaDigits(i + 1) + ". " + toFaDigits(c.name)),
              h("span", { class: "item-title" }, formatMoney(c.net_sales)))
          ))
    );

    const topProds = res.topProducts || [];
    const topProdCard = h("div", { class: "card" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "کالاهای برتر"),
        h("a", { class: "summary-link", href: "#/reports/products" + qParams }, "مشاهده همه ←")
      ),
      topProds.length === 0
        ? h("div", { class: "hint" }, "در این بازه فروشی ثبت نشده است.")
        : h("div", null, ...topProds.map((p, i) => {
            const title = toFaDigits(p.product_name) + (p.variant_name ? " — " + toFaDigits(p.variant_name) : "");
            return h("div", { class: "history-row" },
              h("span", null, toFaDigits(i + 1) + ". " + title + " (" + formatQty(p.qty_milli) + " " + toFaDigits(p.unit) + ")"),
              h("span", { class: "item-title" }, formatMoney(p.amount_total))
            );
          }))
    );

    const stockValCard = h("div", { class: "card" },
      h("h2", { class: "section-title" }, "ارزش موجودی انبار (تقریبی)"),
      h("div", { class: "kv" }, h("span", { class: "k" }, "مواد اولیه (آخرین قیمت خرید)"), h("span", null, formatMoney(sv.rawApprox))),
      h("div", { class: "kv" }, h("span", { class: "k" }, "محصولات نهایی (قیمت فروش)"), h("span", null, formatMoney(sv.finishedApprox))),
      h("div", { class: "totals" },
        h("div", { class: "tline grand" }, h("span", null, "جمع کل تقریبی"), h("span", null, formatMoney(sv.totalApprox))))
    );

    const lowStockCard = h("div", { class: "card" },
      h("h2", { class: "section-title" }, "کمترین موجودی‌ها"),
      res.lowestStock.length === 0
        ? h("div", { class: "hint" }, "کالای فعالی ثبت نشده است.")
        : h("div", null, ...res.lowestStock.map((it) =>
            h("a", { class: "history-row", href: "#/stock/" + it.variant_id },
              h("span", null, toFaDigits(it.product_name) + (it.variant_name ? " — " + toFaDigits(it.variant_name) : "")),
              h("span", { class: "stock-qty" + (it.qty_milli < 0 ? " neg" : it.qty_milli === 0 ? " zero" : "") },
                formatQty(it.qty_milli) + " " + toFaDigits(it.unit)))
          ))
    );

    bodyBox.replaceChildren(
      h("div", { class: "kpi-grid" },
        h("div", { class: "card kpi" },
          h("div", { class: "k" }, "فروش خالص (فاکتورها)"),
          h("div", { class: "kpi-val" }, formatMoney(s.netSales)),
          h("div", { class: "hint" }, "فروش: " + formatMoney(s.grossSales) + " · مرجوعی: " + formatMoney(s.returnsTotal))),
        h("div", { class: "card kpi" },
          h("div", { class: "k" }, "جمع دریافتی‌ها (نقد/کارت)"),
          h("div", { class: "kpi-val bal-creditor" }, formatMoney(s.receivedPaymentsTotal || 0)),
          h("div", { class: "hint" }, "پولی که در این بازه دریافت شده")),
        h("div", { class: "card kpi" },
          h("div", { class: "k" }, "هزینه‌ها"),
          h("div", { class: "kpi-val" }, formatMoney(s.expensesTotal)),
          h("div", { class: "hint" }, "خرید: " + formatMoney(s.purchasesTotal) + " · حقوق: " + formatMoney(s.salariesTotal))),
        h("div", { class: "card kpi" },
          h("div", { class: "k" }, "سود تقریبی"),
          h("div", { class: "kpi-val " + profitCls }, (s.approxProfit < 0 ? "−" : "") + formatMoney(Math.abs(s.approxProfit))),
          h("div", { class: "hint" }, "فروش خالص فاکتورها منهای هزینه‌ها"))
      ),
      h("div", { class: "card" },
        h("div", { class: "kv" }, h("span", { class: "k" }, "مشتریان جدید"), h("span", { class: "item-title" }, toFaDigits(s.newCustomersCount) + " نفر")),
        h("div", { class: "kv" }, h("span", { class: "k" }, "تولید انبار (ورود محصول نهایی)"), h("span", null, formatQty(s.production.qtyMilli) + " · ≈ " + formatMoney(s.production.approxAmount))),
        h("div", { class: "hint" }, "جمع محصولات نهاییِ اضافه‌شده از بخش «افزایش موجودی» انبار در این بازه (به قیمت فروش پیش‌فرض).")
      ),
      chartCard,
      yearlySalesCard,
      buildUsdTrendCard(),
      empProdCard,
      stockValCard,
      topCustCard,
      topProdCard,
      lowStockCard
    );
  }

  load();
}

export function renderProductionReport(view) {
  const cur = currentJalaliYM();
  let year = cur.year;
  let month = cur.month;
  const bodyBox = h("div");

  view.replaceChildren(
    h("h1", { class: "page-title" }, "آمار تولید و بازدهی کارکنان"),
    buildPeriodCarousels(year, month, (y, m) => { year = y; month = m; load(); }),
    bodyBox,
    h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت به گزارش‌ها")
  );

  async function load() {
    bodyBox.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
    const res = await api("/api/reports?year=" + year + "&month=" + month);
    if (!res.ok) {
      bodyBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }
    const list = res.employeeProduction || [];
    if (list.length === 0) {
      bodyBox.replaceChildren(h("div", { class: "card empty" }, "در این بازه کارکردی برای کارکنان ثبت نشده است."));
      return;
    }

    bodyBox.replaceChildren(
      h("div", { class: "card" },
        h("h2", { class: "section-title" }, "مقایسهٔ تولید کارکنان"),
        drawBarSeriesSvg(list.slice(0, 8), (r) => r.production_count_milli, (r) => toFaDigits(r.name).split(" ")[0], "#8a5a2b")
      ),
      h("div", { class: "card table-wrap" },
        h("table", { class: "items" },
          h("thead", null, h("tr", null,
            h("th", null, "کارمند"),
            h("th", null, "تعداد تولید"),
            h("th", null, "روز کارکرد"),
            h("th", null, "بازدهی/روز"))),
          h("tbody", null,
            ...list.map((r) => {
              const eff = r.days_worked_milli > 0
                ? Math.round((r.production_count_milli * 1000) / r.days_worked_milli)
                : null;
              return h("tr", null,
                h("td", null, h("a", { class: "link", href: "#/employees/" + r.employee_id }, toFaDigits(r.name))),
                h("td", null, formatQty(r.production_count_milli)),
                h("td", null, formatQty(r.days_worked_milli)),
                h("td", null, eff === null ? "—" : formatQty(eff))
              );
            })
          )
        )
      )
    );
  }

  load();
}

export async function renderCustomerRankingReport(view, year, month) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const q = "?year=" + year + "&month=" + month;
  const res = await api("/api/reports/customers" + q);
  if (!res.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت"));
    return;
  }
  const periodLabel = month === 0 ? "سال " + toFaDigits(year) : JALALI_MONTHS[month - 1] + " " + toFaDigits(year);
  view.replaceChildren(
    h("h1", { class: "page-title" }, "مشتریان برتر (" + periodLabel + ")"),
    res.customers.length === 0
      ? h("div", { class: "empty" }, "در این بازه فروشی برای مشتریان ثبت نشده است.")
      : h("div", { class: "list" }, res.customers.map((c, i) =>
          h("a", { class: "item", href: "#/reports/customers/" + c.party_id + q },
            h("div", null,
              h("div", { class: "item-title" }, toFaDigits(i + 1) + ". " + toFaDigits(c.name)),
              h("div", { class: "item-sub" }, toFaDigits(c.invoice_count) + " فاکتور فروش" +
                (c.returns_total > 0 ? " · مرجوعی: " + formatMoney(c.returns_total) : ""))),
            h("div", { class: "item-side" }, formatMoney(c.net_sales))
          )
        )),
    h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت به گزارش‌ها")
  );
}

export async function renderCustomerProductsReport(view, partyId, year, month) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const q = "?year=" + year + "&month=" + month;
  const res = await api("/api/reports/customers/" + partyId + q);
  if (!res.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/reports/customers" + q }, "بازگشت"));
    return;
  }
  const periodLabel = month === 0 ? "سال " + toFaDigits(year) : JALALI_MONTHS[month - 1] + " " + toFaDigits(year);
  let sortBy = "amount"; // amount | qty
  const listBox = h("div", { class: "list" });
  const switchBtns = [["amount", "بر اساس مبلغ خرید"], ["qty", "بر اساس مقدار / تعداد"]].map(([val, label]) =>
    h("button", {
      type: "button",
      class: "seg-switch-btn" + (sortBy === val ? " active" : ""),
      onclick: () => {
        sortBy = val;
        switchBtns.forEach((b, i) => b.classList.toggle("active", (i === 0 ? "amount" : "qty") === sortBy));
        draw();
      },
    }, label)
  );
  function draw() {
    const sorted = res.products.slice().sort((a, b) =>
      sortBy === "qty" ? b.qty_milli - a.qty_milli : b.amount_total - a.amount_total
    );
    if (sorted.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, "در این بازه کالایی برای این مشتری ثبت نشده است."));
      return;
    }
    listBox.replaceChildren(...sorted.map((p, i) => {
      const title = toFaDigits(p.product_name) + (p.variant_name ? " — " + toFaDigits(p.variant_name) : "");
      return h("div", { class: "item" },
        h("div", null,
          h("div", { class: "item-title" }, toFaDigits(i + 1) + ". " + title),
          h("div", { class: "item-sub" },
            formatQty(p.qty_milli) + " " + toFaDigits(p.unit) + " · در " + toFaDigits(p.invoice_count) + " فاکتور")),
        h("div", { class: "item-side" }, formatMoney(p.amount_total))
      );
    }));
  }
  draw();
  view.replaceChildren(
    h("h1", { class: "page-title" }, "کالاهای پرطرفدار " + toFaDigits(res.party.name)),
    h("div", { class: "hint", style: "margin-bottom:8px" }, "بازه: " + periodLabel),
    h("div", { class: "seg-switch" }, ...switchBtns),
    listBox,
    h("a", { class: "btn btn-primary btn-block", href: "#/accounts/" + partyId }, "مشاهده صورتحساب این مشتری"),
    h("a", { class: "btn btn-block", href: "#/reports/customers" + q }, "بازگشت به لیست مشتریان برتر")
  );
}

export async function renderMonthlyComparisonReport(view, year) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const res = await api("/api/reports?year=" + year + "&month=0");
  if (!res.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت"));
    return;
  }
  const rows = res.monthlySeries.filter((r) => r.netSales !== 0 || r.expenses !== 0);
  view.replaceChildren(
    h("h1", { class: "page-title" }, "جزئیات ماه به ماه (" + toFaDigits(year) + ")"),
    rows.length === 0
      ? h("div", { class: "empty" }, "در این سال گزارشی ثبت نشده است.")
      : h("div", { class: "list" }, rows.map((r) =>
          h("div", { class: "card", style: "margin-bottom:0" },
            h("div", { class: "summary-header" },
              h("strong", null, JALALI_MONTHS[r.month - 1]),
              h("span", { class: r.profit >= 0 ? "bal-creditor" : "bal-debtor", style: "font-weight:700" },
                (r.profit < 0 ? "زیان: " : "سود: ") + formatMoney(Math.abs(r.profit)))),
            h("div", { class: "kv" }, h("span", { class: "k" }, "فروش خالص (فاکتورها)"), h("span", null, formatMoney(r.netSales))),
            h("div", { class: "kv" }, h("span", { class: "k" }, "هزینه‌ها (خرید + حقوق + عمومی)"), h("span", null, formatMoney(r.expenses)))
          )
        )),
    h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت به گزارش‌ها")
  );
}

export async function renderTopProductsReport(view, year, month) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const q = "?year=" + year + "&month=" + month;
  const res = await api("/api/reports/products" + q);
  if (!res.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت"));
    return;
  }
  const periodLabel = month === 0 ? "سال " + toFaDigits(year) : JALALI_MONTHS[month - 1] + " " + toFaDigits(year);
  let sortBy = "amount";
  const listBox = h("div", { class: "list" });
  const switchBtns = [["amount", "بر اساس مبلغ فروش"], ["qty", "بر اساس مقدار / تعداد"]].map(([val, label]) =>
    h("button", {
      type: "button",
      class: "seg-switch-btn" + (sortBy === val ? " active" : ""),
      onclick: () => {
        sortBy = val;
        switchBtns.forEach((b, i) => b.classList.toggle("active", (i === 0 ? "amount" : "qty") === sortBy));
        draw();
      },
    }, label)
  );
  function draw() {
    const sorted = res.products.slice().sort((a, b) =>
      sortBy === "qty" ? b.qty_milli - a.qty_milli : b.amount_total - a.amount_total
    );
    if (sorted.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, "در این بازه فروشی ثبت نشده است."));
      return;
    }
    listBox.replaceChildren(...sorted.map((p, i) => {
      const title = toFaDigits(p.product_name) + (p.variant_name ? " — " + toFaDigits(p.variant_name) : "");
      return h("div", { class: "item" },
        h("div", null,
          h("div", { class: "item-title" }, toFaDigits(i + 1) + ". " + title),
          h("div", { class: "item-sub" },
            formatQty(p.qty_milli) + " " + toFaDigits(p.unit) + " · در " + toFaDigits(p.invoice_count) + " فاکتور")),
        h("div", { class: "item-side" }, formatMoney(p.amount_total))
      );
    }));
  }
  draw();
  view.replaceChildren(
    h("h1", { class: "page-title" }, "کالاهای برتر (" + periodLabel + ")"),
    h("div", { class: "seg-switch" }, ...switchBtns),
    listBox,
    h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت به گزارش‌ها")
  );
}

export async function renderYearlySalesReport(view) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const res = await api("/api/reports/yearly-sales");
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت به گزارش‌ها")
    );
    return;
  }

  const allYears = res.years || [];
  const series = res.series || {};
  let selectedYears = new Set(allYears.slice(-4));
  if (selectedYears.size === 0 && allYears.length > 0) selectedYears.add(allYears[allYears.length - 1]);

  const contentBox = h("div");
  const yearChips = allYears.map((y) => {
    const btn = h("button", {
      type: "button",
      class: "chip" + (selectedYears.has(y) ? " active" : ""),
      onclick: () => {
        if (selectedYears.has(y)) {
          if (selectedYears.size === 1) return; // keep at least 1 year
          selectedYears.delete(y);
        } else {
          selectedYears.add(y);
        }
        btn.classList.toggle("active", selectedYears.has(y));
        draw();
      },
    }, "سال " + toFaDigits(y));
    return btn;
  });

  function draw() {
    const activeYears = allYears.filter((y) => selectedYears.has(y));
    const primaryYear = activeYears[activeYears.length - 1];
    const { svg, colorMap } = drawMultiYearSalesSvg(activeYears, series, primaryYear);

    // Compute monthly averages and stability across active years
    const monthStats = JALALI_MONTHS.map((name, idx) => {
      const vals = activeYears.map((y) => (series[String(y)]?.[idx] || 0));
      const nonZero = vals.filter((v) => v !== 0);
      const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      let yoyPct = null;
      if (activeYears.length >= 2) {
        const prev = series[String(activeYears[activeYears.length - 2])]?.[idx] || 0;
        const curr = series[String(activeYears[activeYears.length - 1])]?.[idx] || 0;
        if (prev > 0) yoyPct = Math.round(((curr - prev) * 100) / prev);
      }
      let spreadPct = null;
      if (nonZero.length >= 2) {
        const minV = Math.min(...nonZero);
        const maxV = Math.max(...nonZero);
        const meanNZ = nonZero.reduce((a, b) => a + b, 0) / nonZero.length;
        if (meanNZ > 0) spreadPct = Math.round(((maxV - minV) * 100) / meanNZ);
      }
      return { idx, name, vals, avg, yoyPct, spreadPct };
    });

    const ranked = monthStats.filter((m) => m.avg > 0).slice().sort((a, b) => b.avg - a.avg);
    const bestMonths = ranked.slice(0, 3).map((m) => m.name).join("، ") || "—";
    const worstMonths = ranked.length > 3 ? ranked.slice(-3).reverse().map((m) => m.name).join("، ") : "—";
    const withSpread = monthStats.filter((m) => m.spreadPct !== null).sort((a, b) => a.spreadPct - b.spreadPct);
    const steadiest = withSpread[0] ? withSpread[0].name : "—";
    const mostVariable = withSpread.length > 1 ? withSpread[withSpread.length - 1].name : "—";

    const chartCard = h("div", { class: "card" },
      h("h2", { class: "section-title" }, "نمودار مقایسهٔ فروش ماهانه"),
      h("div", { class: "chart-legend" },
        ...activeYears.slice().reverse().map((y) =>
          h("span", null,
            h("i", { class: "dot", style: "background:" + colorMap.get(y) }),
            "سال " + toFaDigits(y))
        )
      ),
      h("div", { class: "chart-scroll" }, svg)
    );

    const insightsCard = h("div", { class: "card" },
      h("h2", { class: "section-title" }, "الگوی فصلی فروش"),
      h("div", { class: "kv" }, h("span", { class: "k" }, "پرفروش‌ترین ماه‌ها (میانگین)"), h("span", { class: "bal-creditor" }, bestMonths)),
      h("div", { class: "kv" }, h("span", { class: "k" }, "کم‌فروش‌ترین ماه‌ها (میانگین)"), h("span", { class: "bal-debtor" }, worstMonths)),
      ...(activeYears.length >= 2
        ? [
            h("div", { class: "kv" }, h("span", { class: "k" }, "باثبات‌ترین ماه در سال‌ها"), h("span", null, steadiest)),
            h("div", { class: "kv" }, h("span", { class: "k" }, "پرنوسان‌ترین ماه در سال‌ها"), h("span", null, mostVariable)),
          ]
        : [h("div", { class: "hint" }, "برای تحلیل ثبات و تغییر بین سال‌ها، حداقل دو سال داده نیاز است.")])
    );

    const tableCard = h("div", { class: "card table-wrap" },
      h("h2", { class: "section-title" }, "جدول مقایسهٔ ماه به ماه (فروش خالص)"),
      h("table", { class: "items" },
        h("thead", null, h("tr", null,
          h("th", null, "ماه"),
          ...activeYears.map((y) => h("th", null, toFaDigits(y))),
          ...(activeYears.length >= 2 ? [h("th", null, "میانگین"), h("th", null, "تغییر اخیر")] : [])
        )),
        h("tbody", null,
          ...monthStats.map((m) =>
            h("tr", null,
              h("td", null, m.name),
              ...m.vals.map((v) => h("td", null, v === 0 ? "—" : formatMoney(v))),
              ...(activeYears.length >= 2
                ? [
                    h("td", null, m.avg === 0 ? "—" : formatMoney(m.avg)),
                    h("td", {
                      class: m.yoyPct === null ? "" : m.yoyPct >= 0 ? "bal-creditor" : "bal-debtor",
                    }, m.yoyPct === null ? "—" : (m.yoyPct > 0 ? "+" : m.yoyPct < 0 ? "−" : "") + toFaDigits(Math.abs(m.yoyPct)) + "٪"),
                  ]
                : [])
            )
          )
        )
      )
    );

    contentBox.replaceChildren(chartCard, insightsCard, tableCard);
  }

  view.replaceChildren(
    h("h1", { class: "page-title" }, "مقایسهٔ فروش ماهانه در سال‌های مختلف"),
    allYears.length > 1
      ? h("div", { class: "card" },
          h("div", { class: "hint", style: "margin-top:0;margin-bottom:6px" }, "سال‌های نمایش‌داده‌شده در نمودار و جدول:"),
          h("div", { class: "chips", style: "margin-bottom:0" }, ...yearChips))
      : null,
    contentBox,
    h("a", { class: "btn btn-block", href: "#/reports" }, "بازگشت به گزارش‌ها")
  );
  draw();
}
