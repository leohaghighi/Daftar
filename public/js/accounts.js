// public/js/accounts.js
// Account screens: who owes us and whom we owe (#/accounts) and the account page / statement of
// one person (#/accounts/ID). Balance sign: positive = he owes us ("بدهکار"), negative = we owe him
// ("بستانکار").

import { api } from "./api.js";
import { h, toFaDigits, formatMoney, formatAmount, balanceLabel, errorText, debounce, renderSubnav, saveRouteState, loadRouteState, skeletonList, t } from "./util.js";
import { isoToJalali } from "./jalali.js";
import { entryDescription, invoiceRefText } from "./account-text.js";
import { openStatementOutput } from "./print.js";

// ---------------------------------------------------------------------------
// List of balances
// ---------------------------------------------------------------------------
export function renderAccountList(view, initialTab = "debtors") {
  const stateKey = "accounts:list";
  const saved = initialTab === "debtors" ? loadRouteState(stateKey) : null;
  const state = saved && initialTab === "debtors"
    ? { filter: saved.filter || "debtors", q: saved.q || "", sort: saved.sort || "amount_desc" }
    : { filter: initialTab === "creditors" ? "creditors" : "debtors", q: "", sort: "amount_desc" };
  const listBox = h("div", { class: "list" });
  const totalsBox = h("div", { class: "totals" });
  let data = null;

  const defs = [["debtors", t("بدهکارها (به ما بدهکارند)")], ["creditors", t("بستانکارها (ما بدهکاریم)")]];
  const switchBtns = defs.map(([key, label]) =>
    h("button", {
      type: "button",
      class: "seg-switch-btn" + (key === state.filter ? " active" : ""),
      onclick: () => {
        state.filter = key;
        switchBtns.forEach((b, i) => b.classList.toggle("active", defs[i][0] === key));
        draw();
      },
    }, label));

  const search = h("input", {
    type: "search", class: "search", placeholder: t("جستجوی نام…"), value: state.q,
    oninput: debounce((e) => { state.q = e.target.value.trim(); saveRouteState(stateKey, state); draw(); }, 200),
  });
  const sortSelect = h("select", {
    value: "amount_desc",
    style: "width:auto;min-width:130px;margin:0",
    onchange: (e) => { state.sort = e.target.value; draw(); },
  },
    h("option", { value: "amount_desc" }, t("بیشترین مبلغ")),
    h("option", { value: "amount_asc" }, t("کمترین مبلغ")),
    h("option", { value: "recent_desc" }, t("جدیدترین")),
    h("option", { value: "recent_asc" }, t("قدیمی‌ترین"))
  );

  view.replaceChildren(
    renderSubnav([["accounts", "#/accounts", t("بدهکار و بستانکار")], ["parties", "#/parties", t("اشخاص")], ["payments", "#/payments", t("دریافت و پرداخت")]], "accounts"),
    h("h1", { class: "page-title" }, t("بدهکاران و بستانکاران")),
    totalsBox,
    h("div", { class: "seg-switch" }, ...switchBtns),
    h("div", { class: "toolbar" }, search, sortSelect),
    listBox
  );

  function draw() {
    saveRouteState(stateKey, state);
    if (!data) return;
    const row = (label, value, cls) =>
      h("div", { class: "tline" + (cls ? " " + cls : "") }, h("span", null, label), h("span", null, value));
    totalsBox.replaceChildren(
      row(t("جمع طلب‌های ما (بدهکارها)"), formatMoney(data.totals.debtors)),
      row(t("جمع بدهی‌های ما (بستانکارها)"), formatMoney(data.totals.creditors))
    );
    const wantDebtor = state.filter === "debtors";
    const q = state.q;
    const partyRows = data.accounts.map((a) => ({ ...a, href: "#/accounts/" + a.id, isEmp: false }));
    const empRows = (data.employeeAccounts || []).map((e) => ({ ...e, href: "#/employees/" + e.id, isEmp: true }));
    const rows = partyRows.concat(empRows).filter((a) =>
      (wantDebtor ? a.balance > 0 : a.balance < 0) && (!q || a.name.includes(q)));
    rows.sort((a, b) => {
      if (state.sort === "amount_asc") return Math.abs(a.balance) - Math.abs(b.balance);
      if (state.sort === "recent_desc") {
        const da = a.last_activity || "", db = b.last_activity || "";
        return da < db ? 1 : da > db ? -1 : b.id - a.id;
      }
      if (state.sort === "recent_asc") {
        const da = a.last_activity || "", db = b.last_activity || "";
        return da < db ? -1 : da > db ? 1 : a.id - b.id;
      }
      return Math.abs(b.balance) - Math.abs(a.balance);
    });
    if (rows.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" },
        wantDebtor ? t("کسی به شما بدهکار نیست.") : t("شما به کسی بدهکار نیستید.")));
      return;
    }
    listBox.replaceChildren(...rows.map((a) =>
      h("a", { class: "item" + (a.active ? "" : " item-off"), href: a.href },
        h("div", null,
          h("div", { class: "item-title" },
            toFaDigits(a.name),
            a.isEmp ? h("span", { class: "badge", style: "margin-right:6px" }, t("کارمند (حقوق)")) : null),
          a.phone ? h("div", { class: "item-sub" }, toFaDigits(a.phone)) : null),
        h("div", { class: "item-side" },
          h("span", { class: a.balance > 0 ? "bal-debtor" : "bal-creditor" }, formatMoney(Math.abs(a.balance)))))
    ));
  }

  (async () => {
    listBox.replaceChildren(...skeletonList(5));
    const res = await api("/api/accounts");
    if (!res.ok) {
      listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
      return;
    }
    data = res;
    draw();
  })();
}

// ---------------------------------------------------------------------------
// Account page of one person
// ---------------------------------------------------------------------------
export async function renderAccountDetail(view, partyId) {
  view.replaceChildren(h("div", { class: "empty" }, t("در حال بارگذاری…")));
  const [res, settingsRes] = await Promise.all([api("/api/accounts/" + partyId), api("/api/settings")]);
  if (!res.ok) {
    view.replaceChildren(h("div", { class: "empty" }, errorText(res.error)),
      h("a", { class: "btn btn-block", href: "#/accounts" }, t("بازگشت")));
    return;
  }
  const party = res.party;
  const settings = settingsRes.ok ? settingsRes.settings : {};
  const bal = res.balance;

  const meaning = bal > 0 ? t("این شخص به شما بدهکار است.") : bal < 0 ? t("شما به این شخص بدهکارید.") : t("حساب تسویه است.");
  const balanceCard = h("div", { class: "card stock-big" },
    h("div", { class: "note" }, t("مانده حساب")),
    h("div", { class: "stock-qty-big " + (bal > 0 ? "bal-debtor" : bal < 0 ? "bal-creditor" : "") },
      bal === 0 ? t("۰") : formatMoney(Math.abs(bal))),
    h("div", null, bal === 0 ? "" : h("span", { class: "badge" }, balanceLabel(bal))),
    h("div", { class: "note" }, meaning));

  const newInvoiceHref = party.is_supplier && !party.is_customer
    ? "#/invoices/new/purchase?party=" + party.id
    : "#/invoices/new/sale?party=" + party.id;

  const newestFirst = res.entries.slice().reverse();
  let stmtFilter = "all";
  const stmtBox = h("div");
  const filterBtns = [
    ["all", t("همه")],
    ["invoices", t("فاکتورها")],
    ["payments", t("پرداختی‌ها")],
  ].map(([val, label]) =>
    h("button", {
      type: "button",
      class: "seg-switch-btn" + (val === stmtFilter ? " active" : ""),
      onclick: () => {
        stmtFilter = val;
        filterBtns.forEach((b, i) => b.classList.toggle("active", ["all", "invoices", "payments"][i] === val));
        drawStatement();
      },
    }, label)
  );

  function drawStatement() {
    const shown = newestFirst.filter((e) => {
      if (stmtFilter === "invoices") return e.kind === "invoice";
      if (stmtFilter === "payments") return e.kind === "payment";
      return true;
    });
    if (shown.length === 0) {
      stmtBox.replaceChildren(h("div", { class: "empty" },
        newestFirst.length === 0 ? t("هنوز گردشی ثبت نشده است.") : t("موردی در این فیلتر وجود ندارد.")));
      return;
    }
    stmtBox.replaceChildren(h("div", { class: "stmt-list" }, shown.map(renderStatementEntry)));
  }
  drawStatement();

  view.replaceChildren(
    h("h1", { class: "page-title" }, toFaDigits(party.name)),
    balanceCard,
    h("div", { class: "btn-row" },
      h("a", { class: "btn btn-primary", href: newInvoiceHref }, t("+ فاکتور جدید")),
      h("a", { class: "btn btn-primary", href: "#/payments/new/in?party=" + party.id }, t("+ ثبت دریافت")),
      h("a", { class: "btn btn-primary", href: "#/payments/new/out?party=" + party.id }, t("+ ثبت پرداخت"))),
    h("h2", { class: "section-title", style: "margin-top:16px" }, t("صورت‌حساب")),
    ...(newestFirst.length > 0 ? [h("div", { class: "seg-switch" }, ...filterBtns)] : []),
    stmtBox,
    h("button", {
      type: "button", class: "btn btn-block",
      onclick: () => openStatementOutput(res, settings),
    }, t("خروجی صورت‌حساب (PDF / تصویر / چاپ)")),
    h("a", { class: "btn btn-block", href: "#/parties/" + party.id }, t("ویرایش")),
    h("a", { class: "btn btn-block", href: "#/accounts" }, t("بازگشت"))
  );

  // Remember this account page if the user navigates into a new/existing invoice, payment, or return.
  view.addEventListener("click", (ev) => {
    const link = ev.target && ev.target.closest('a[href^="#/"]');
    if (!link) return;
    const target = link.getAttribute("href") || "";
    if (/^#\/(invoices|payments|returns)\//.test(target)) {
      sessionStorage.setItem("ledger_account_return", "#/accounts/" + party.id);
    }
  });
}

function renderBalanceBanner(balance) {
  if (balance === 0) {
    return h("div", { class: "stmt-settled-bar" }, t("✓ حساب در این تاریخ تسویه شد"));
  }
  const isDebtor = balance > 0;
  return h("div", { class: "stmt-bal-bar " + (isDebtor ? "debtor" : "creditor") },
    h("span", null, isDebtor ? t("بدهکاری شخص:") : t("بستانکاری شخص:")),
    h("span", null, formatMoney(Math.abs(balance)))
  );
}

function renderStatementEntry(e) {
  const banner = renderBalanceBanner(e.balance);
  const dateText = e.date ? toFaDigits(isoToJalali(e.date)) : t("ابتدای دوره");
  const amount = e.debit > 0 ? e.debit : e.credit;

  if (e.kind === "invoice") {
    const isSale = e.type === "sale";
    const isPaid = (e.total > 0 && e.paid >= e.total) || e.settled === true;
    const isPartial = !isPaid && e.paid > 0 && e.paid < e.total;

    const badges = [];
    if (isPaid) badges.push(h("span", { class: "badge paid" }, t("پرداخت شده")));
    else if (isPartial) badges.push(h("span", { class: "badge partial" }, t("پرداخت ناقص")));
    else badges.push(h("span", { class: "badge unpaid" }, t("پرداخت نشده")));

    if (isSale) {
      badges.push(
        e.shipped
          ? h("span", { class: "badge shipped" }, t("ارسال شده"))
          : h("span", { class: "badge unshipped" }, t("ارسال نشده"))
      );
    }

    const card = h("a", { class: "item", href: "#/invoices/" + e.id },
      h("div", null,
        h("div", { class: "item-title" }, invoiceRefText(e)),
        h("div", { class: "item-sub" }, dateText)),
      h("div", { class: "item-side" },
        formatMoney(e.total),
        h("div", { class: "stmt-badges" }, ...badges))
    );
    return h("div", { class: "stmt-group" }, banner, card);
  }

  if (e.kind === "payment") {
    const isIn = e.direction === "in";
    const card = h("a", { class: "item" + (isIn ? " stmt-pay-in" : ""), href: "#/payments/" + e.id },
      h("div", null,
        h("div", { class: "item-title" }, entryDescription(e)),
        h("div", { class: "item-sub" }, dateText)),
      h("div", { class: "item-side" },
        h("span", { class: isIn ? "pay-in" : "pay-out" }, formatMoney(amount)))
    );
    return h("div", { class: "stmt-group" }, banner, card);
  }

  if (e.kind === "return") {
    const card = h("a", { class: "item", href: "#/returns/" + e.id },
      h("div", null,
        h("div", { class: "item-title" }, entryDescription(e)),
        h("div", { class: "item-sub" }, dateText)),
      h("div", { class: "item-side" }, formatMoney(amount))
    );
    return h("div", { class: "stmt-group" }, banner, card);
  }

  // Opening balance
  const card = h("div", { class: "item" },
    h("div", null,
      h("div", { class: "item-title" }, entryDescription(e)),
      h("div", { class: "item-sub" }, dateText)),
    h("div", { class: "item-side" }, formatMoney(amount))
  );
  return h("div", { class: "stmt-group" }, banner, card);
}
