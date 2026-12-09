// public/js/data-manage.js
// "مدیریت اطلاعات" screen: gated by an entry warning, with top subnav tabs for
// اشخاص, کالاها, کارکنان, هزینه‌ها, and ورود از پشتیبان.
// Supports opening item detail pages with full state + scroll restoration on return.

import { api } from "./api.js";
import { h, toFaDigits, normalizeDigits, formatNumber, formatMoney, errorText, toast, debounce, skeletonList, t } from "./util.js";
import { isoToJalali } from "./jalali.js";

const TABS = [
  { id: "parties", label: t("اشخاص") },
  { id: "products", label: t("کالاها") },
  { id: "employees", label: t("کارکنان") },
  { id: "expenses", label: t("هزینه‌ها") },
  { id: "import", label: t("ورود از پشتیبان") },
];

const EXPENSE_CATEGORIES = {
  general: t("عمومی"),
  rent: t("اجاره"),
  utilities: t("آب و برق و گاز"),
  shipping: t("حمل و نقل"),
  packaging: t("بسته‌بندی"),
  repairs: t("تعمیرات"),
  tools: t("ابزار"),
  consumables: t("مصرفی"),
};

const PAY_METHODS = { cash: t("نقد"), card: t("کارت / واریز"), other: t("سایر") };

const DELETE_WARNINGS = {
  parties:
    t("هشدار مهم: با پاک کردن اشخاص انتخاب‌شده، همهٔ فاکتورهای خرید و فروش، برگه‌های مرجوعی، دریافت/پرداخت‌ها و حرکات موجودی مربوط به آن فاکتورها هم برای همیشه پاک می‌شوند و موجودی انبار تغییریافته برگردانده نمی‌شود. اگر می‌خواهید سوابق حفظ شوند از «بایگانی» استفاده کنید."),
  products:
    t("هشدار مهم: با پاک کردن کالاهای انتخاب‌شده، همهٔ تنوع‌ها، تاریخچهٔ قیمت، حرکات انبار و ردیف‌های مربوط به آن‌ها در فاکتورها و مرجوعی‌ها برای همیشه پاک می‌شوند و فاکتورهایی که بدون ردیف بمانند هم حذف خواهند شد. برای حفظ سوابق از «بایگانی» استفاده کنید."),
  employees:
    t("هشدار مهم: با پاک کردن کارکنان انتخاب‌شده، همهٔ سوابق کارکرد ماهانه و پرداخت‌های حقوق آن‌ها هم برای همیشه پاک می‌شوند. برای حفظ سوابق از «بایگانی» استفاده کنید."),
  expenses:
    t("هشدار مهم: با پاک کردن هزینه‌های انتخاب‌شده، ردیف آن‌ها برای همیشه از سیستم حذف می‌شود و در گزارش‌های مالی هم دیگر نمایش داده نمی‌شوند. اگر می‌خواهید سابقه باقی بماند از «ابطال» استفاده کنید."),
};

const DM_STATE_KEY = "ledger_dm_state";
const DM_RETURN_KEY = "ledger_dm_return";

const norm = (t) =>
  normalizeDigits(String(t || "")).replace(/ي/g, t("ی")).replace(/ك/g, t("ک")).toLowerCase().trim();

function readSavedState() {
  try {
    const raw = sessionStorage.getItem(DM_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function renderDataManage(view) {
  const saved = readSavedState();
  if (saved && saved.unlocked) {
    sessionStorage.removeItem(DM_STATE_KEY);
    sessionStorage.removeItem(DM_RETURN_KEY);
    openManager(view, saved);
    return;
  }

  // Entry gate so the user cannot enter this screen accidentally.
  view.replaceChildren(
    h("h1", { class: "page-title" }, t("مدیریت اطلاعات")),
    h("div", { class: "card" },
      h("h2", { class: "section-title", style: "color:var(--bad)" }, t("⚠️ ورود به بخش مدیریت اطلاعات")),
      h("p", { class: "note" },
        t("در این صفحه می‌توانید اشخاص، کالاها و کارکنان را به‌صورت گروهی بایگانی، از بایگانی خارج یا برای همیشه پاک کنید، هزینه‌ها را ابطال یا حذف کنید و یا از فایل پشتیبان، اطلاعات جدید اضافه کنید.")),
      h("p", { class: "note" },
        t("پاک کردن اطلاعات غیرقابل بازگشت است و ممکن است فاکتورها، پرداخت‌ها و سوابق مرتبط را هم حذف کند. پیشنهاد می‌شود قبل از پاک کردن، از بخش «پشتیبان‌گیری» یک فایل پشتیبان تهیه کنید.")),
      h("div", { class: "btn-row" },
        h("button", {
          type: "button",
          class: "btn btn-danger",
          onclick: () => openManager(view, null),
        }, t("متوجه شدم، ورود به مدیریت اطلاعات")),
        h("a", { class: "btn", href: "#/more" }, t("بازگشت")))
    )
  );
}

function openManager(view, savedState) {
  let activeTab = (savedState && TABS.some((t) => t.id === savedState.activeTab))
    ? savedState.activeTab
    : "parties";
  let items = [];
  const selectedIds = new Set(Array.isArray(savedState?.selectedIds) ? savedState.selectedIds : []);
  const filters = {
    q: savedState?.filters?.q || "",
    role: savedState?.filters?.role || "",
    kind: savedState?.filters?.kind || "",
    category: savedState?.filters?.category || "",
    status: savedState?.filters?.status !== undefined ? savedState.filters.status : "active",
  };
  let pendingScrollY = Number.isFinite(savedState?.scrollY) ? savedState.scrollY : null;

  const searchInput = h("input", {
    type: "search",
    placeholder: t("جستجو…"),
    oninput: debounce((e) => { filters.q = e.target.value.trim(); drawList(); }, 150),
  });

  const roleSelect = h("select", {
    value: "",
    onchange: (e) => { filters.role = e.target.value; drawList(); },
  },
    h("option", { value: "" }, t("همه نقش‌ها")),
    h("option", { value: "customer" }, t("مشتری")),
    h("option", { value: "supplier" }, t("تأمین‌کننده"))
  );

  const kindSelect = h("select", {
    value: "",
    onchange: (e) => { filters.kind = e.target.value; drawList(); },
  },
    h("option", { value: "" }, t("همه نوع کالا")),
    h("option", { value: "finished" }, t("محصول نهایی")),
    h("option", { value: "raw" }, t("ماده اولیه"))
  );

  const categorySelect = h("select", {
    value: "",
    onchange: (e) => { filters.category = e.target.value; drawList(); },
  },
    h("option", { value: "" }, t("همه دسته‌ها")),
    ...Object.entries(EXPENSE_CATEGORIES).map(([k, label]) => h("option", { value: k }, label))
  );

  const statusSelect = h("select", {
    value: "active",
    onchange: (e) => { filters.status = e.target.value; drawList(); },
  });

  function syncStatusOptions() {
    const isExp = activeTab === "expenses";
    statusSelect.replaceChildren(
      h("option", { value: "active" }, t("فقط فعال")),
      h("option", { value: isExp ? "void" : "archived" }, isExp ? t("فقط باطل‌شده") : t("فقط بایگانی")),
      h("option", { value: "" }, t("همه"))
    );
    if (isExp && filters.status === "archived") filters.status = "void";
    if (!isExp && filters.status === "void") filters.status = "archived";
    statusSelect.value = filters.status;
  }

  const extraFilterSlot = h("div");
  const filterRow = h("div", { class: "row", style: "margin-top:8px" },
    extraFilterSlot,
    h("div", null, statusSelect)
  );
  const filterCard = h("div", { class: "card", style: "padding:12px" }, searchInput, filterRow);

  const tabBar = h("div", { class: "subnav" });
  const countEl = h("div", { class: "hint", style: "margin-bottom:6px" });

  const selectAllBox = h("input", { type: "checkbox" });
  const selectAllLabel = h("label", { class: "check-row", style: "margin:0;cursor:pointer;font-weight:700;color:var(--text)" },
    selectAllBox, t("انتخاب همه"));
  const archiveBtn = h("button", { type: "button", class: "btn btn-small", disabled: true }, t("بایگانی"));
  const unarchiveBtn = h("button", { type: "button", class: "btn btn-small", disabled: true }, t("خارج از بایگانی"));
  const voidBtn = h("button", { type: "button", class: "btn btn-small", disabled: true, hidden: true }, t("ابطال"));
  const deleteBtn = h("button", { type: "button", class: "btn btn-danger btn-small", disabled: true }, t("پاک کردن"));
  const actionBar = h("div", { class: "dm-toolbar" },
    selectAllLabel,
    h("div", { class: "btn-row", style: "margin:0" }, archiveBtn, unarchiveBtn, voidBtn, deleteBtn)
  );

  const listBox = h("div", { class: "list dm-list" });
  const importBox = h("div");
  const tabBody = h("div", null, h("h1", { class: "page-title" }, t("مدیریت اطلاعات")), filterCard, actionBar, countEl, listBox, importBox);

  function drawTabs() {
    tabBar.replaceChildren(
      ...TABS.map((t) =>
        h("button", {
          type: "button",
          class: "subnav-item" + (t.id === activeTab ? " active" : ""),
          onclick: () => switchTab(t.id),
        }, t.label)
      )
    );
  }

  function syncFiltersUi() {
    const isImport = activeTab === "import";
    filterCard.hidden = isImport;
    actionBar.hidden = isImport;
    countEl.hidden = isImport;
    listBox.hidden = isImport;
    importBox.hidden = !isImport;
    if (isImport) return;

    syncStatusOptions();
    searchInput.value = filters.q;
    if (activeTab === "parties") {
      searchInput.placeholder = t("جستجوی نام یا تلفن شخص…");
      extraFilterSlot.hidden = false;
      extraFilterSlot.replaceChildren(roleSelect);
      roleSelect.value = filters.role;
    } else if (activeTab === "products") {
      searchInput.placeholder = t("جستجوی نام کالا…");
      extraFilterSlot.hidden = false;
      extraFilterSlot.replaceChildren(kindSelect);
      kindSelect.value = filters.kind;
    } else if (activeTab === "expenses") {
      searchInput.placeholder = t("جستجوی عنوان یا یادداشت هزینه…");
      extraFilterSlot.hidden = false;
      extraFilterSlot.replaceChildren(categorySelect);
      categorySelect.value = filters.category;
    } else {
      searchInput.placeholder = t("جستجوی نام یا تلفن کارمند…");
      extraFilterSlot.hidden = true;
      extraFilterSlot.replaceChildren();
    }
  }

  function filteredItems() {
    const q = norm(filters.q);
    return items.filter((it) => {
      if (activeTab === "expenses") {
        if (filters.status === "active" && it.status !== "active") return false;
        if (filters.status === "void" && it.status !== "void") return false;
        if (filters.category && it.category !== filters.category) return false;
        if (q) {
          const hay = norm(it.title) + " " + norm(it.note || "");
          if (!hay.includes(q)) return false;
        }
        return true;
      }
      if (filters.status === "active" && !it.active) return false;
      if (filters.status === "archived" && it.active) return false;
      if (activeTab === "parties") {
        if (filters.role === "customer" && !it.is_customer) return false;
        if (filters.role === "supplier" && !it.is_supplier) return false;
      } else if (activeTab === "products") {
        if (filters.kind && it.kind !== filters.kind) return false;
      }
      if (q) {
        const hay = norm(it.name) + " " + norm(it.phone || "");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function updateActionButtons(shown) {
    const n = selectedIds.size;
    const isExp = activeTab === "expenses";

    archiveBtn.hidden = isExp || filters.status === "archived";
    unarchiveBtn.hidden = isExp || filters.status === "active";
    voidBtn.hidden = !isExp || filters.status === "void";

    archiveBtn.disabled = n === 0;
    unarchiveBtn.disabled = n === 0;
    voidBtn.disabled = n === 0;
    deleteBtn.disabled = n === 0;

    archiveBtn.textContent = n > 0 ? t("بایگانی (") + toFaDigits(n) + ")" : t("بایگانی");
    unarchiveBtn.textContent = n > 0 ? t("خارج از بایگانی (") + toFaDigits(n) + ")" : t("خارج از بایگانی");
    voidBtn.textContent = n > 0 ? t("ابطال (") + toFaDigits(n) + ")" : t("ابطال");
    deleteBtn.textContent = n > 0 ? t("پاک کردن (") + toFaDigits(n) + ")" : t("پاک کردن");

    const allShownSelected = shown.length > 0 && shown.every((it) => selectedIds.has(it.id));
    selectAllBox.checked = allShownSelected;
    selectAllBox.disabled = shown.length === 0;
    countEl.textContent = t("نمایش ") + toFaDigits(shown.length) + t(" از ") + toFaDigits(items.length) +
      (n > 0 ? " · " + toFaDigits(n) + t(" انتخاب‌شده") : "");
  }

  function itemTitle(it) {
    return activeTab === "expenses" ? toFaDigits(it.title) : toFaDigits(it.name);
  }

  function itemSubtitle(it) {
    if (activeTab === "parties") {
      const roles = [];
      if (it.is_customer) roles.push(t("مشتری"));
      if (it.is_supplier) roles.push(t("تأمین‌کننده"));
      return roles.join(t(" و ")) + (it.phone ? " · " + toFaDigits(it.phone) : "");
    }
    if (activeTab === "products") {
      const k = it.kind === "raw" ? t("ماده اولیه") : t("محصول نهایی");
      const vc = Array.isArray(it.variants) ? it.variants.filter((v) => v.name !== "").length : 0;
      return k + " · " + toFaDigits(it.unit) + (vc > 0 ? " · " + toFaDigits(vc) + t(" تنوع") : "");
    }
    if (activeTab === "expenses") {
      const cat = EXPENSE_CATEGORIES[it.category] || t("عمومی");
      const dateStr = it.expense_date ? isoToJalali(it.expense_date) : "";
      const method = PAY_METHODS[it.method] || "";
      return [cat, dateStr, formatMoney(it.amount), method].filter(Boolean).join(" · ");
    }
    return (it.contract_type === "monthly" ? t("ماهانه") : t("روزانه")) + (it.phone ? " · " + toFaDigits(it.phone) : "");
  }

  function itemDetailHref(it) {
    if (activeTab === "parties") return "#/accounts/" + it.id;
    if (activeTab === "products") return "#/products/" + it.id;
    if (activeTab === "employees") return "#/employees/" + it.id;
    if (activeTab === "expenses") return "#/expenses/" + it.id;
    return null;
  }

  function openDetail(it) {
    const href = itemDetailHref(it);
    if (!href) return;
    sessionStorage.setItem(DM_STATE_KEY, JSON.stringify({
      unlocked: true,
      activeTab,
      filters: { ...filters },
      selectedIds: Array.from(selectedIds),
      scrollY: window.scrollY || 0,
    }));
    sessionStorage.setItem(DM_RETURN_KEY, "1");
    location.hash = href;
  }

  function drawList() {
    const shown = filteredItems();
    updateActionButtons(shown);
    if (shown.length === 0) {
      listBox.replaceChildren(h("div", { class: "empty" }, t("موردی با این فیلتر پیدا نشد.")));
      return;
    }
    listBox.replaceChildren(
      ...shown.map((it) => {
        const isOff = activeTab === "expenses" ? it.status === "void" : !it.active;
        const offLabel = activeTab === "expenses" ? t("باطل") : t("بایگانی");
        const isSel = selectedIds.has(it.id);
        const detailLabel = activeTab === "parties" ? t("صورتحساب") : t("مشاهده");

        const main = h("div", {
          class: "dm-item-main",
          role: "checkbox",
          tabindex: "0",
          "aria-checked": isSel ? "true" : "false",
        },
          h("div", { class: "dm-item-body" },
            h("div", { class: "item-title" }, itemTitle(it)),
            h("div", { class: "item-sub" }, itemSubtitle(it)))
        );

        const row = h("div", {
          class: "item dm-item" + (isOff ? " item-off" : "") + (isSel ? " dm-selected" : ""),
        },
          main,
          h("div", { class: "dm-item-actions" },
            ...(isOff ? [h("span", { class: "badge void" }, offLabel)] : []),
            h("button", {
              type: "button",
              class: "dm-open-btn",
              onclick: (e) => { e.stopPropagation(); openDetail(it); },
            }, detailLabel)
          )
        );

        const toggle = () => {
          const next = !selectedIds.has(it.id);
          if (next) selectedIds.add(it.id);
          else selectedIds.delete(it.id);
          row.classList.toggle("dm-selected", next);
          main.setAttribute("aria-checked", next ? "true" : "false");
          updateActionButtons(shown);
        };
        main.addEventListener("click", toggle);
        main.addEventListener("keydown", (e) => {
          if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(); }
        });

        return row;
      })
    );
  }

  selectAllBox.addEventListener("change", () => {
    const shown = filteredItems();
    if (selectAllBox.checked) {
      for (const it of shown) selectedIds.add(it.id);
    } else {
      for (const it of shown) selectedIds.delete(it.id);
    }
    drawList();
  });

  archiveBtn.addEventListener("click", async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    archiveBtn.disabled = true;
    const res = await api("/api/data-manage/archive", "POST", { kind: activeTab, ids });
    archiveBtn.disabled = false;
    if (!res.ok) {
      toast(errorText(res.error));
      return;
    }
    toast(toFaDigits(res.count) + t(" مورد بایگانی شد"));
    selectedIds.clear();
    loadTab();
  });

  unarchiveBtn.addEventListener("click", async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    unarchiveBtn.disabled = true;
    const res = await api("/api/data-manage/unarchive", "POST", { kind: activeTab, ids });
    unarchiveBtn.disabled = false;
    if (!res.ok) {
      toast(errorText(res.error));
      return;
    }
    toast(toFaDigits(res.count) + t(" مورد از بایگانی خارج شد"));
    selectedIds.clear();
    loadTab();
  });

  voidBtn.addEventListener("click", async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    voidBtn.disabled = true;
    const res = await api("/api/data-manage/void", "POST", { kind: "expenses", ids });
    voidBtn.disabled = false;
    if (!res.ok) {
      toast(errorText(res.error));
      return;
    }
    toast(toFaDigits(res.count) + t(" هزینه باطل شد"));
    selectedIds.clear();
    loadTab();
  });

  deleteBtn.addEventListener("click", () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const selectedItems = items.filter((it) => selectedIds.has(it.id));
    const backdrop = h("div", { class: "modal-backdrop" });
    const close = () => backdrop.remove();
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
    const confirmBtn = h("button", { type: "button", class: "btn btn-danger" }, t("بله، برای همیشه پاک شوند"));
    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      const res = await api("/api/data-manage/delete", "POST", { kind: activeTab, ids });
      confirmBtn.disabled = false;
      if (!res.ok) {
        toast(errorText(res.error));
        return;
      }
      close();
      toast(toFaDigits(res.count) + t(" مورد برای همیشه پاک شد"));
      selectedIds.clear();
      loadTab();
    });
    backdrop.append(
      h("div", { class: "modal-sheet" },
        h("h2", { class: "section-title", style: "color:var(--bad)" },
          t("پاک کردن دائمی ") + toFaDigits(ids.length) + t(" مورد؟")),
        h("p", { class: "note", style: "color:var(--bad)" }, DELETE_WARNINGS[activeTab]),
        h("div", { class: "dm-confirm-list" },
          ...selectedItems.map((it) => {
            const sub = itemSubtitle(it);
            return h("div", { class: "dm-confirm-item" },
              h("span", { style: "font-weight:700" }, itemTitle(it)),
              sub ? h("span", { class: "hint", style: "margin:0" }, " (" + sub + ")") : null
            );
          })
        ),
        h("div", { class: "btn-row" },
          confirmBtn,
          h("button", { type: "button", class: "btn", onclick: close }, t("انصراف")))
      )
    );
    document.body.append(backdrop);
  });

  function renderImportTab() {
    const fileInput = h("input", { type: "file", accept: ".json,application/json" });
    const msg = h("div", { class: "msg" });
    const optParties = h("input", { type: "checkbox", checked: true });
    const optProducts = h("input", { type: "checkbox", checked: true });
    const optEmployees = h("input", { type: "checkbox", checked: true });
    const lblParties = h("span", null, t("اشخاص"));
    const lblProducts = h("span", null, t("کالاها و تنوع‌ها"));
    const lblEmployees = h("span", null, t("کارکنان"));
    const importBtn = h("button", { type: "button", class: "btn btn-primary btn-block", disabled: true }, t("افزودن موارد انتخاب‌شده"));
    const optionsBox = h("div", { hidden: true, style: "margin-top:12px" },
      h("label", { class: "check-row" }, optParties, lblParties),
      h("label", { class: "check-row" }, optProducts, lblProducts),
      h("label", { class: "check-row" }, optEmployees, lblEmployees),
      h("p", { class: "hint" }, t("فقط موارد جدید (هم‌نام با اطلاعات فعلی نیستند) اضافه می‌شوند. فاکتورها و موجودی‌ها دست‌نخورده می‌مانند.")),
      importBtn
    );

    let parsedBackup = null;
    fileInput.addEventListener("change", async () => {
      parsedBackup = null;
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
      parsedBackup = data.tables;
      const np = Array.isArray(parsedBackup.parties) ? parsedBackup.parties.length : 0;
      const npr = Array.isArray(parsedBackup.products) ? parsedBackup.products.length : 0;
      const ne = Array.isArray(parsedBackup.employees) ? parsedBackup.employees.length : 0;
      lblParties.textContent = t("اشخاص (") + formatNumber(np) + t(" مورد)");
      lblProducts.textContent = t("کالاها و تنوع‌ها (") + formatNumber(npr) + t(" مورد)");
      lblEmployees.textContent = t("کارکنان (") + formatNumber(ne) + t(" نفر)");
      optParties.checked = np > 0;
      optParties.disabled = np === 0;
      optProducts.checked = npr > 0;
      optProducts.disabled = npr === 0;
      optEmployees.checked = ne > 0;
      optEmployees.disabled = ne === 0;
      importBtn.disabled = np + npr + ne === 0;
      optionsBox.hidden = false;
    });

    importBtn.addEventListener("click", async () => {
      if (!parsedBackup) return;
      const payload = {
        parties: optParties.checked ? (parsedBackup.parties || []) : [],
        products: optProducts.checked ? (parsedBackup.products || []) : [],
        variants: optProducts.checked ? (parsedBackup.variants || []) : [],
        employees: optEmployees.checked ? (parsedBackup.employees || []) : [],
      };
      if (payload.parties.length + payload.products.length + payload.employees.length === 0) {
        msg.className = "msg bad";
        msg.textContent = t("حداقل یک مورد را انتخاب کنید.");
        return;
      }
      importBtn.disabled = true;
      msg.className = "msg ok";
      msg.textContent = t("در حال افزودن اطلاعات…");
      const res = await api("/api/data-manage/import", "POST", payload);
      importBtn.disabled = false;
      if (!res.ok) {
        msg.className = "msg bad";
        msg.textContent = errorText(res.error);
        return;
      }
      const parts = [];
      if (payload.parties.length > 0) {
        parts.push(t("اشخاص: ") + toFaDigits(res.added.parties) + t(" اضافه شد") +
          (res.skipped.parties > 0 ? " (" + toFaDigits(res.skipped.parties) + t(" تکراری)") : ""));
      }
      if (payload.products.length > 0) {
        parts.push(t("کالاها: ") + toFaDigits(res.added.products) + t(" اضافه شد") +
          (res.skipped.products > 0 ? " (" + toFaDigits(res.skipped.products) + t(" تکراری)") : ""));
      }
      if (payload.employees.length > 0) {
        parts.push(t("کارکنان: ") + toFaDigits(res.added.employees) + t(" اضافه شد") +
          (res.skipped.employees > 0 ? " (" + toFaDigits(res.skipped.employees) + t(" تکراری)") : ""));
      }
      msg.className = "msg ok";
      msg.textContent = parts.join(" · ");
      toast("اطلاعات وارد شد");
    });

    importBox.replaceChildren(
      h("div", { class: "card" },
        h("h2", { class: "section-title" }, t("ورود انتخابی از فایل پشتیبان")),
        h("p", { class: "note" },
          t("فایل پشتیبان (.json) را انتخاب کنید تا فقط اشخاص، کالاها یا کارکنان جدید به اطلاعات فعلی برنامه اضافه شوند.")),
        fileInput,
        optionsBox,
        msg
      )
    );
  }

  async function loadExpensesAll() {
    const all = [];
    let offset = 0;
    for (let page = 0; page < 10; page++) {
      const res = await api("/api/expenses?status=all&limit=200&offset=" + offset);
      if (!res.ok) return res;
      const rows = res.expenses || [];
      all.push(...rows);
      if (!res.hasMore || rows.length === 0) break;
      offset += rows.length;
    }
    return { ok: true, expenses: all };
  }

  async function loadTab() {
    if (activeTab === "import") {
      listBox.replaceChildren();
      renderImportTab();
      return;
    }
    listBox.replaceChildren(...skeletonList(5));
    if (activeTab === "expenses") {
      const res = await loadExpensesAll();
      if (!res.ok) {
        listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
        return;
      }
      items = res.expenses || [];
    } else {
      const url = activeTab === "parties"
        ? "/api/parties?archived=1"
        : activeTab === "products"
          ? "/api/products?archived=1"
          : "/api/employees?archived=1";
      const res = await api(url);
      if (!res.ok) {
        listBox.replaceChildren(h("div", { class: "empty" }, errorText(res.error)));
        return;
      }
      items = res[activeTab] || [];
    }
    drawList();
    if (pendingScrollY !== null) {
      const y = pendingScrollY;
      pendingScrollY = null;
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }

  function switchTab(next) {
    if (next === activeTab) return;
    const prevIdx = TABS.findIndex((t) => t.id === activeTab);
    const nextIdx = TABS.findIndex((t) => t.id === next);
    activeTab = next;
    tabBody.classList.remove("tab-pane-left", "tab-pane-right");
    void tabBody.offsetWidth;
    tabBody.classList.add(nextIdx > prevIdx ? "tab-pane-left" : "tab-pane-right");
    selectedIds.clear();
    filters.q = "";
    filters.role = "";
    filters.kind = "";
    filters.category = "";
    if (activeTab === "expenses" && filters.status === "archived") filters.status = "active";
    if (activeTab !== "expenses" && filters.status === "void") filters.status = "active";
    drawTabs();
    syncFiltersUi();
    loadTab();
  }

  view.replaceChildren(
    tabBar,
    tabBody
  );

  drawTabs();
  syncFiltersUi();
  loadTab();
}
