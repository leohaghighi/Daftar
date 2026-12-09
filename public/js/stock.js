// public/js/stock.js
// Unified Products & Stock screen ("کالا و انبار"), stock increase, and redirect from #/stock/:id.

import { api } from "./api.js";
import { renderProductForm } from "./products.js";
import { h, debounce, toFaDigits, formatQty, formatMoney, parseQty, errorText, toast, renderSubnav, saveRouteState, loadRouteState, skeletonList, t } from "./util.js";
import { todayIso } from "./jalali.js";
import { createDateField } from "./datepicker.js";

function variantTitle(productName, variantName) {
  return toFaDigits(productName) + (variantName ? " — " + toFaDigits(variantName) : "");
}

// ---------------------------------------------------------------------------
// Unified List: products + current stock of every variant
// ---------------------------------------------------------------------------
export function renderStockList(view, initialLevel = "all") {
  const stateKey = "stock:list";
  const validLvl = ["all", "low", "neg"].includes(initialLevel) ? initialLevel : "all";
  const saved = initialLevel === "all" ? loadRouteState(stateKey) : null;
  const state = saved && initialLevel === "all"
    ? { q: saved.q || "", kind: saved.kind ?? "finished", level: saved.level || "all", archived: !!saved.archived }
    : { q: "", kind: validLvl === "all" ? "finished" : "", level: validLvl, archived: false };
  const listBox = h("div", { class: "list" });
  let rows = [];

  const search = h("input", {
    type: "search", class: "search", placeholder: t("جستجوی کالا…"), value: state.q,
    oninput: debounce((e) => { state.q = e.target.value.trim(); saveRouteState(stateKey, state); draw(); }, 200),
  });
  const chipDefs = [["", t("همه")], ["raw", t("مواد اولیه")], ["finished", t("محصولات نهایی")]];
  const chipButtons = chipDefs.map(([kind, label]) =>
    h("button", {
      type: "button", class: "chip" + (kind === state.kind ? " active" : ""),
      onclick: () => {
        state.kind = kind;
        chipButtons.forEach((b, i) => b.classList.toggle("active", chipDefs[i][0] === kind));
        draw();
      },
    }, label)
  );

  const archivedBox = h("input", {
    type: "checkbox",
    onchange: (e) => { state.archived = e.target.checked; draw(); },
  });

  view.replaceChildren(
    renderSubnav([["stock", "#/stock", t("کالا و انبار")], ["increase", "#/stock/increase", t("موجودی")], ["bulk", "#/products/bulk-price", t("تغییر قیمت")]], "stock"),
    h("h1", { class: "page-title" }, t("کالا و انبار")),
    h("div", { class: "toolbar" }, search,
      h("a", { class: "btn btn-primary btn-small", href: "#/products/new" }, t("+ کالای جدید"))),
    h("div", { class: "chips" }, chipButtons),
    h("div", { class: "chips" }, ...[["all", t("همه موجودی‌ها")], ["low", t("ناموجود و منفی (≤ ۰)")], ["neg", t("فقط منفی (< ۰)")]].map(([lvl, label], idx, arr) =>
      h("button", {
        type: "button", class: "chip" + (lvl === state.level ? " active" : ""),
        onclick: (e) => {
          state.level = lvl;
          e.currentTarget.parentElement.querySelectorAll(".chip").forEach((b, i) => b.classList.toggle("active", arr[i][0] === lvl));
          draw();
        },
      }, label)
    )),
    h("label", { class: "check-row" }, archivedBox, t("نمایش کالاهای بایگانی‌شده")),
    listBox
  );

  function draw() {
    saveRouteState(stateKey, state);
    const q = state.q.replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
    const shown = rows.filter((r) => {
      if (!state.archived && !r.active) return false;
      if (state.kind && r.kind !== state.kind) return false;
      if (state.level === "low" && r.qty > 0) return false;
      if (state.level === "neg" && r.qty >= 0) return false;
      if (q && !(r.productName + " " + r.variantName).includes(q)) return false;
      return true;
    });
    if (shown.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, t("کالایی با این مشخصات پیدا نشد.")));
      return;
    }
    listBox.replaceChildren(...shown.map((r) => {
      const subParts = [r.kind === "raw" ? t("ماده اولیه") : t("محصول نهایی")];
      if (r.price > 0) subParts.push(formatMoney(r.price));
      return h("a", {
        class: "item" + (r.active ? "" : " item-off"),
        href: "#/products/" + r.productId + (r.variantName ? "?variant=" + r.variantId : ""),
      },
        h("div", null,
          h("div", { class: "item-title" }, variantTitle(r.productName, r.variantName)),
          h("div", { class: "item-sub" }, subParts.join(" · "))),
        h("div", { class: "item-side" },
          h("div", { class: "stock-qty" + (r.qty < 0 ? " neg" : r.qty === 0 ? " zero" : "") },
            formatQty(r.qty) + " " + toFaDigits(r.unit)),
          !r.active ? h("div", null, h("span", { class: "badge" }, t("بایگانی"))) : null)
      );
    }));
  }

  (async () => {
    listBox.replaceChildren(...skeletonList(5));
    const [products, stock] = await Promise.all([api("/api/products?archived=1"), api("/api/stock")]);
    const failed = [products, stock].find((r) => !r.ok);
    if (failed) {
      listBox.replaceChildren(h("div", { class: "empty" }, errorText(failed.error)));
      return;
    }
    const qtyByVariant = new Map(stock.stock.map((s) => [s.variant_id, s.qty_milli]));
    rows = [];
    for (const p of products.products) {
      const price = p.kind === "raw" ? p.default_purchase_price : p.default_sale_price;
      for (const v of p.variants) {
        const qty = qtyByVariant.get(v.id) || 0;
        const active = !!(p.active && v.active);
        rows.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantName: v.name,
          unit: p.unit,
          kind: p.kind,
          price,
          active,
          qty,
        });
      }
    }
    rows.sort((a, b) => a.productName.localeCompare(b.productName, "fa") || a.variantName.localeCompare(b.variantName, "fa"));
    if (rows.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, t("هنوز کالایی ثبت نشده است. با دکمه‌ی «کالای جدید» شروع کنید.")));
      return;
    }
    draw();
  })();
}

export async function renderStockIncrease(view) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری کالاها…")));
  const [result, stockRes] = await Promise.all([api("/api/products"), api("/api/stock")]);
  if (!result.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(result.error)),
      h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت")));
    return;
  }
  const stockMap = new Map();
  if (stockRes.ok) {
    for (const s of stockRes.stock) stockMap.set(s.variant_id, s.qty_milli);
  }
  const variants = [];
  for (const product of result.products) {
    for (const variant of product.variants) {
      if (!variant.active) continue;
      variants.push({
        id: variant.id,
        name: variantTitle(product.name, variant.name),
        unit: product.unit,
        currentQtyMilli: stockMap.get(variant.id) || 0,
      });
    }
  }
  if (!variants.length) {
    view.replaceChildren(
      renderSubnav([["stock", "#/stock", t("کالا و انبار")], ["increase", "#/stock/increase", t("موجودی")], ["bulk", "#/products/bulk-price", t("تغییر قیمت")]], "increase"),
      h("h1", { class: "page-title" }, t("موجودی")),
      h("div", { class: "empty" }, t("ابتدا کالا و تنوع‌های آن را ثبت کنید.")),
      h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت به کالا و انبار"))
    );
    return;
  }

  let mode = "increase"; // increase | adjust
  const modeContent = h("div");
  const modeBtns = [["increase", t("افزایش موجودی")], ["adjust", t("تعدیل موجودی")]].map(([val, label]) =>
    h("button", {
      type: "button",
      class: "seg-switch-btn" + (mode === val ? " active" : ""),
      onclick: () => {
        if (mode === val) return;
        mode = val;
        modeBtns.forEach((b, i) => b.classList.toggle("active", (i === 0 ? "increase" : "adjust") === mode));
        drawMode();
      },
    }, label)
  );

  function renderIncreaseMode() {
    const rows = [];
    const rowBox = h("div");
    function drawRows() {
      rowBox.replaceChildren(...rows.map((row, index) =>
        h("div", { class: "line-card" },
          h("label", null, t("کالا")),
          h("select", { value: String(row.variantId), onchange: (e) => { row.variantId = Number(e.target.value); } },
            variants.map((v) => h("option", { value: String(v.id) }, v.name + " — " + toFaDigits(v.unit)))),
          h("div", { class: "row" },
            h("div", null, h("label", null, t("تعداد")), h("input", {
              type: "text", inputmode: "decimal", autocomplete: "off", placeholder: t("۰"),
              value: row.qty, oninput: (e) => { row.qty = e.target.value; },
            })),
            h("button", { type: "button", class: "btn btn-danger btn-small", disabled: rows.length === 1,
              onclick: () => { rows.splice(index, 1); drawRows(); } }, t("حذف")))
        )
      ));
    }
    function addRow() {
      const next = variants.find((variant) => !rows.some((row) => row.variantId === variant.id)) || variants[0];
      rows.push({ variantId: next.id, qty: "" });
      drawRows();
    }
    addRow();
    const dateField = createDateField(todayIso());
    const noteInput = h("input", { type: "text", autocomplete: "off", placeholder: t("مثلاً: موجودی اول دوره") });
    const msg = h("div", { class: "msg bad" });
    const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ثبت افزایش موجودی"));
    const form = h("form", { class: "card", autocomplete: "off" },
      h("p", { class: "note" }, t("برای هر قلم مقدار اضافه‌شده را وارد کنید. همه‌ی ردیف‌ها با هم ثبت می‌شوند.")),
      rowBox,
      h("button", { type: "button", class: "btn btn-small", onclick: addRow }, t("+ افزودن کالا")),
      h("label", null, t("تاریخ")), dateField.el,
      h("label", null, t("توضیحات (اختیاری)")), noteInput,
      saveButton, msg);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const items = [];
      const seen = new Set();
      for (const row of rows) {
        const qty = parseQty(row.qty);
        if (!Number.isInteger(row.variantId) || Number.isNaN(qty) || qty < 1) {
          msg.className = "msg bad"; msg.textContent = t("برای هر کالا تعداد معتبر و بیشتر از صفر وارد کنید."); return;
        }
        if (seen.has(row.variantId)) {
          msg.className = "msg bad"; msg.textContent = t("هر کالا را فقط یک‌بار انتخاب کنید."); return;
        }
        seen.add(row.variantId);
        items.push({ variantId: row.variantId, qtyMilli: qty });
      }
      saveButton.disabled = true; msg.className = "msg ok"; msg.textContent = t("لطفاً صبر کنید…");
      const saved = await api("/api/stock/increase", "POST", { items, date: dateField.getIso(), note: noteInput.value });
      saveButton.disabled = false;
      if (!saved.ok) { msg.className = "msg bad"; msg.textContent = errorText(saved.error); return; }
      toast("افزایش موجودی ثبت شد"); location.hash = "#/stock";
    });
    return form;
  }

  function renderAdjustMode() {
    const rows = [];
    const rowBox = h("div");
    function findV(id) { return variants.find((v) => v.id === id) || variants[0]; }
    function drawRows() {
      rowBox.replaceChildren(...rows.map((row, index) => {
        const v = findV(row.variantId);
        const diffEl = h("div", { class: "hint", style: "margin-top:4px" });
        function updateDiff() {
          const n = parseQty(row.qty);
          if (row.qty.trim() === "" || Number.isNaN(n)) {
            diffEl.textContent = t("موجودی فعلی: ") + formatQty(v.currentQtyMilli) + " " + toFaDigits(v.unit);
            return;
          }
          const d = n - v.currentQtyMilli;
          diffEl.textContent = t("موجودی فعلی: ") + formatQty(v.currentQtyMilli) + t(" · تغییر: ") +
            (d === 0 ? t("بدون تغییر") : (d > 0 ? "+" : "−") + formatQty(Math.abs(d)));
        }
        updateDiff();
        return h("div", { class: "line-card" },
          h("label", null, t("کالا")),
          h("select", {
            value: String(row.variantId),
            onchange: (e) => {
              row.variantId = Number(e.target.value);
              const nv = findV(row.variantId);
              row.qty = formatQty(nv.currentQtyMilli).replace(/٫/g, "/");
              drawRows();
            },
          }, variants.map((it) => h("option", { value: String(it.id) }, it.name + " — " + toFaDigits(it.unit)))),
          diffEl,
          h("div", { class: "row" },
            h("div", null, h("label", null, t("موجودی واقعی جدید")), h("input", {
              type: "text", inputmode: "decimal", autocomplete: "off", placeholder: t("۰"),
              value: row.qty,
              oninput: (e) => { row.qty = e.target.value; updateDiff(); },
            })),
            h("button", { type: "button", class: "btn btn-danger btn-small", disabled: rows.length === 1,
              onclick: () => { rows.splice(index, 1); drawRows(); } }, t("حذف")))
        );
      }));
    }
    function addRow() {
      const next = variants.find((variant) => !rows.some((row) => row.variantId === variant.id)) || variants[0];
      rows.push({ variantId: next.id, qty: formatQty(next.currentQtyMilli).replace(/٫/g, "/") });
      drawRows();
    }
    addRow();
    const dateField = createDateField(todayIso());
    const noteInput = h("input", { type: "text", autocomplete: "off", placeholder: t("مثلاً: انبارگردانی") });
    const msg = h("div", { class: "msg bad" });
    const saveButton = h("button", { type: "submit", class: "btn btn-primary btn-block" }, t("ثبت تعدیل گروهی موجودی"));
    const form = h("form", { class: "card", autocomplete: "off" },
      h("p", { class: "note" }, t("موجودی واقعی هر کالا را وارد کنید؛ برنامه خودش اختلاف را محاسبه و ثبت می‌کند.")),
      rowBox,
      h("button", { type: "button", class: "btn btn-small", onclick: addRow }, t("+ افزودن کالا")),
      h("label", null, t("تاریخ")), dateField.el,
      h("label", null, t("توضیحات (اختیاری)")), noteInput,
      saveButton, msg);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const items = [];
      const seen = new Set();
      for (const row of rows) {
        const qty = parseQty(row.qty);
        if (!Number.isInteger(row.variantId) || Number.isNaN(qty)) {
          msg.className = "msg bad"; msg.textContent = t("برای هر کالا مقدار معتبر وارد کنید."); return;
        }
        if (seen.has(row.variantId)) {
          msg.className = "msg bad"; msg.textContent = t("هر کالا را فقط یک‌بار انتخاب کنید."); return;
        }
        seen.add(row.variantId);
        items.push({ variantId: row.variantId, newQtyMilli: qty });
      }
      saveButton.disabled = true; msg.className = "msg ok"; msg.textContent = t("لطفاً صبر کنید…");
      const saved = await api("/api/stock/adjust-bulk", "POST", { items, date: dateField.getIso(), note: noteInput.value });
      saveButton.disabled = false;
      if (!saved.ok) { msg.className = "msg bad"; msg.textContent = errorText(saved.error); return; }
      toast("تعدیل موجودی ثبت شد"); location.hash = "#/stock";
    });
    return form;
  }

  function drawMode() {
    modeContent.replaceChildren(mode === "increase" ? renderIncreaseMode() : renderAdjustMode());
  }
  drawMode();

  view.replaceChildren(
    renderSubnav([["stock", "#/stock", t("کالا و انبار")], ["increase", "#/stock/increase", t("موجودی")], ["bulk", "#/products/bulk-price", t("تغییر قیمت")]], "increase"),
    h("h1", { class: "page-title" }, t("موجودی")),
    h("div", { class: "seg-switch" }, ...modeBtns),
    modeContent,
    h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت به کالا و انبار"))
  );
}

// ---------------------------------------------------------------------------
// Detail: delegates to unified product + stock detail screen
// ---------------------------------------------------------------------------
export async function renderStockDetail(view, variantId) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const res = await api("/api/stock/" + variantId);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/stock" }, t("بازگشت"))
    );
    return;
  }
  return renderProductForm(view, String(res.variant.product_id), variantId);
}
