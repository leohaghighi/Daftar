// public/js/fiscal-close.js
// "بستن سال مالی و آرشیو گزارش‌ها" screen:
//   - Entry warning gate + shortcut button to #/backup
//   - Tab 1: Close a past Jalali fiscal year (saves 12 monthly report archives,
//            carries party balances to opening_balance with optional small-balance rounding,
//            consolidates stock into opening adjustments, and deletes old raw rows).
//   - Tab 2: Import monthly report archives from a multi-year backup JSON (select years)
//            without modifying any live transactions, parties, or stock.

import { api } from "./api.js";
import { h, toFaDigits, formatNumber, formatMoney, parseMoneyInput, currencyLabel, errorText, toast, t } from "./util.js";
import { isoToJalaliParts, todayIso } from "./jalali.js";

function currentJalaliYear() {
  const p = isoToJalaliParts(todayIso());
  return p ? p[0] : 1405;
}

export function renderFiscalClose(view) {
  view.replaceChildren(
    h("h1", { class: "page-title" }, t("بستن سال مالی و آرشیو گزارش‌ها")),
    h("div", { class: "card" },
      h("h2", { class: "section-title", style: "color:var(--bad)" }, t("⚠️ بخش حساس بستن سال مالی")),
      h("p", { class: "note" },
        t("در این صفحه می‌توانید سال مالی گذشته را ببندید تا اطلاعات خام قدیمی پاک شوند و برنامه سبک بماند، در حالی که مانده‌حساب اشخاص، موجودی انبار و گزارش‌های ماهانه حفظ می‌شوند.")),
      h("p", { class: "note" },
        t("همچنین می‌توانید از فایل پشتیبان چندساله (بدون تغییر در اطلاعات فعلی برنامه) گزارش‌های ماهانهٔ سال‌های قبل را بسازید.")),
      h("div", { class: "btn-row", style: "margin-bottom:8px" },
        h("a", { class: "btn btn-small", href: "#/backup" }, t("💾 رفتن به صفحهٔ پشتیبان‌گیری"))
      ),
      h("div", { class: "btn-row" },
        h("button", {
          type: "button",
          class: "btn btn-danger",
          onclick: () => openFiscalScreen(view),
        }, t("متوجه شدم، ادامه")),
        h("a", { class: "btn", href: "#/more" }, t("بازگشت"))
      )
    )
  );
}

function openFiscalScreen(view) {
  let activeTab = "close"; // close | import
  const tabBar = h("div", { class: "subnav" });
  const contentBox = h("div");

  function drawTabs() {
    tabBar.replaceChildren(
      ...[
        ["close", t("بستن سال مالی")],
        ["import", t("گزارش‌سازی از بکاپ")],
      ].map(([id, label]) =>
        h("button", {
          type: "button",
          class: "subnav-item" + (id === activeTab ? " active" : ""),
          onclick: () => {
            if (activeTab === id) return;
            const prevIdx = activeTab === "close" ? 0 : 1;
            const nextIdx = id === "close" ? 0 : 1;
            activeTab = id;
            drawTabs();
            drawBody();
            contentBox.classList.remove("tab-pane-left", "tab-pane-right");
            void contentBox.offsetWidth;
            contentBox.classList.add(nextIdx > prevIdx ? "tab-pane-left" : "tab-pane-right");
          },
        }, label)
      )
    );
  }

  function renderCloseTab() {
    const curYear = currentJalaliYear();
    const yearSelect = h("select", { value: String(curYear - 1) });
    for (let y = curYear - 1; y >= curYear - 6; y--) {
      yearSelect.append(h("option", { value: String(y) }, toFaDigits(y)));
    }
    const roundInput = h("input", {
      type: "text",
      inputmode: "numeric",
      autocomplete: "off",
      placeholder: t("مثلاً ۵٬۰۰۰"),
      value: t("۵٬۰۰۰"),
    });
    const previewBtn = h("button", { type: "button", class: "btn btn-primary btn-block" }, t("بررسی و پیش‌نمایش بستن سال"));
    const previewBox = h("div");

    previewBtn.addEventListener("click", async () => {
      const year = Number(yearSelect.value);
      const parsedRound = roundInput.value.trim() === "" ? 0 : parseMoneyInput(roundInput.value);
      if (Number.isNaN(parsedRound) || parsedRound < 0) {
        toast("مبلغ رند کردن معتبر نیست.");
        return;
      }
      previewBtn.disabled = true;
      previewBox.replaceChildren(h("div", { class: "empty" }, t("در حال بررسی اطلاعات سال ") + toFaDigits(year) + "…"));
      const res = await api("/api/fiscal/preview?year=" + year + "&roundThreshold=" + parsedRound);
      previewBtn.disabled = false;
      if (!res.ok) {
        previewBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error) + (res.detail ? " (" + res.detail + ")" : "")));
        return;
      }

      const c = res.counts;
      const totalToDelete = c.invoices + c.returns + c.payments + c.expenses + c.stockMovements + c.payrollMonths + c.payrollPayments;
      const executeBtn = h("button", {
        type: "button",
        class: "btn btn-danger btn-block",
        disabled: totalToDelete === 0,
      }, t("بستن قطعی سال ") + toFaDigits(year) + t(" و سبک‌سازی دیتابیس"));

      executeBtn.addEventListener("click", () => {
        const backdrop = h("div", { class: "modal-backdrop" });
        const closeModal = () => backdrop.remove();
        backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeModal(); });
        const confirmBtn = h("button", { type: "button", class: "btn btn-danger" }, t("بله، سال مالی بسته شود"));
        const backupFirstBtn = h("button", { type: "button", class: "btn btn-primary" }, t("💾 دانلود بکاپ کامل (پیشنهادی)"));
        const modalMsg = h("div", { class: "note", style: "color:var(--bad);margin-bottom:8px" }, t("⚠️ هشدار: این عملیات غیرقابل بازگشت است. اکیداً توصیه می‌شود قبل از بستن سال مالی، حتماً یک فایل پشتیبان دانلود کنید."));
        backupFirstBtn.addEventListener("click", async () => {
          backupFirstBtn.disabled = true;
          modalMsg.textContent = t("در حال ساخت و دانلود فایل بکاپ…");
          try {
            const res = await fetch("/api/backup", { credentials: "same-origin" });
            if (!res.ok) throw new Error("backup_failed");
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = h("a", { href: url, download: "ledger-backup-before-close-" + year + ".json" });
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            backupFirstBtn.textContent = t("✓ بکاپ دانلود شد");
            modalMsg.style.color = "var(--ok)";
            modalMsg.textContent = t("بکاپ آماده و دانلود شد. حالا می‌توانید سال مالی را ببندید.");
          } catch {
            backupFirstBtn.disabled = false;
            modalMsg.textContent = t("خطا در دریافت بکاپ. دوباره تلاش کنید.");
          }
        });
        confirmBtn.addEventListener("click", async () => {
          confirmBtn.disabled = true;
          const r = await api("/api/fiscal/close", "POST", { year, roundThreshold: parsedRound });
          confirmBtn.disabled = false;
          if (!r.ok) { toast(errorText(r.error) + (r.detail ? " (" + r.detail + ")" : "")); return; }
          closeModal();
          toast("سال مالی " + toFaDigits(year) + t(" با موفقیت بسته شد"));
          previewBox.replaceChildren(
            h("div", { class: "card" },
              h("div", { class: "stmt-settled-bar", style: "padding:10px;font-size:14px" },
                t("✓ سال ") + toFaDigits(year) + t(" بسته شد (") + toFaDigits(r.archivedMonths) + t(" ماه آرشیو و ") + toFaDigits(r.roundedCount) + t(" ماندهٔ کوچک صفر شد).")),
              h("a", { class: "btn btn-block", href: "#/reports" }, t("مشاهدهٔ گزارش‌های آرشیوشده"))
            )
          );
        });
        backdrop.append(
          h("div", { class: "modal-sheet" },
            h("h2", { class: "section-title", style: "color:var(--bad)" }, t("بستن سال مالی ") + toFaDigits(year) + t("؟")),
            h("p", { class: "note", style: "color:var(--bad)" },
              t("با تأیید، فاکتورها و تراکنش‌های تا پایان سال ") + toFaDigits(year) + t(" به خلاصهٔ ماهانه و ماندهٔ اول دوره تبدیل و ردیف‌های خام آن‌ها پاک می‌شوند.")),
            modalMsg,
            h("div", { class: "btn-row" },
              backupFirstBtn,
              confirmBtn,
              h("button", { type: "button", class: "btn", onclick: closeModal }, t("انصراف")))
          )
        );
        document.body.append(backdrop);
      });

      previewBox.replaceChildren(
        h("div", { class: "card" },
          h("h2", { class: "section-title" }, t("پیش‌نمایش بستن تا پایان سال ") + toFaDigits(year)),
          res.unshippedSales > 0
            ? h("p", { class: "note", style: "color:var(--bad)" },
                t("⚠️ توجه: هنوز ") + toFaDigits(res.unshippedSales) + t(" فاکتور فروش ارسال‌نشده تا پایان این سال وجود دارد."))
            : null,
          h("div", { class: "kv" }, h("span", { class: "k" }, t("فاکتورهای انتقالی به آرشیو")), h("span", null, formatNumber(c.invoices))),
          h("div", { class: "kv" }, h("span", { class: "k" }, t("دریافت/پرداخت‌ها و مرجوعی")), h("span", null, formatNumber(c.payments + c.returns))),
          h("div", { class: "kv" }, h("span", { class: "k" }, t("هزینه‌ها و حقوق")), h("span", null, formatNumber(c.expenses + c.payrollMonths + c.payrollPayments))),
          h("div", { class: "kv" }, h("span", { class: "k" }, t("تراکنش‌های انبار تجمیع‌شونده")), h("span", null, formatNumber(c.stockMovements))),
          h("div", { class: "kv" }, h("span", { class: "k" }, t("اشخاص با ماندهٔ انتقالی")), h("span", null, formatNumber(res.carriedPartiesCount) + t(" نفر"))),
          h("div", { class: "kv" }, h("span", { class: "k" }, t("اقلام با موجودی اول دوره")), h("span", null, formatNumber(res.stockVariantsCount) + t(" قلم"))),
          res.roundedParties.length > 0
            ? h("div", { style: "margin-top:10px" },
                h("div", { class: "hint", style: "font-weight:700;margin-bottom:4px" },
                  t("مانده‌های کوچکی که به صفر رند می‌شوند (") + toFaDigits(res.roundedParties.length) + t(" نفر):")),
                ...res.roundedParties.map((p) =>
                  h("div", { class: "kv" },
                    h("span", null, toFaDigits(p.name)),
                    h("span", { class: p.balance > 0 ? "bal-debtor" : "bal-creditor" }, formatMoney(Math.abs(p.balance))))
                ))
            : null,
          totalToDelete === 0
            ? h("p", { class: "note" }, t("تراکنشی تا پایان این سال برای بستن وجود ندارد."))
            : executeBtn
        )
      );
    });

    contentBox.replaceChildren(
      h("div", { class: "card" },
        h("label", { style: "margin-top:0" }, t("بستن تمام اطلاعات تا پایان سال جلالی")),
        yearSelect,
        h("label", null, t("رند کردن مانده‌های کوچک به صفر (") + currencyLabel() + ")"),
        roundInput,
        h("div", { class: "hint" }, t("اگر بدهکاری یا بستانکاری شخصی کمتر یا مساوی این مبلغ باشد، در سال جدید صفر می‌شود (مثلاً ۲۵۰۰ تومان بدهی نادیده گرفته شود). برای غیرفعال کردن ۰ بگذارید.")),
        previewBtn
      ),
      previewBox
    );
  }

  function renderImportTab() {
    const fileInput = h("input", { type: "file", accept: ".json,application/json" });
    const msg = h("div", { class: "msg" });
    const yearsBox = h("div");
    const importBtn = h("button", { type: "button", class: "btn btn-primary btn-block", disabled: true }, t("ساخت گزارش‌های ماهانه برای سال‌های انتخاب‌شده"));
    const optionsBox = h("div", { hidden: true, style: "margin-top:12px" },
      yearsBox,
      h("p", { class: "hint" }, t("این کار فقط خلاصهٔ ماهانهٔ گزارش‌ها را می‌سازد و هیچ تغییری در فاکتورها، موجودی یا حساب‌های فعلی برنامه نمی‌دهد.")),
      importBtn
    );

    let tables = null;
    let availableYears = [];
    const selectedYears = new Set();

    function extractBackupYears(t) {
      const counts = new Map(); // year -> count
      const bump = (iso) => {
        if (!iso) return;
        const jp = isoToJalaliParts(iso);
        if (!jp) return;
        counts.set(jp[0], (counts.get(jp[0]) || 0) + 1);
      };
      for (const inv of (t.invoices || [])) if (inv.status !== "void") bump(inv.invoice_date);
      for (const ret of (t.returns || [])) if (ret.status !== "void") bump(ret.return_date);
      for (const exp of (t.expenses || [])) if (exp.status !== "void") bump(exp.expense_date);
      for (const pay of (t.payments || [])) if (pay.status !== "void") bump(pay.payment_date);
      for (const pm of (t.payroll_months || [])) {
        if (pm.jalali_year) counts.set(pm.jalali_year, (counts.get(pm.jalali_year) || 0) + 1);
      }
      return Array.from(counts.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([year, count]) => ({ year, count }));
    }

    function computeMonthlyArchivesFromBackup(t, yearsSet) {
      const partyNameById = new Map((t.parties || []).map((p) => [p.id, p.name]));
      const buckets = new Map(); // "year-month" -> row
      const getBucket = (jy, jm) => {
        const k = jy + "-" + jm;
        if (!buckets.has(k)) {
          buckets.set(k, {
            jalali_year: jy,
            jalali_month: jm,
            gross_sales: 0,
            returns_total: 0,
            net_sales: 0,
            purchases_total: 0,
            salaries_total: 0,
            general_expenses_total: 0,
            expenses_total: 0,
            approx_profit: 0,
            received_payments_total: 0,
            production_qty_milli: 0,
            production_approx_amount: 0,
            employee_production_milli: 0,
            custMap: new Map(),
            prodMap: new Map(),
          });
        }
        return buckets.get(k);
      };

      const invById = new Map();
      for (const inv of (t.invoices || [])) {
        if (inv.status === "void") continue;
        const jp = isoToJalaliParts(inv.invoice_date);
        if (!jp || !yearsSet.has(jp[0])) continue;
        invById.set(inv.id, { jp, inv });
        const b = getBucket(jp[0], jp[1]);
        if (inv.type === "sale") {
          b.gross_sales += inv.total || 0;
          if (inv.party_id) {
            const cname = partyNameById.get(inv.party_id) || t("نامشخص");
            const cur = b.custMap.get(inv.party_id) || { party_id: inv.party_id, name: cname, net_sales: 0 };
            cur.net_sales += inv.total || 0;
            b.custMap.set(inv.party_id, cur);
          }
        } else if (inv.type === "purchase") {
          b.purchases_total += inv.total || 0;
        }
      }

      for (const it of (t.invoice_items || [])) {
        const ref = invById.get(it.invoice_id);
        if (!ref || ref.inv.type !== "sale") continue;
        const b = getBucket(ref.jp[0], ref.jp[1]);
        const pk = `${it.product_name}\0${it.variant_name || ""}\0${it.unit || ""}`;
        const cur = b.prodMap.get(pk) || {
          product_name: it.product_name,
          variant_name: it.variant_name || "",
          unit: it.unit || t("عدد"),
          qty_milli: 0,
          amount_total: 0,
        };
        cur.qty_milli += it.qty_milli || 0;
        cur.amount_total += it.line_total || 0;
        b.prodMap.set(pk, cur);
      }

      for (const ret of (t.returns || [])) {
        if (ret.status === "void") continue;
        const jp = isoToJalaliParts(ret.return_date);
        if (!jp || !yearsSet.has(jp[0])) continue;
        const b = getBucket(jp[0], jp[1]);
        b.returns_total += ret.total || 0;
        if (ret.party_id && b.custMap.has(ret.party_id)) {
          b.custMap.get(ret.party_id).net_sales -= ret.total || 0;
        }
      }

      for (const exp of (t.expenses || [])) {
        if (exp.status === "void") continue;
        const jp = isoToJalaliParts(exp.expense_date);
        if (!jp || !yearsSet.has(jp[0])) continue;
        getBucket(jp[0], jp[1]).general_expenses_total += exp.amount || 0;
      }

      for (const pay of (t.payments || [])) {
        if (pay.status === "void" || pay.direction !== "in") continue;
        const jp = isoToJalaliParts(pay.payment_date);
        if (!jp || !yearsSet.has(jp[0])) continue;
        getBucket(jp[0], jp[1]).received_payments_total += pay.amount || 0;
      }

      for (const pm of (t.payroll_months || [])) {
        if (!yearsSet.has(pm.jalali_year) || pm.jalali_month < 1 || pm.jalali_month > 12) continue;
        const b = getBucket(pm.jalali_year, pm.jalali_month);
        b.salaries_total += pm.amount_due || 0;
        b.employee_production_milli += pm.production_count_milli || 0;
      }

      return Array.from(buckets.values()).map((b) => {
        const net_sales = b.gross_sales - b.returns_total;
        const expenses_total = b.purchases_total + b.salaries_total + b.general_expenses_total;
        const tc = Array.from(b.custMap.values()).filter((c) => c.net_sales > 0).sort((a, b2) => b2.net_sales - a.net_sales).slice(0, 15);
        const tp = Array.from(b.prodMap.values()).sort((a, b2) => b2.amount_total - a.amount_total).slice(0, 20);
        return {
          jalali_year: b.jalali_year,
          jalali_month: b.jalali_month,
          gross_sales: b.gross_sales,
          returns_total: b.returns_total,
          net_sales,
          purchases_total: b.purchases_total,
          salaries_total: b.salaries_total,
          general_expenses_total: b.general_expenses_total,
          expenses_total,
          approx_profit: net_sales - expenses_total,
          received_payments_total: b.received_payments_total,
          production_qty_milli: b.production_qty_milli,
          production_approx_amount: b.production_approx_amount,
          employee_production_milli: b.employee_production_milli,
          top_customers_json: JSON.stringify(tc),
          top_products_json: JSON.stringify(tp),
        };
      });
    }

    function drawYearsList() {
      importBtn.disabled = selectedYears.size === 0;
      if (availableYears.length === 0) {
        yearsBox.replaceChildren(h("div", { class: "hint" }, t("تراکنشی در این فایل پیدا نشد.")));
        return;
      }
      yearsBox.replaceChildren(
        h("div", { class: "hint", style: "margin-bottom:6px;font-weight:700" }, t("سال‌های موجود در بکاپ را انتخاب کنید:")),
        ...availableYears.map(({ year, count }) => {
          const cb = h("input", {
            type: "checkbox",
            checked: selectedYears.has(year),
            onchange: (e) => {
              if (e.target.checked) selectedYears.add(year);
              else selectedYears.delete(year);
              importBtn.disabled = selectedYears.size === 0;
            },
          });
          return h("label", { class: "check-row" }, cb, t("سال ") + toFaDigits(year) + " (" + formatNumber(count) + t(" سند)"));
        })
      );
    }

    fileInput.addEventListener("change", async () => {
      tables = null;
      availableYears = [];
      selectedYears.clear();
      optionsBox.hidden = true;
      msg.textContent = "";
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
      } catch {
        msg.className = "msg bad";
        msg.textContent = errorText("not_a_backup");
        return;
      }
      if (!data || data.format !== "ledger-backup" || !data.tables) {
        msg.className = "msg bad";
        msg.textContent = errorText("not_a_backup");
        return;
      }
      tables = data.tables;
      availableYears = extractBackupYears(tables);
      const curY = currentJalaliYear();
      for (const { year } of availableYears) {
        if (year < curY) selectedYears.add(year);
      }
      drawYearsList();
      optionsBox.hidden = false;
    });

    importBtn.addEventListener("click", async () => {
      if (!tables || selectedYears.size === 0) return;
      const months = computeMonthlyArchivesFromBackup(tables, selectedYears);
      if (months.length === 0) {
        msg.className = "msg bad";
        msg.textContent = t("داده‌ای برای سال‌های انتخاب‌شده پیدا نشد.");
        return;
      }
      importBtn.disabled = true;
      msg.className = "msg ok";
      msg.textContent = t("در حال ذخیرهٔ گزارش‌های ماهانه…");
      const res = await api("/api/fiscal/import-archives", "POST", { months });
      importBtn.disabled = false;
      if (!res.ok) {
        msg.className = "msg bad";
        msg.textContent = errorText(res.error) + (res.detail ? " (" + res.detail + ")" : "");
        return;
      }
      msg.className = "msg ok";
      msg.textContent = t("✓ گزارش ") + toFaDigits(res.count) + t(" ماه ذخیره شد و اکنون در بخش «گزارش‌ها» قابل مشاهده است.");
      toast("گزارش‌های سال‌های قبل ساخته شد");
    });

    contentBox.replaceChildren(
      h("div", { class: "card" },
        h("h2", { class: "section-title" }, t("ساخت گزارش از فایل پشتیبان چندساله")),
        h("p", { class: "note" },
          t("فایل پشتیبان (.json) سال‌های گذشته را انتخاب کنید تا گزارش‌های ماهانه، سود، دریافتی‌ها و مشتریان/کالاهای برتر بدون تغییر در اطلاعات فعلی برنامه ساخته شوند.")),
        fileInput,
        optionsBox,
        msg
      )
    );
  }

  function drawBody() {
    if (activeTab === "close") renderCloseTab();
    else renderImportTab();
  }

  view.replaceChildren(
    tabBar,
    h("div", { class: "summary-header", style: "margin-bottom:8px" },
      h("h1", { class: "page-title", style: "margin:0" }, t("بستن سال مالی و آرشیو")),
      h("a", { class: "btn btn-small", href: "#/backup" }, t("💾 پشتیبان‌گیری"))
    ),
    contentBox
  );

  drawTabs();
  drawBody();
}
