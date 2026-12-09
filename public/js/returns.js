// public/js/returns.js
// Sales returns screens: list (with sort & filters), create (with product picker, customer history & void+recreate), detail (void, PDF/PNG).

import { api } from "./api.js";
import { h, toFaDigits, jalaliText, formatMoney, formatAmount, formatQty, parseMoneyInput, parseQty, currencyLabel, errorText, toast, getAppDefaults, renderSubnav, debounce, normalizeDigits, saveRouteState, loadRouteState, createSearchToggle, skeletonList, confirmModal } from "./util.js";
import { openReturnOutput } from "./print.js";
import { JALALI_MONTHS, isoToJalali, isoToJalaliParts, todayIso } from "./jalali.js";
import { createDateField } from "./datepicker.js";
import { createPartyPicker, PICK_ERROR } from "./party-picker.js";
import { createProductPicker } from "./product-picker.js";
import { moneyWords } from "./money-hint.js";

function returnNumber(ret) {
  return toFaDigits(ret.fiscal_year + "-" + String(ret.number).padStart(3, "0"));
}


function variantLabel(p, v) {
  return toFaDigits(p.name) + (v.name ? " — " + toFaDigits(v.name) : "");
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------
export function renderReturnList(view) {
  const listBox = h("div", { class: "list" });
  const countEl = h("div", { class: "hint", style: "margin-bottom:6px" });

  let allReturns = [];
  let hasMore = false;
  let loadingMore = false;
  const stateKey = "returns:list";
  const saved = loadRouteState(stateKey);
  const filters = {
    q: saved?.q || "",
    sort: saved?.sort || "date_desc",
    status: saved?.status !== undefined ? saved.status : "active",
    year: saved?.year || "",
    month: saved?.month || "",
  };
  const searchToggle = createSearchToggle({
    value: filters.q,
    placeholder: "جستجوی نام مشتری یا شماره مرجوعی…",
    onInput: debounce((val) => { filters.q = val.trim(); saveRouteState(stateKey, filters); applyFilters(); }, 150),
  });

  const sortSelect = h("select", {
    value: filters.sort,
    onchange: (e) => { filters.sort = e.target.value; saveRouteState(stateKey, filters); applyFilters(); },
  },
    h("option", { value: "date_desc" }, "جدیدترین تاریخ"),
    h("option", { value: "date_asc" }, "قدیمی‌ترین تاریخ"),
    h("option", { value: "num_desc" }, "شماره مرجوعی (بیشترین)"),
    h("option", { value: "num_asc" }, "شماره مرجوعی (کمترین)"),
    h("option", { value: "total_desc" }, "بیشترین مبلغ"),
    h("option", { value: "total_asc" }, "کمترین مبلغ")
  );

  const statusSelect = h("select", {
    value: filters.status,
    onchange: (e) => { filters.status = e.target.value; saveRouteState(stateKey, filters); applyFilters(); },
  },
    h("option", { value: "" }, "همه وضعیت‌ها"),
    h("option", { value: "active" }, "فعال"),
    h("option", { value: "void" }, "باطل‌شده")
  );

  const yearSelect = h("select", {
    value: filters.year,
    onchange: (e) => { filters.year = e.target.value; saveRouteState(stateKey, filters); loadReturns(true); },
  }, h("option", { value: "" }, "همه سال‌ها"));

  const monthSelect = h("select", {
    value: filters.month,
    onchange: (e) => { filters.month = e.target.value; saveRouteState(stateKey, filters); applyFilters(); },
  },
    h("option", { value: "" }, "همه ماه‌ها"),
    ...JALALI_MONTHS.map((m, i) => h("option", { value: String(i + 1) }, m))
  );

  const filterPanel = h("div", { class: "card", hidden: true },
    h("label", { style: "margin-top:0" }, "مرتب‌سازی بر اساس"), sortSelect,
    h("div", { class: "row" },
      h("div", null, h("label", null, "سال"), yearSelect),
      h("div", null, h("label", null, "ماه"), monthSelect)),
    h("label", null, "وضعیت"), statusSelect,
    h("button", {
      type: "button",
      class: "btn btn-small btn-block",
      onclick: () => {
        const yearChanged = filters.year !== "";
        filters.sort = "date_desc"; filters.status = ""; filters.year = ""; filters.month = "";
        sortSelect.value = "date_desc"; statusSelect.value = ""; yearSelect.value = ""; monthSelect.value = "";
        saveRouteState(stateKey, filters);
        if (yearChanged) loadReturns(true); else applyFilters();
      },
    }, "پاک کردن فیلترها")
  );

  const toggleBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => { filterPanel.hidden = !filterPanel.hidden; },
  }, "فیلتر و مرتب‌سازی");

  view.replaceChildren(
    renderSubnav([["sale", "#/invoices/sale", "فاکتور فروش"], ["purchase", "#/invoices/purchase", "فاکتور خرید"], ["shipping", "#/invoices/shipping", "وضعیت ارسال"], ["returns", "#/returns", "مرجوعی فروش"]], "returns"),
    h("h1", { class: "page-title" }, "مرجوعی فروش"),
    h("div", { class: "toolbar" },
      searchToggle.button,
      h("a", { class: "btn btn-primary btn-small", href: "#/returns/new" }, "+ ثبت مرجوعی جدید"),
      toggleBtn),
    searchToggle.bar,
    filterPanel,
    countEl,
    listBox
  );

  function applyFilters() {
    let rows = allReturns.filter((r) => {
      if (filters.status && r.status !== filters.status) return false;
      const jp = isoToJalaliParts(r.return_date);
      if (filters.year && (!jp || String(jp[0]) !== filters.year)) return false;
      if (filters.month && (!jp || String(jp[1]) !== filters.month)) return false;
      if (filters.q) {
        const q = normalizeDigits(filters.q).toLowerCase();
        const hay = normalizeDigits((r.party_name || "") + " " + returnNumber(r)).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    rows = rows.slice().sort((a, b) => {
      if (filters.sort === "date_asc") return a.return_date < b.return_date ? -1 : a.return_date > b.return_date ? 1 : a.id - b.id;
      if (filters.sort === "num_desc") return (b.fiscal_year - a.fiscal_year) || (b.number - a.number);
      if (filters.sort === "num_asc") return (a.fiscal_year - b.fiscal_year) || (a.number - b.number);
      if (filters.sort === "total_desc") return b.total - a.total;
      if (filters.sort === "total_asc") return a.total - b.total;
      return a.return_date > b.return_date ? -1 : a.return_date < b.return_date ? 1 : b.id - a.id;
    });

    countEl.textContent = "نمایش " + toFaDigits(rows.length) + " از " + toFaDigits(allReturns.length) + " مرجوعی" + (hasMore ? " (موارد بیشتر موجود است)" : "");
    if (rows.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, "مرجوعی‌ای با این فیلتر پیدا نشد."));
      return;
    }
    listBox.replaceChildren(
      ...rows.map((r) =>
        h("a", { class: "item" + (r.status === "void" ? " item-off" : ""), href: "#/returns/" + r.id },
          h("div", null,
            h("div", { class: "item-title" }, "مرجوعی " + returnNumber(r)),
            h("div", { class: "item-sub" }, toFaDigits(r.party_name) + " · " + jalaliText(r.return_date))),
          h("div", { class: "item-side" },
            formatMoney(r.total),
            r.status === "void" ? h("div", null, h("span", { class: "badge void" }, "باطل")) : null)
        )
      ),
      ...(hasMore
        ? [h("button", {
            type: "button",
            class: "btn btn-block",
            disabled: loadingMore,
            onclick: () => loadReturns(false),
          }, loadingMore ? "در حال دریافت…" : "نمایش بیشتر")]
        : [])
    );
  }

  function refreshPartyOptions() {
    const prev = filters.party;
    const partyMap = new Map();
    for (const r of allReturns) {
      if (!partyMap.has(r.party_id)) partyMap.set(r.party_id, r.party_name);
    }
    const partyEntries = Array.from(partyMap.entries()).sort((a, b) => a[1].localeCompare(b[1], "fa"));
    partySelect.replaceChildren(
      h("option", { value: "" }, "همه مشتریان"),
      ...partyEntries.map(([id, name]) => h("option", { value: String(id) }, toFaDigits(name)))
    );
    if (prev && partyMap.has(Number(prev))) partySelect.value = prev;
    else { partySelect.value = ""; filters.party = ""; }
  }

  async function loadReturns(reset) {
    if (loadingMore) return;
    if (reset) {
      allReturns = [];
      hasMore = false;
      listBox.replaceChildren(...skeletonList(5));
    } else {
      loadingMore = true;
      applyFilters();
    }
    const qs = new URLSearchParams({ limit: "100", offset: String(allReturns.length) });
    if (filters.year) qs.set("year", filters.year);
    const res = await api("/api/returns?" + qs.toString());
    loadingMore = false;
    if (!res.ok) {
      if (reset) listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      else toast(errorText(res.error));
      return;
    }
    if (reset) allReturns = res.returns;
    else allReturns = allReturns.concat(res.returns);
    hasMore = !!res.hasMore;

    const years = Array.isArray(res.years) ? res.years : [];
    const curYear = filters.year;
    yearSelect.replaceChildren(
      h("option", { value: "" }, "همه سال‌ها"),
      ...years.map((y) => h("option", { value: String(y) }, toFaDigits(y)))
    );
    yearSelect.value = curYear;

    if (allReturns.length === 0) {
      countEl.textContent = "";
      listBox.replaceChildren(h("div", { class: "empty" }, filters.year ? "مرجوعی‌ای در این سال ثبت نشده است." : "هنوز برگهٔ مرجوعی ثبت نشده است."));
      return;
    }

    applyFilters();
  }

  loadReturns(true);
}

// ---------------------------------------------------------------------------
// Form (create / void-and-recreate)
// ---------------------------------------------------------------------------
export async function renderReturnForm(view, recreateId = null, prefillPartyId = null) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const calls = [api("/api/parties?role=customer"), api("/api/products?kind=finished")];
  if (recreateId) calls.push(api("/api/returns/" + recreateId));
  const [partiesRes, productsRes, oldRes] = await Promise.all(calls);
  const failed = [partiesRes, productsRes, oldRes].find((r) => r && !r.ok);
  if (failed) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(failed.error)),
      h("a", { class: "btn btn-block", href: "#/returns" }, "بازگشت")
    );
    return;
  }

  const allProducts = productsRes.products || [];
  const choices = [];
  const choiceById = new Map();
  for (const p of allProducts) {
    for (const v of p.variants) {
      if (!v.active) continue;
      const opt = { variantId: v.id, label: variantLabel(p, v), unit: p.unit, price: p.default_sale_price || 0 };
      choices.push(opt);
      choiceById.set(v.id, opt);
    }
  }
  if (choices.length === 0) {
    view.replaceChildren(
      h("div", { class: "empty" }, "ابتدا باید حداقل یک محصول نهایی ثبت کنید."),
      h("a", { class: "btn btn-block", href: "#/products/new" }, "+ کالای جدید")
    );
    return;
  }

  const oldRet = oldRes ? oldRes.ret : null;
  const oldItems = oldRes ? oldRes.items : null;

  let customerHistory = {};
  const lines = [];
  const linesBox = h("div");
  const totalBox = h("div", { class: "totals" });
  const stickyTotalVal = h("span", null, "۰");
  const stickyTotalBar = h("div", { class: "sticky-total-bar" },
    h("span", null, "جمع نهایی مرجوعی"),
    stickyTotalVal
  );

  const partyPicker = createPartyPicker({
    parties: partiesRes.parties || [],
    required: true,
    initial: oldRet && oldRet.party_id ? (partiesRes.parties || []).find((p) => p.id === oldRet.party_id) || null : null,
    onChange: async (party) => {
      if (!party) {
        customerHistory = {};
        refreshAllLines(false);
        return;
      }
      const hRes = await api("/api/returns/customer-history?partyId=" + party.id);
      customerHistory = hRes.ok ? hRes.history : {};
      refreshAllLines(true);
    },
  });

  if (oldRet && oldRet.party_id) {
    const hRes = await api("/api/returns/customer-history?partyId=" + oldRet.party_id);
    if (hRes.ok) customerHistory = hRes.history;
  }

  const dateField = createDateField(oldRet ? oldRet.return_date : todayIso());
  const noteInput = h("textarea", { placeholder: "توضیحات کلی مرجوعی (در چاپ نمایش داده می‌شود)…" }, oldRet ? toFaDigits(oldRet.note) : "");
  let showReturnNote = !!(oldRet && oldRet.note && oldRet.note.trim());
  const noteBox = h("div", { hidden: !showReturnNote, style: "margin-top:6px" }, h("label", { style: "margin-top:0" }, "توضیحات مرجوعی"), noteInput);
  const noteToggleBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: () => {
      showReturnNote = !showReturnNote;
      noteBox.hidden = !showReturnNote;
      noteToggleBtn.textContent = showReturnNote ? "بستن توضیحات مرجوعی" : (noteInput.value.trim() ? "توضیحات مرجوعی (دارد)" : "+ توضیحات مرجوعی");
      if (showReturnNote) noteInput.focus();
    },
  }, showReturnNote ? "بستن توضیحات مرجوعی" : "+ توضیحات مرجوعی");

  const privateNoteInput = h("textarea", { placeholder: "یادداشت شخصی (فقط در جزئیات نمایش داده می‌شود و چاپ نمی‌شود)…" }, oldRet ? toFaDigits(oldRet.private_note || "") : "");
  let showPrivateNote = !!(oldRet && oldRet.private_note && oldRet.private_note.trim());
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
  const msg = h("div", { class: "msg bad" });
  const saveBtn = h("button", { type: "submit", class: "btn btn-primary btn-block" }, "ثبت مرجوعی");

  function refreshAllLines(fillPrices) {
    lines.forEach((l) => l.refreshHistory(fillPrices));
    recalcTotals();
  }

  function recalcTotals() {
    let total = 0;
    for (const l of lines) {
      const q = parseQty(l.qtyInput.value);
      const p = parseMoneyInput(l.priceInput.value);
      const credited = l.condition === "healthy" || l.creditBox.checked;
      const lt = (!Number.isNaN(q) && !Number.isNaN(p) && q > 0 && credited)
        ? Math.round((q * p) / 1000)
        : 0;
      total += lt;
    }
    totalBox.replaceChildren(
      h("div", { class: "tline grand" },
        h("span", null, "جمع کل بستانکاری مشتری"),
        h("span", null, formatMoney(total)))
    );
    stickyTotalVal.textContent = formatMoney(total);
  }

  function addLine(preset = null) {
    const initVid = preset && choiceById.has(preset.variant_id) ? preset.variant_id : null;
    const qtyInput = h("input", {
      type: "text", inputmode: "decimal",
      value: preset ? formatQty(preset.qty_milli) : "۱",
      placeholder: "۱",
    });
    const priceInput = h("input", {
      type: "text", inputmode: "numeric",
      value: preset && preset.unit_price > 0 ? formatAmount(preset.unit_price) : "",
      placeholder: "۰",
    });
    const priceWords = moneyWords(priceInput);
    const histHint = h("div", { class: "stock-note" });
    const qtyWarn = h("div", { class: "stock-note warn" });
    const lineTotalEl = h("div", { class: "line-total" });

    const condHealthy = h("button", { type: "button", class: "chip active" }, "سالم (برگشت به انبار)");
    const condDamaged = h("button", { type: "button", class: "chip" }, "آسیب‌دیده (بدون برگشت به انبار)");
    const creditBox = h("input", { type: "checkbox", checked: preset ? !!preset.credit_customer : getAppDefaults().default_return_credit_damaged });
    const creditWrap = h("label", { class: "check-row", hidden: true },
      creditBox, "کسر مبلغ از حساب مشتری (به عهدهٔ کارگاه)");

    const itemNoteVal = preset && preset.note ? toFaDigits(preset.note) : "";
    const line = {
      variantId: initVid,
      condition: preset ? preset.condition : "healthy",
      qtyInput,
      priceInput,
      creditBox,
      note: itemNoteVal,
      showNote: !!(itemNoteVal && itemNoteVal.trim()),
      refreshHistory,
    };
    const itemNoteInput = h("input", {
      type: "text", autocomplete: "off", placeholder: "توضیحات این ردیف (اختیاری)…",
      value: line.note,
      oninput: (e) => { line.note = e.target.value; },
    });
    const itemNoteBox = h("div", { class: "line-note-box", hidden: !line.showNote }, itemNoteInput);
    const itemNoteBtn = h("button", {
      type: "button",
      class: "btn btn-small",
      onclick: () => {
        line.showNote = !line.showNote;
        itemNoteBox.hidden = !line.showNote;
        itemNoteBtn.textContent = line.showNote ? "بستن توضیحات" : (line.note && line.note.trim() ? "توضیحات (دارد)" : "+ توضیحات");
        if (line.showNote) itemNoteInput.focus();
      },
    }, line.showNote ? "بستن توضیحات" : (line.note && line.note.trim() ? "توضیحات (دارد)" : "+ توضیحات"));

    const productPicker = createProductPicker({
      choices,
      initialVariantId: initVid,
      onChange: (choice) => {
        line.variantId = choice.variantId;
        refreshHistory(true);
        recalcTotals();
      },
    });

    function setCondition(next) {
      line.condition = next;
      condHealthy.classList.toggle("active", next === "healthy");
      condDamaged.classList.toggle("active", next === "damaged");
      creditWrap.hidden = next !== "damaged";
      updateLineTotal();
      recalcTotals();
    }
    condHealthy.onclick = () => setCondition("healthy");
    condDamaged.onclick = () => setCondition("damaged");
    creditBox.onchange = () => { updateLineTotal(); recalcTotals(); };

    function updateQtyWarning() {
      const info = line.variantId ? customerHistory[line.variantId] : null;
      const q = parseQty(qtyInput.value);
      if (info && info.soldQtyMilli > 0 && !Number.isNaN(q) && q > info.remainingQtyMilli) {
        const opt = choiceById.get(line.variantId);
        const u = opt ? " " + toFaDigits(opt.unit) : "";
        qtyWarn.textContent = "هشدار: مقدار مرجوعی از ماندهٔ قابل برگشت (" + formatQty(Math.max(0, info.remainingQtyMilli)) + u + ") بیشتر است.";
      } else {
        qtyWarn.textContent = "";
      }
    }

    function updateLineTotal() {
      const q = parseQty(qtyInput.value);
      const p = parseMoneyInput(priceInput.value);
      const credited = line.condition === "healthy" || creditBox.checked;
      if (!credited) {
        lineTotalEl.textContent = "بستانکاری مشتری: ۰ (به عهدهٔ مشتری)";
      } else if (!Number.isNaN(q) && !Number.isNaN(p) && q > 0) {
        lineTotalEl.textContent = "جمع ردیف: " + formatMoney(Math.round((q * p) / 1000));
      } else {
        lineTotalEl.textContent = "";
      }
    }

    function refreshHistory(fillPrice) {
      if (!line.variantId) {
        histHint.className = "stock-note";
        histHint.textContent = "";
        updateQtyWarning();
        updateLineTotal();
        return;
      }
      const party = partyPicker.getSelected();
      const info = customerHistory[line.variantId];
      if (!party) {
        histHint.className = "stock-note";
        histHint.textContent = "ابتدا مشتری را انتخاب کنید تا قیمت خرید قبلی بررسی شود.";
      } else if (info && info.soldQtyMilli > 0) {
        const opt = choiceById.get(line.variantId);
        const u = opt ? " " + toFaDigits(opt.unit) : "";
        histHint.className = "stock-note";
        histHint.textContent = "آخرین نرخ مؤثر مشتری: " + formatMoney(info.lastEffectivePrice) +
          " · قابل برگشت: " + formatQty(Math.max(0, info.remainingQtyMilli)) + u;
        if (fillPrice) {
          priceInput.value = info.lastEffectivePrice > 0 ? formatAmount(info.lastEffectivePrice) : "";
          priceWords.refresh();
        }
      } else {
        histHint.className = "stock-note warn";
        histHint.textContent = "این مشتری سابقهٔ خرید این کالا را ندارد؛ مبلغ را دستی وارد کنید.";
        if (fillPrice) {
          priceInput.value = "";
          priceWords.refresh();
        }
      }
      updateQtyWarning();
      updateLineTotal();
    }

    qtyInput.oninput = () => { updateQtyWarning(); updateLineTotal(); recalcTotals(); };
    priceInput.oninput = () => { updateLineTotal(); recalcTotals(); };
    priceInput.onblur = () => {
      const n = parseMoneyInput(priceInput.value);
      if (!Number.isNaN(n)) {
        priceInput.value = n > 0 ? formatAmount(n) : "";
        priceWords.refresh();
      }
    };

    const removeBtn = h("button", {
      type: "button",
      class: "btn btn-danger btn-small",
      onclick: () => {
        if (lines.length === 1) return;
        const idx = lines.indexOf(line);
        if (idx >= 0) lines.splice(idx, 1);
        card.remove();
        recalcTotals();
      },
    }, "حذف ردیف");

    const card = h("div", { class: "line-card" },
      h("label", null, "کالا / تنوع"), productPicker.el,
      histHint,
      h("div", { class: "row" },
        h("div", null, h("label", null, "مقدار"), qtyInput),
        h("div", null, h("label", null, "قیمت واحد (" + currencyLabel() + ")"), priceInput, priceWords)
      ),
      qtyWarn,
      h("label", null, "وضعیت کالا"),
      h("div", { class: "seg" }, condHealthy, condDamaged),
      creditWrap,
      itemNoteBox,
      lineTotalEl,
      h("div", { class: "line-actions" }, itemNoteBtn, removeBtn)
    );

    lines.push(line);
    linesBox.append(card);
    setCondition(line.condition);
    refreshHistory(!preset);
  }

  if (oldItems && oldItems.length > 0) {
    oldItems.forEach((it) => addLine(it));
  } else {
    addLine();
  }
  recalcTotals();

  const form = h("form", { class: "card", autocomplete: "off" },
    h("label", null, "مشتری"), partyPicker.el,
    h("label", null, "تاریخ مرجوعی"), dateField.el,
    h("label", null, "ردیف‌های مرجوعی"),
    linesBox,
    h("button", {
      type: "button", class: "btn btn-small",
      onclick: () => { addLine(); recalcTotals(); },
    }, "+ افزودن ردیف"),
    h("div", { class: "btn-row", style: "margin-top:12px" }, noteToggleBtn, privateNoteToggleBtn),
    noteBox,
    privateNoteBox,
    totalBox,
    saveBtn,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.className = "msg bad";
    msg.textContent = "";

    const picked = partyPicker.resolve();
    if (!picked.ok) {
      msg.textContent = PICK_ERROR;
      return;
    }
    if (!picked.party) {
      msg.textContent = errorText("party_required");
      return;
    }
    const date = dateField.getIso();
    if (!date) {
      msg.textContent = errorText("invalid_date");
      return;
    }

    const payloadItems = [];
    for (const l of lines) {
      if (!l.variantId) {
        msg.textContent = errorText("invalid_item");
        return;
      }
      const qtyMilli = parseQty(l.qtyInput.value);
      const unitPrice = parseMoneyInput(l.priceInput.value);
      if (Number.isNaN(qtyMilli) || qtyMilli <= 0) {
        msg.textContent = errorText("invalid_qty");
        return;
      }
      if (Number.isNaN(unitPrice)) {
        msg.textContent = errorText("invalid_price");
        return;
      }
      payloadItems.push({
        variantId: l.variantId,
        qtyMilli,
        unitPrice,
        condition: l.condition,
        creditCustomer: l.condition === "healthy" ? true : l.creditBox.checked,
        note: l.note || "",
      });
    }

    saveBtn.disabled = true;
    msg.className = "msg ok";
    msg.textContent = "لطفاً صبر کنید…";
    const res = await api("/api/returns", "POST", {
      partyId: picked.party.id,
      date,
      note: noteInput.value,
      privateNote: privateNoteInput.value,
      items: payloadItems,
    });
    saveBtn.disabled = false;
    if (!res.ok) {
      msg.className = "msg bad";
      msg.textContent = errorText(res.error);
      return;
    }
    toast("مرجوعی ثبت شد");
    location.hash = "#/returns/" + res.id;
  });

  view.replaceChildren(
    h("h1", { class: "page-title" }, recreateId ? "ثبت مجدد مرجوعی" : "ثبت مرجوعی فروش"),
    stickyTotalBar,
    form
  );
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------
export async function renderReturnDetail(view, id) {
  view.replaceChildren(h("div", { class: "empty" }, "در حال بارگذاری…"));
  const [res, settingsRes] = await Promise.all([api("/api/returns/" + id), api("/api/settings")]);
  if (!res.ok) {
    view.replaceChildren(
      h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/returns" }, "بازگشت")
    );
    return;
  }
  const ret = res.ret;
  const items = res.items;
  const settings = settingsRes.ok ? settingsRes.settings : {};

  const rows = items.map((it, i) => {
    const condBadge = it.condition === "healthy"
      ? h("span", { class: "badge paid" }, "سالم")
      : h("span", { class: "badge" }, it.credit_customer ? "آسیب‌دیده (کسر)" : "آسیب‌دیده (بدون کسر)");
    return h("tr", null,
      h("td", null, toFaDigits(String(i + 1))),
      h("td", null,
        toFaDigits(it.product_name) + (it.variant_name ? " — " + toFaDigits(it.variant_name) : ""),
        it.note ? h("div", { class: "hint", style: "margin-top:2px" }, toFaDigits(it.note)) : null,
        h("div", null, condBadge)),
      h("td", null, formatQty(it.qty_milli) + " " + toFaDigits(it.unit)),
      h("td", null, formatAmount(it.unit_price)),
      h("td", null, formatAmount(it.line_total))
    );
  });

  const parts = [
    h("div", { class: "card" },
      h("div", { class: "kv" },
        h("h1", { class: "page-title", style: "margin:0" }, "مرجوعی " + returnNumber(ret)),
        ret.status === "void" ? h("span", { class: "badge void" }, "باطل‌شده") : null),
      h("div", { class: "kv" }, h("span", { class: "k" }, "تاریخ"), h("span", null, jalaliText(ret.return_date))),
      h("div", { class: "kv" }, h("span", { class: "k" }, "مشتری"),
        h("a", { class: "link", href: "#/accounts/" + ret.party_id }, toFaDigits(ret.party_name))),
      ret.note ? h("div", { class: "kv" }, h("span", { class: "k" }, "توضیحات"), h("span", null, toFaDigits(ret.note))) : null,
      ret.private_note ? h("div", { class: "kv" }, h("span", { class: "k" }, "یادداشت شخصی (چاپ نمی‌شود)"), h("span", null, toFaDigits(ret.private_note))) : null
    ),
    h("div", { class: "card table-wrap" },
      h("table", { class: "items" },
        h("thead", null, h("tr", null,
          h("th", null, "ردیف"), h("th", null, "کالا"), h("th", null, "مقدار"), h("th", null, "قیمت واحد"), h("th", null, "بستانکاری"))),
        h("tbody", null, ...rows)
      ),
      h("div", { class: "totals" },
        h("div", { class: "tline grand" }, h("span", null, "جمع کل"), h("span", null, formatMoney(ret.total))))
    ),
    h("button", {
      type: "button", class: "btn btn-primary btn-block",
      onclick: () => openReturnOutput({ ...ret, items }, settings),
    }, "خروجی / PDF / تصویر")
  ];

  if (ret.status === "active") {
    parts.push(
      h("button", {
        type: "button", class: "btn btn-block",
        onclick: async () => {
          if (!(await confirmModal("این برگهٔ مرجوعی باطل و با اطلاعات قبلی فرم جدید باز شود؟"))) return;
          const v = await api("/api/returns/" + ret.id + "/void", "POST", {});
          if (!v.ok) { toast(errorText(v.error)); return; }
          toast("مرجوعی باطل شد؛ فرم جدید باز شد");
          location.hash = "#/returns/new?recreate=" + ret.id;
        },
      }, "ابطال و ثبت مجدد"),
      h("button", {
        type: "button", class: "btn btn-danger btn-block",
        onclick: async () => {
          if (!(await confirmModal("این برگهٔ مرجوعی باطل شود؟ اثر انبار و حساب مشتری برمی‌گردد."))) return;
          const v = await api("/api/returns/" + ret.id + "/void", "POST", {});
          if (!v.ok) { toast(errorText(v.error)); return; }
          toast("مرجوعی باطل شد");
          renderReturnDetail(view, ret.id);
        },
      }, "ابطال مرجوعی")
    );
  }

  parts.push(h("a", { class: "btn btn-block", href: "#/returns" }, "بازگشت به لیست مرجوعی‌ها"));
  view.replaceChildren(...parts);
}
