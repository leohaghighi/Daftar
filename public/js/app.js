// public/js/app.js
// Starts the app: checks login, draws the header/tab bar, and switches screens by URL hash.

import { api, setUnauthorizedHandler, clearWorkshopImagesCache, getWorkshopImages } from "./api.js";
import { iconSpan } from "./icons.js";

import {
  h, toFaDigits, jalaliText, setAppDefaults, getAppDefaults, formatMoney, parseHomeShortcuts, parseHomeSections, formatPercent, clearAllRouteStates, skeleton, resetSubnavState, applyHeaderBranding,
} from "./util.js";
import { JALALI_MONTHS, isoToJalali, isoToJalaliParts, todayIso } from "./jalali.js";
// Route modules are lazy-loaded via dynamic import() on navigation.

const root = document.getElementById("app");
let username = "";
let view = null;
let backButton = null;
let headerTitleEl = null;
let headerBreadcrumbsEl = null;
let headerBackupPill = null;
let tabbarEl = null;
let tabLinks = {};
let formDirty = false;
let routeSeq = 0;
const SEEN_VERSION_KEY = "ledger_seen_version";
let updateModalOpen = false;

const TABS = [
  { id: "home", href: "#/", icon: "🏠", label: "خانه" },
  { id: "invoices", href: "#/invoices", icon: "🧾", label: "فاکتورها" },
  { id: "parties", href: "#/accounts", icon: "📒", label: "مالی و اشخاص" },
  { id: "stock", href: "#/stock", icon: "📦", label: "کالا و انبار" },
  { id: "more", href: "#/more", icon: "☰", label: "بیشتر" },
];

async function boot() {
  clearWorkshopImagesCache();
  setUnauthorizedHandler(() => {}); // avoid loops while checking login
  root.replaceChildren(h("div", { class: "auth-wrap" }, h("div", { class: "note" }, "در حال بارگذاری…")));

  const me = await api("/api/me");
  if (me.ok) {
    username = me.user.username;
    window.__daftarLocalMode = !!me.localMode;
    if (me.settings) {
      setAppDefaults(me.settings);
    } else {
      const settings = await api("/api/settings");
      if (settings.ok) setAppDefaults(settings.settings);
    }
    setUnauthorizedHandler(boot);
    const defs = getAppDefaults();
    let seenOnboarding = false;
    try { seenOnboarding = localStorage.getItem("daftar_onboarding_done") === "1"; } catch {}
    if (defs.onboarding_done !== "1" && !seenOnboarding && !(defs.workshop_name || "").trim()) {
      const { renderWelcome } = await import("./welcome.js");
      await renderWelcome(root, () => {
        drawShell();
        route();
        initVersionWatcher();
      });
      return;
    }
    drawShell();
    route();
    initVersionWatcher();
    return;
  }
  if (me.error === "network_error") {
    const { renderAuth } = await import("./auth-view.js");
    renderAuth(root, "login", boot, "ارتباط با سرور برقرار نشد.");
    return;
  }
  const [status, { renderAuth }] = await Promise.all([
    api("/api/setup-status"),
    import("./auth-view.js"),
  ]);
  renderAuth(root, status.ok && status.needsSetup ? "setup" : "login", boot, "", { localMode: !!(status.ok && status.localMode) });
}

function showLeaveConfirm(onConfirm) {
  const backdrop = h("div", { class: "modal-backdrop" });
  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  backdrop.append(
    h("div", { class: "modal-sheet" },
      h("h2", { class: "section-title" }, "لغو فرم؟"),
      h("p", { class: "note" }, "تغییراتی که وارد کرده‌اید ذخیره نشده است. می‌خواهید خارج شوید؟"),
      h("div", { class: "btn-row" },
        h("button", { type: "button", class: "btn", onclick: close }, "ادامه ویرایش"),
        h("button", {
          type: "button",
          class: "btn btn-danger",
          onclick: () => { close(); onConfirm(); },
        }, "بله، لغو شود")
      )
    )
  );
  document.body.append(backdrop);
}

function parentHash(hash) {
  let m;
  if ((m = hash.match(/^#\/products\/(\d+)\/(?:adjust|edit|movements|price-history)(?:\?.*)?$/))) return "#/products/" + m[1];
  if (hash.startsWith("#/products/")) return "#/products";
  if (hash.startsWith("#/parties/")) return "#/parties";
  if (hash.startsWith("#/invoices/new/purchase")) return "#/invoices/purchase";
  if (hash.startsWith("#/invoices/new/sale")) return "#/invoices/sale";
  if (hash.startsWith("#/invoices/shipping")) return "#/invoices/sale";
  if ((m = hash.match(/^#\/invoices\/(\d+)\/edit$/))) return "#/invoices/" + m[1];
  if (/^#\/invoices\/\d+$/.test(hash)) return "#/invoices";
  if (hash.startsWith("#/returns/")) return "#/returns";
  if (hash.startsWith("#/stock/")) return "#/stock";
  if (hash.startsWith("#/payments/")) return "#/payments";
  if (hash.startsWith("#/accounts/")) return "#/accounts";
  if (hash.startsWith("#/expenses/")) return "#/expenses";
  if ((m = hash.match(/^#\/employees\/(\d+)\/edit$/))) return "#/employees/" + m[1];
  if (hash.startsWith("#/employees/") || hash.startsWith("#/payroll/")) return "#/employees";
  if (hash.startsWith("#/reports/")) return "#/reports";
  if (hash.startsWith("#/settings/")) return "#/settings";
  if (["#/expenses", "#/employees", "#/reports", "#/usd", "#/backup", "#/settings", "#/data-manage", "#/fiscal-close"].includes(hash)) return "#/more";
  return "#/";
}

const DM_DETAIL_RE = /^#\/(accounts|products|employees|expenses)\/\d+(?:\?.*)?$/;
const DM_BACK_TARGETS = new Set(["#/accounts", "#/stock", "#/products", "#/employees", "#/expenses"]);
const ACC_CHILD_RE = /^#\/(invoices|payments|returns)\/(?:new(?:\/(?:purchase|sale|in|out))?|\d+(?:\/edit)?)(?:\?.*)?$/;
const ACC_BACK_TARGETS = new Set(["#/invoices", "#/invoices/sale", "#/invoices/purchase", "#/payments", "#/returns"]);
const ROOT_TABS = new Set(["#/", "#", "#/invoices", "#/invoices/sale", "#/accounts", "#/stock", "#/more"]);

let navStack = [];
let currentTrackedHash = "";
let isBackNav = false;

function isFormRoute(hash) {
  const clean = (hash || "").split("?")[0];
  return (
    /\/(new|edit|adjust|increase|bulk-price|work|pay)$/.test(clean) ||
    /\/new\//.test(clean) ||
    /^#\/parties\/\d+$/.test(clean) ||
    /^#\/settings\/(workshop|defaults|security)$/.test(clean) ||
    /^#\/payroll\/\d+\/\d+\/\d+$/.test(clean)
  );
}

function isDmReturnDetail(hash) {
  return sessionStorage.getItem("ledger_dm_return") === "1" && DM_DETAIL_RE.test(hash || "");
}

function getAccountReturnTarget(hash) {
  const ret = sessionStorage.getItem("ledger_account_return");
  return ret && ACC_CHILD_RE.test(hash || "") ? ret : null;
}

function getBackTarget(hash) {
  if (isDmReturnDetail(hash)) return "#/data-manage";
  const accRet = getAccountReturnTarget(hash);
  if (accRet) return accRet;
  if (ROOT_TABS.has(hash || "#/")) return "#/";
  if (navStack.length > 0) return navStack[navStack.length - 1];
  return parentHash(hash);
}

function navigateBack() {
  const cur = location.hash || "#/";
  if (isDmReturnDetail(cur)) {
    isBackNav = true;
    location.hash = "#/data-manage";
    return;
  }
  const accRet = getAccountReturnTarget(cur);
  if (accRet) {
    isBackNav = true;
    location.hash = accRet;
    return;
  }
  if (!ROOT_TABS.has(cur) && navStack.length > 0) {
    const target = navStack.pop();
    isBackNav = true;
    location.hash = target;
    return;
  }
  isBackNav = true;
  location.hash = parentHash(cur);
}

window.__ledgerAfterSave = (fallbackHash) => {
  if (navStack.length > 0) {
    const top = navStack[navStack.length - 1];
    if (top && !isFormRoute(top) && top !== (location.hash || "#/")) {
      navStack.pop();
      isBackNav = true;
      location.hash = top;
      return;
    }
  }
  location.hash = fallbackHash;
};

function getBreadcrumbs(hash) {
  let m;
  if (isDmReturnDetail(hash)) {
    const tail = hash.startsWith("#/accounts/")
      ? "صورتحساب"
      : hash.startsWith("#/products/")
        ? "جزئیات کالا"
        : hash.startsWith("#/employees/")
          ? "جزئیات کارمند"
          : "جزئیات هزینه";
    return [
      { label: "بیشتر", href: "#/more" },
      { label: "مدیریت اطلاعات", href: "#/data-manage" },
      { label: tail },
    ];
  }
  if (hash === "#/products") return [{ label: "کالا و انبار", href: "#/stock" }, { label: "کالاها" }];
  if (hash === "#/products/bulk-price") return [{ label: "کالا و انبار", href: "#/stock" }, { label: "تغییر قیمت گروهی" }];
  if (hash === "#/products/new") return [{ label: "کالا و انبار", href: "#/stock" }, { label: "کالای جدید" }];
  if ((m = hash.match(/^#\/products\/(\d+)\/adjust(?:\?.*)?$/))) return [{ label: "کالا و انبار", href: "#/stock" }, { label: "جزئیات کالا", href: "#/products/" + m[1] }, { label: "تعدیل موجودی" }];
  if ((m = hash.match(/^#\/products\/(\d+)\/edit$/))) return [{ label: "کالا و انبار", href: "#/stock" }, { label: "جزئیات کالا", href: "#/products/" + m[1] }, { label: "ویرایش کالا" }];
  if ((m = hash.match(/^#\/products\/(\d+)\/movements(?:\?.*)?$/))) return [{ label: "کالا و انبار", href: "#/stock" }, { label: "جزئیات کالا", href: "#/products/" + m[1] }, { label: "گردش موجودی" }];
  if ((m = hash.match(/^#\/products\/(\d+)\/price-history$/))) return [{ label: "کالا و انبار", href: "#/stock" }, { label: "جزئیات کالا", href: "#/products/" + m[1] }, { label: "تاریخچه قیمت" }];
  if (/^#\/products\/\d+/.test(hash)) return [{ label: "کالا و انبار", href: "#/stock" }, { label: "جزئیات کالا" }];
  if (hash.startsWith("#/stock?")) return [{ label: "کالا و انبار" }];
  if (hash === "#/stock") return [{ label: "کالا و انبار" }];
  if (hash === "#/stock/increase") return [{ label: "کالا و انبار", href: "#/stock" }, { label: "موجودی" }];
  if (/^#\/stock\/\d+$/.test(hash)) return [{ label: "کالا و انبار", href: "#/stock" }, { label: "گردش موجودی" }];

  if (hash === "#/parties") return [{ label: "مالی و اشخاص", href: "#/accounts" }, { label: "اشخاص" }];
  if (hash === "#/parties/new") return [{ label: "مالی و اشخاص", href: "#/accounts" }, { label: "شخص جدید" }];
  if (/^#\/parties\/\d+$/.test(hash)) return [{ label: "مالی و اشخاص", href: "#/accounts" }, { label: "ویرایش شخص" }];
  if (hash.startsWith("#/accounts?")) return [{ label: "مالی و اشخاص" }];
  if (hash === "#/accounts") return [{ label: "مالی و اشخاص" }];
  if (/^#\/accounts\/\d+$/.test(hash)) return [{ label: "مالی و اشخاص", href: "#/accounts" }, { label: "صورتحساب" }];
  if (hash === "#/payments") return [{ label: "مالی و اشخاص", href: "#/accounts" }, { label: "دریافت و پرداخت" }];
  if (hash.startsWith("#/payments/new/in")) return [{ label: "دریافت و پرداخت", href: "#/payments" }, { label: "دریافت جدید" }];
  if (hash.startsWith("#/payments/new/out")) return [{ label: "دریافت و پرداخت", href: "#/payments" }, { label: "پرداخت جدید" }];
  if (/^#\/payments\/\d+$/.test(hash)) return [{ label: "دریافت و پرداخت", href: "#/payments" }, { label: "جزئیات تراکنش" }];

  if (hash === "#/invoices") return [{ label: "فاکتورها" }];
  if (hash === "#/invoices/sale") return [{ label: "فاکتورها", href: "#/invoices" }, { label: "فروش" }];
  if (hash.startsWith("#/invoices/shipping")) return [{ label: "فاکتورها", href: "#/invoices" }, { label: "وضعیت ارسال" }];
  if (hash === "#/invoices/purchase") return [{ label: "فاکتورها", href: "#/invoices" }, { label: "خرید" }];
  if (hash.startsWith("#/invoices/new/sale")) return [{ label: "فاکتورها", href: "#/invoices/sale" }, { label: "فروش جدید" }];
  if (hash.startsWith("#/invoices/new/purchase")) return [{ label: "فاکتورها", href: "#/invoices/purchase" }, { label: "خرید جدید" }];
  if (/^#\/invoices\/\d+\/edit$/.test(hash)) return [{ label: "فاکتورها", href: "#/invoices" }, { label: "ویرایش فاکتور" }];
  if (/^#\/invoices\/\d+$/.test(hash)) return [{ label: "فاکتورها", href: "#/invoices" }, { label: "جزئیات فاکتور" }];
  if (hash === "#/returns") return [{ label: "فاکتورها", href: "#/invoices" }, { label: "مرجوعی‌ها" }];
  if (hash.startsWith("#/returns/new")) return [{ label: "مرجوعی‌ها", href: "#/returns" }, { label: "مرجوعی جدید" }];
  if (/^#\/returns\/\d+$/.test(hash)) return [{ label: "مرجوعی‌ها", href: "#/returns" }, { label: "جزئیات مرجوعی" }];

  if (hash === "#/more") return [{ label: "بیشتر" }];
  if (hash === "#/expenses") return [{ label: "بیشتر", href: "#/more" }, { label: "هزینه‌ها" }];
  if (hash === "#/expenses/new") return [{ label: "هزینه‌ها", href: "#/expenses" }, { label: "هزینه جدید" }];
  if (/^#\/expenses\/\d+$/.test(hash)) return [{ label: "هزینه‌ها", href: "#/expenses" }, { label: "جزئیات هزینه" }];
  if (hash === "#/employees") return [{ label: "بیشتر", href: "#/more" }, { label: "کارکنان و حقوق" }];
  if (hash === "#/employees/new") return [{ label: "کارکنان و حقوق", href: "#/employees" }, { label: "کارمند جدید" }];
  if (/^#\/employees\/\d+\/edit$/.test(hash)) return [{ label: "کارکنان و حقوق", href: "#/employees" }, { label: "ویرایش کارمند" }];
  if (/^#\/employees\/\d+$/.test(hash)) return [{ label: "کارکنان و حقوق", href: "#/employees" }, { label: "جزئیات کارمند" }];
  if (/^#\/payroll\/\d+\/\d+\/\d+\/pay$/.test(hash)) return [{ label: "کارکنان و حقوق", href: "#/employees" }, { label: "پرداخت حقوق" }];
  if (/^#\/payroll\//.test(hash)) return [{ label: "کارکنان و حقوق", href: "#/employees" }, { label: "ثبت کارکرد" }];
  if (hash === "#/reports") return [{ label: "بیشتر", href: "#/more" }, { label: "گزارش‌ها" }];
  if (hash === "#/reports/usd-gap") return [{ label: "گزارش‌ها", href: "#/reports" }, { label: "زیر قیمت (دلار)" }];
  if (hash === "#/reports/production") return [{ label: "گزارش‌ها", href: "#/reports" }, { label: "تولید" }];
  if (hash.startsWith("#/reports/monthly")) return [{ label: "گزارش‌ها", href: "#/reports" }, { label: "جزئیات ماه به ماه" }];
  if (hash === "#/reports/yearly-sales") return [{ label: "گزارش‌ها", href: "#/reports" }, { label: "مقایسهٔ فروش سالانه" }];
  if (hash.startsWith("#/reports/products")) return [{ label: "گزارش‌ها", href: "#/reports" }, { label: "کالاهای برتر" }];
  if (hash.startsWith("#/reports/customers/")) return [{ label: "مشتریان برتر", href: "#/reports/customers" }, { label: "کالاهای مشتری" }];
  if (hash.startsWith("#/reports/customers")) return [{ label: "گزارش‌ها", href: "#/reports" }, { label: "مشتریان برتر" }];
  if (hash === "#/usd") return [{ label: "بیشتر", href: "#/more" }, { label: "نرخ دلار" }];
  if (hash === "#/backup") return [{ label: "بیشتر", href: "#/more" }, { label: "پشتیبان‌گیری" }];
  if (hash === "#/settings") return [{ label: "بیشتر", href: "#/more" }, { label: "تنظیمات" }];
  if ((m = hash.match(/^#\/settings\/(workshop|defaults|telegram|offline|security|account|reset)$/))) {
    const names = {
      workshop: "مشخصات کارگاه و فاکتور",
      defaults: "پیش‌فرض‌ها و ظاهر",
      telegram: "ربات تلگرام",
      offline: "قطع اینترنت",
      security: "امنیت و رمز عبور",
      account: "پشتیبان‌گیری و حساب",
      reset: "ریست اطلاعات",
    };
    return [{ label: "بیشتر", href: "#/more" }, { label: "تنظیمات", href: "#/settings" }, { label: names[m[1]] || m[1] }];
  }
  if (hash === "#/data-manage") return [{ label: "بیشتر", href: "#/more" }, { label: "مدیریت اطلاعات" }];
  if (hash === "#/fiscal-close") return [{ label: "بیشتر", href: "#/more" }, { label: "بستن سال مالی و آرشیو" }];
  return [];
}

function setBackButtonIcon(isToHome) {
  if (!backButton) return;
  if (isToHome) {
    backButton.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4.5v-6h3v6H18a1 1 0 0 0 1-1V9.5"/>' +
      "</svg>";
    backButton.setAttribute("aria-label", "بازگشت به خانه");
  } else {
    backButton.textContent = "→";
    backButton.setAttribute("aria-label", "بازگشت");
  }
}

function updateHeaderNav(hash, isHome) {
  if (backButton) {
    backButton.hidden = isHome;
    if (!isHome) setBackButtonIcon(getBackTarget(hash) === "#/");
  }
  if (headerTitleEl) headerTitleEl.hidden = !isHome;
  if (!headerBreadcrumbsEl) return;
  if (isHome) {
    headerBreadcrumbsEl.hidden = true;
    headerBreadcrumbsEl.replaceChildren();
    return;
  }
  const crumbs = getBreadcrumbs(hash);
  if (crumbs.length === 0) {
    headerBreadcrumbsEl.hidden = true;
    if (headerTitleEl) headerTitleEl.hidden = false;
    return;
  }
  headerBreadcrumbsEl.hidden = false;
  const nodes = [];
  crumbs.forEach((c, idx) => {
    if (idx > 0) nodes.push(h("span", { class: "header-crumb-sep", "aria-hidden": "true" }, "‹"));
    if (c.href && idx < crumbs.length - 1) {
      const a = h("a", { class: "header-crumb-link", href: c.href }, c.label);
      a.addEventListener("click", (e) => {
        if (formDirty) {
          e.preventDefault();
          showLeaveConfirm(() => {
            formDirty = false;
            location.hash = c.href;
          });
        }
      });
      nodes.push(a);
    } else {
      nodes.push(h("span", { class: "header-crumb-current" }, c.label));
    }
  });
  headerBreadcrumbsEl.replaceChildren(...nodes);
}

function handleBackClick() {
  if (formDirty) {
    showLeaveConfirm(() => {
      formDirty = false;
      navigateBack();
    });
    return;
  }
  navigateBack();
}

function drawShell() {
  view = h("main", { id: "view", class: "container" });
  const markDirty = (e) => {
    if (e.target && e.target.closest("form")) formDirty = true;
  };
  view.addEventListener("input", markDirty);
  view.addEventListener("change", markDirty);
  view.addEventListener("ledger:clean", () => { formDirty = false; });
  view.addEventListener("click", (e) => {
    const link = e.target && e.target.closest('a[href^="#/"]');
    if (link) {
      let target = link.getAttribute("href");
      const accRet = getAccountReturnTarget(location.hash);
      if (isDmReturnDetail(location.hash) && DM_BACK_TARGETS.has(target)) {
        target = "#/data-manage";
        if (!formDirty) {
          e.preventDefault();
          location.hash = target;
          return;
        }
      } else if (accRet && ACC_BACK_TARGETS.has(target)) {
        target = accRet;
        if (!formDirty) {
          e.preventDefault();
          location.hash = target;
          return;
        }
      }
      if (formDirty) {
        e.preventDefault();
        showLeaveConfirm(() => {
          formDirty = false;
          location.hash = target;
        });
        return;
      }
    }
    if (e.target && e.target.closest('form button:not([type="submit"])')) formDirty = true;
  });

  backButton = h("button", {
    type: "button",
    class: "header-back",
    "aria-label": "بازگشت",
    hidden: true,
    onclick: handleBackClick,
  }, "→");

  tabLinks = {};
  const tabbar = h("nav", { class: "tabbar" },
    TABS.map((t) => {
      const link = h("a", {
        href: t.href,
        onclick: () => {
          navStack = [];
          clearAllRouteStates();
          isBackNav = true;
        },
      }, iconSpan(t.icon), t.label);
      tabLinks[t.id] = link;
      return link;
    })
  );
  headerBackupPill = h("a", {
    class: "header-backup-pill",
    href: "#/backup",
    hidden: true,
    title: "آخرین پشتیبان",
  });
  headerTitleEl = h("span", { class: "header-title" }, "");
  headerBreadcrumbsEl = h("nav", { class: "header-breadcrumbs", "aria-label": "مسیر صفحه", hidden: true });
  tabbarEl = tabbar;
  root.replaceChildren(
    h("header", { class: "app-header" }, backButton, headerTitleEl, headerBreadcrumbsEl, headerBackupPill),
    view,
    tabbar
  );
  applyHeaderBranding(getAppDefaults(), window.__daftarWorkshopLogo || "");
  if ((getAppDefaults().home_header_mode || "workshop") === "logo") {
    getWorkshopImages().then((imgs) => {
      window.__daftarWorkshopLogo = imgs.workshop_logo || "";
      applyHeaderBranding(getAppDefaults(), window.__daftarWorkshopLogo);
    });
  }
}

function setActiveTab(id) {
  for (const key of Object.keys(tabLinks)) tabLinks[key].classList.toggle("active", key === id);
}

async function loadAndRun(seq, modulePath, fn) {
  try {
    const mod = await import(modulePath);
    if (seq !== routeSeq) return;
    await fn(mod);
  } catch (err) {
    console.error("Route error:", modulePath, err);
    if (seq === routeSeq && view) {
      view.replaceChildren(
        h("div", { class: "empty" }, "خطا در بارگذاری صفحه. لطفاً دوباره تلاش کنید."),
        h("button", { type: "button", class: "btn btn-block", onclick: () => route() }, "تلاش مجدد")
      );
    }
  }
}

const SUBNAV_HASHES = new Set([
  "#/accounts", "#/parties", "#/payments",
  "#/stock", "#/stock/increase", "#/products/bulk-price",
  "#/invoices", "#/invoices/sale", "#/invoices/purchase", "#/invoices/shipping", "#/returns",
]);

function route() {
  if (!view) return;
  const seq = ++routeSeq;
  formDirty = false;
  view.classList.remove("tab-slide-left", "tab-slide-right");
  const hash = location.hash || "#/";
  const baseHash = hash.split("?")[0];
  if (!SUBNAV_HASHES.has(baseHash)) resetSubnavState();
  if (hash === "#/" || hash === "#") {
    navStack = [];
    clearAllRouteStates();
  } else if (!isBackNav && currentTrackedHash && currentTrackedHash !== hash) {
    if (!isFormRoute(currentTrackedHash) && !ROOT_TABS.has(hash)) {
      if (navStack[navStack.length - 1] !== currentTrackedHash) {
        navStack.push(currentTrackedHash);
        if (navStack.length > 30) navStack.shift();
      }
    } else if (ROOT_TABS.has(hash)) {
      navStack = [];
    }
  }
  isBackNav = false;
  currentTrackedHash = hash;
  if (hash !== "#/data-manage" && !DM_DETAIL_RE.test(hash)) {
    sessionStorage.removeItem("ledger_dm_return");
    sessionStorage.removeItem("ledger_dm_state");
  }
  if (!ACC_CHILD_RE.test(hash)) {
    sessionStorage.removeItem("ledger_account_return");
  }
  const isHome = hash === "#/" || hash === "#";
  const hideTabbar = isFormRoute(hash);
  if (tabbarEl) tabbarEl.hidden = hideTabbar;
  if (view) view.classList.toggle("no-tabbar", hideTabbar);
  updateHeaderNav(hash, isHome);
  updateHeaderBackupPill(isHome);
  window.scrollTo(0, 0);

  let m;
  if (hash === "#/welcome") {
    loadAndRun(seq, "./welcome.js", (mod) => mod.renderWelcome(root, () => {
      location.hash = "#/";
      drawShell();
      route();
    }));
    return;
  }
  if (isHome) {
    applyHeaderBranding(getAppDefaults(), window.__daftarWorkshopLogo || "");
    if ((getAppDefaults().home_header_mode || "workshop") === "logo" && !window.__daftarWorkshopLogo) {
      getWorkshopImages().then((imgs) => {
        window.__daftarWorkshopLogo = imgs.workshop_logo || "";
        applyHeaderBranding(getAppDefaults(), window.__daftarWorkshopLogo);
      });
    }
  }
  if (hash === "#/products") {
    setActiveTab("stock");
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductList(view));
  } else if (hash === "#/products/bulk-price") {
    setActiveTab("stock");
    loadAndRun(seq, "./bulk-price.js", (mod) => mod.renderBulkPrice(view));
  } else if (hash === "#/products/new") {
    setActiveTab("stock");
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductForm(view, "new"));
  } else if ((m = hash.match(/^#\/products\/(\d+)\/adjust(?:\?(.*))?$/))) {
    setActiveTab("stock");
    const idArg = m[1];
    const variantId = Number(new URLSearchParams(m[2] || "").get("variant")) || null;
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductAdjust(view, idArg, variantId));
  } else if ((m = hash.match(/^#\/products\/(\d+)\/edit$/))) {
    setActiveTab("stock");
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductForm(view, m[1]));
  } else if ((m = hash.match(/^#\/products\/(\d+)\/movements(?:\?(.*))?$/))) {
    setActiveTab("stock");
    const idArg = m[1];
    const variantId = Number(new URLSearchParams(m[2] || "").get("variant")) || null;
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductMovements(view, idArg, variantId));
  } else if ((m = hash.match(/^#\/products\/(\d+)\/price-history$/))) {
    setActiveTab("stock");
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductPriceHistory(view, m[1]));
  } else if ((m = hash.match(/^#\/products\/(\d+)(?:\?(.*))?$/))) {
    setActiveTab("stock");
    const idArg = m[1];
    const variantId = Number(new URLSearchParams(m[2] || "").get("variant")) || null;
    loadAndRun(seq, "./products.js", (mod) => mod.renderProductDetail(view, idArg, variantId));
  } else if (hash === "#/parties") {
    setActiveTab("parties");
    loadAndRun(seq, "./parties.js", (mod) => mod.renderPartyList(view));
  } else if ((m = hash.match(/^#\/parties\/(new|\d+)$/))) {
    setActiveTab("parties");
    const idArg = m[1];
    loadAndRun(seq, "./parties.js", (mod) => mod.renderPartyForm(view, idArg));
  } else if ((m = hash.match(/^#\/invoices\/shipping(?:\?(.*))?$/))) {
    setActiveTab("invoices");
    const f = new URLSearchParams(m[1] || "").get("filter") || "all";
    loadAndRun(seq, "./invoices.js", (mod) => mod.renderShippingList(view, f));
  } else if ((m = hash.match(/^#\/invoices(?:\/(purchase|sale))?(?:\?(.*))?$/))) {
    setActiveTab("invoices");
    const invType = m[1] || "sale";
    const pay = new URLSearchParams(m[2] || "").get("pay") || "";
    loadAndRun(seq, "./invoices.js", (mod) => mod.renderInvoiceList(view, invType, pay));
  } else if ((m = hash.match(/^#\/invoices\/new\/(purchase|sale)(?:\?(.*))?$/))) {
    setActiveTab("invoices");
    const invType = m[1];
    const q = new URLSearchParams(m[2] || "");
    const partyId = Number(q.get("party")) || null;
    loadAndRun(seq, "./invoices.js", (mod) => mod.renderInvoiceForm(view, invType, null, partyId));
  } else if ((m = hash.match(/^#\/invoices\/(\d+)\/edit$/))) {
    setActiveTab("invoices");
    const invId = Number(m[1]);
    loadAndRun(seq, "./invoices.js", (mod) => mod.renderInvoiceForm(view, "sale", invId));
  } else if ((m = hash.match(/^#\/invoices\/(\d+)$/))) {
    setActiveTab("invoices");
    const invId = Number(m[1]);
    loadAndRun(seq, "./invoices.js", (mod) => mod.renderInvoiceDetail(view, invId));
  } else if (hash === "#/returns") {
    setActiveTab("invoices");
    loadAndRun(seq, "./returns.js", (mod) => mod.renderReturnList(view));
  } else if ((m = hash.match(/^#\/returns\/new(?:\?(.*))?$/))) {
    setActiveTab("invoices");
    const q = new URLSearchParams(m[1] || "");
    const recreateId = Number(q.get("recreate")) || null;
    const partyId = Number(q.get("party")) || null;
    loadAndRun(seq, "./returns.js", (mod) => mod.renderReturnForm(view, recreateId, partyId));
  } else if ((m = hash.match(/^#\/returns\/(\d+)$/))) {
    setActiveTab("invoices");
    const retId = Number(m[1]);
    loadAndRun(seq, "./returns.js", (mod) => mod.renderReturnDetail(view, retId));
  } else if ((m = hash.match(/^#\/stock(?:\?(.*))?$/))) {
    setActiveTab("stock");
    const lvl = new URLSearchParams(m[1] || "").get("level") || "all";
    loadAndRun(seq, "./stock.js", (mod) => mod.renderStockList(view, lvl));
  } else if (hash === "#/stock/increase") {
    setActiveTab("stock");
    loadAndRun(seq, "./stock.js", (mod) => mod.renderStockIncrease(view));
  } else if ((m = hash.match(/^#\/stock\/(\d+)$/))) {
    setActiveTab("stock");
    const varId = Number(m[1]);
    loadAndRun(seq, "./stock.js", (mod) => mod.renderStockDetail(view, varId));
  } else if (hash === "#/payments") {
    setActiveTab("parties");
    loadAndRun(seq, "./payments.js", (mod) => mod.renderPaymentList(view));
  } else if ((m = hash.match(/^#\/payments\/new\/(in|out)(?:\?(.*))?$/))) {
    setActiveTab("parties");
    const dir = m[1];
    const q = new URLSearchParams(m[2] || "");
    const opts = { party: Number(q.get("party")) || null, invoice: Number(q.get("invoice")) || null };
    loadAndRun(seq, "./payments.js", (mod) => mod.renderPaymentForm(view, dir, opts));
  } else if ((m = hash.match(/^#\/payments\/(\d+)$/))) {
    setActiveTab("parties");
    const payId = Number(m[1]);
    loadAndRun(seq, "./payments.js", (mod) => mod.renderPaymentDetail(view, payId));
  } else if ((m = hash.match(/^#\/accounts(?:\?(.*))?$/))) {
    setActiveTab("parties");
    const tab = new URLSearchParams(m[1] || "").get("tab") || "debtors";
    loadAndRun(seq, "./accounts.js", (mod) => mod.renderAccountList(view, tab));
  } else if ((m = hash.match(/^#\/accounts\/(\d+)$/))) {
    setActiveTab("parties");
    const partyId = Number(m[1]);
    loadAndRun(seq, "./accounts.js", (mod) => mod.renderAccountDetail(view, partyId));
  } else if (hash === "#/expenses") {
    setActiveTab("more");
    loadAndRun(seq, "./expenses.js", (mod) => mod.renderExpenseList(view));
  } else if (hash === "#/expenses/new") {
    setActiveTab("more");
    loadAndRun(seq, "./expenses.js", (mod) => mod.renderExpenseForm(view));
  } else if ((m = hash.match(/^#\/expenses\/(\d+)$/))) {
    setActiveTab("more");
    const expId = Number(m[1]);
    loadAndRun(seq, "./expenses.js", (mod) => mod.renderExpenseDetail(view, expId));
  } else if (hash === "#/employees") {
    setActiveTab("more");
    loadAndRun(seq, "./employees.js", (mod) => mod.renderPayrollOverview(view));
  } else if (hash === "#/employees/new") {
    setActiveTab("more");
    loadAndRun(seq, "./employees.js", (mod) => mod.renderEmployeeForm(view, "new"));
  } else if ((m = hash.match(/^#\/employees\/(\d+)\/edit$/))) {
    setActiveTab("more");
    const empId = m[1];
    loadAndRun(seq, "./employees.js", (mod) => mod.renderEmployeeForm(view, empId));
  } else if ((m = hash.match(/^#\/employees\/(\d+)$/))) {
    setActiveTab("more");
    const empId = Number(m[1]);
    loadAndRun(seq, "./employees.js", (mod) => mod.renderEmployeeDetail(view, empId));
  } else if ((m = hash.match(/^#\/payroll\/(\d+)\/(\d+)\/(\d+)\/pay$/))) {
    setActiveTab("more");
    const empId = Number(m[1]), jy = Number(m[2]), jm = Number(m[3]);
    loadAndRun(seq, "./employees.js", (mod) => mod.renderEmployeePay(view, empId, jy, jm));
  } else if ((m = hash.match(/^#\/payroll\/(\d+)\/(\d+)\/(\d+)(?:\/work)?$/))) {
    setActiveTab("more");
    const empId = Number(m[1]), jy = Number(m[2]), jm = Number(m[3]);
    loadAndRun(seq, "./employees.js", (mod) => mod.renderEmployeeWork(view, empId, jy, jm));
  } else if (hash === "#/reports") {
    setActiveTab("more");
    loadAndRun(seq, "./reports.js", (mod) => mod.renderReports(view));
  } else if (hash === "#/reports/usd-gap") {
    setActiveTab("more");
    loadAndRun(seq, "./usd.js", (mod) => mod.renderUsdGap(view));
  } else if (hash === "#/reports/production") {
    setActiveTab("more");
    loadAndRun(seq, "./reports.js", (mod) => mod.renderProductionReport(view));
  } else if (hash === "#/reports/yearly-sales") {
    setActiveTab("more");
    loadAndRun(seq, "./reports.js", (mod) => mod.renderYearlySalesReport(view));
  } else if ((m = hash.match(/^#\/reports\/monthly(?:\?(.*))?$/))) {
    setActiveTab("more");
    const q = new URLSearchParams(m[1] || "");
    const p = isoToJalaliParts(todayIso()) || [1405, 1, 1];
    const yr = Number(q.get("year")) || p[0];
    loadAndRun(seq, "./reports.js", (mod) => mod.renderMonthlyComparisonReport(view, yr));
  } else if ((m = hash.match(/^#\/reports\/products(?:\?(.*))?$/))) {
    setActiveTab("more");
    const q = new URLSearchParams(m[1] || "");
    const p = isoToJalaliParts(todayIso()) || [1405, 1, 1];
    const yr = Number(q.get("year")) || p[0];
    const mo = q.has("month") ? Number(q.get("month")) : p[1];
    loadAndRun(seq, "./reports.js", (mod) => mod.renderTopProductsReport(view, yr, mo));
  } else if ((m = hash.match(/^#\/reports\/customers\/(\d+)(?:\?(.*))?$/))) {
    setActiveTab("more");
    const pid = Number(m[1]);
    const q = new URLSearchParams(m[2] || "");
    const p = isoToJalaliParts(todayIso()) || [1405, 1, 1];
    const yr = Number(q.get("year")) || p[0];
    const mo = q.has("month") ? Number(q.get("month")) : p[1];
    loadAndRun(seq, "./reports.js", (mod) => mod.renderCustomerProductsReport(view, pid, yr, mo));
  } else if ((m = hash.match(/^#\/reports\/customers(?:\?(.*))?$/))) {
    setActiveTab("more");
    const q = new URLSearchParams(m[1] || "");
    const p = isoToJalaliParts(todayIso()) || [1405, 1, 1];
    const yr = Number(q.get("year")) || p[0];
    const mo = q.has("month") ? Number(q.get("month")) : p[1];
    loadAndRun(seq, "./reports.js", (mod) => mod.renderCustomerRankingReport(view, yr, mo));
  } else if (hash === "#/usd") {
    setActiveTab("more");
    loadAndRun(seq, "./usd.js", (mod) => mod.renderUsd(view));
  } else if (hash === "#/backup") {
    setActiveTab("more");
    loadAndRun(seq, "./backup.js", (mod) => mod.renderBackup(view));
  } else if ((m = hash.match(/^#\/settings(?:\/([a-z-]+))?$/))) {
    setActiveTab("more");
    const sec = m[1] || "";
    loadAndRun(seq, "./settings.js", (mod) => mod.renderSettings(view, sec));
  } else if (hash === "#/data-manage") {
    setActiveTab("more");
    loadAndRun(seq, "./data-manage.js", (mod) => mod.renderDataManage(view));
  } else if (hash === "#/fiscal-close") {
    setActiveTab("more");
    loadAndRun(seq, "./fiscal-close.js", (mod) => mod.renderFiscalClose(view));
  } else if (hash === "#/more") {
    setActiveTab("more");
    renderMore();
  } else {
    setActiveTab("home");
    renderHome(seq);
  }
}

function formatLastBackupShort() {
  const raw = Number(getAppDefaults().last_backup_at);
  if (!Number.isFinite(raw) || raw <= 0) return "بدون پشتیبان";
  const tehran = new Date(raw + 3.5 * 3600 * 1000);
  const iso = tehran.toISOString().slice(0, 10);
  const hm = tehran.toISOString().slice(11, 16);
  const todayTehran = new Date(Date.now() + 3.5 * 3600 * 1000).toISOString().slice(0, 10);
  if (iso === todayTehran) return "امروز " + toFaDigits(hm);
  return jalaliText(iso) + " — " + toFaDigits(hm);
}

window.addEventListener("daftar:local-pill-update", () => updateHeaderBackupPill(location.hash === "" || location.hash === "#" || location.hash === "#/"));

function updateHeaderBackupPill(isHome) {
  if (!headerBackupPill) return;
  const defs = getAppDefaults();
  if (window.__daftarLocalMode) {
    const show = Boolean(isHome);
    headerBackupPill.hidden = !show;
    if (show) {
      const killOn = defs.offline_kill_switch === "1";
      headerBackupPill.href = "#/settings";
      headerBackupPill.textContent = killOn ? "🔌 آفلاین (قطع اینترنت)" : "💻 نسخه محلی";
    }
    return;
  }
  const show = Boolean(isHome) && defs.show_header_backup !== false;
  headerBackupPill.hidden = !show;
  if (show) {
    headerBackupPill.href = "#/backup";
    headerBackupPill.textContent = "💾 " + formatLastBackupShort();
  }
}

function renderLastBackupBadge() {
  const raw = Number(getAppDefaults().last_backup_at);
  let text = "هنوز پشتیبانی ثبت نشده است";
  if (Number.isFinite(raw) && raw > 0) {
    const tehran = new Date(raw + 3.5 * 3600 * 1000);
    const iso = tehran.toISOString().slice(0, 10);
    const hm = tehran.toISOString().slice(11, 16);
    text = "آخرین پشتیبان: " + jalaliText(iso) + " ساعت " + toFaDigits(hm);
  }
  return h("a", { class: "card quick-row-item", href: "#/backup", style: "margin-bottom:0" },
    h("span", { class: "quick-row-left" },
      iconSpan("💾"),
      h("span", { class: "note", style: "margin:0" }, text)),
    h("span", { class: "quick-row-arrow" }, "←")
  );
}

function renderHome(seq) {
  const parts = isoToJalaliParts(todayIso()) || [1405, 1, 1];
  const curMonthName = JALALI_MONTHS[parts[1] - 1] || "";
  const summaryBody = h("div", { class: "skel-grid" }, skeleton(1), skeleton(1), skeleton(1), skeleton(1));
  const pendingBody = skeleton(3);
  const usdBody = skeleton(2);
  const shortcuts = parseHomeShortcuts(getAppDefaults().home_shortcuts).filter((x) => x.on);

  const sectionCards = {
    summary: h("div", { class: "card" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "خلاصه " + curMonthName + " " + toFaDigits(parts[0])),
        h("a", { class: "summary-link", href: "#/reports" }, "گزارش کامل ←")
      ),
      summaryBody
    ),
    shortcuts: shortcuts.length > 0
      ? h("div", { class: "card" },
          h("h2", { class: "section-title" }, "دسترسی سریع"),
          h("div", { class: "quick-list" },
            shortcuts.map((item) =>
              h("a", { class: "quick-row-item", href: item.href },
                h("span", { class: "quick-row-left" },
                  iconSpan(item.icon),
                  h("span", null, item.label)),
                h("span", { class: "quick-row-arrow" }, "←")
              )
            )
          )
        )
      : null,
    pending: h("div", { class: "card" },
      h("h2", { class: "section-title" }, "موارد نیازمند پیگیری"),
      pendingBody
    ),
    usd: h("div", { class: "card" },
      h("div", { class: "summary-header" },
        h("h2", { class: "section-title", style: "margin:0" }, "دلار و کالاهای زیر قیمت"),
        h("a", { class: "summary-link", href: "#/reports/usd-gap" }, "جزئیات ←")
      ),
      usdBody
    ),
  };
  const orderedWidgets = parseHomeSections(getAppDefaults().home_sections)
    .map((sec) => sectionCards[sec.id])
    .filter(Boolean);

  view.replaceChildren(
    h("div", { class: "quick-actions" },
      h("a", { class: "quick-btn", href: "#/invoices/new/sale" }, iconSpan("🧾"), "+ فاکتور فروش"),
      h("a", { class: "quick-btn secondary", href: "#/payments/new/in" }, iconSpan("💵"), "+ دریافت وجه"),
      h("a", { class: "quick-btn secondary", href: "#/expenses/new" }, iconSpan("💸"), "+ ثبت هزینه")
    ),
    ...orderedWidgets,
    renderLastBackupBadge()
  );

  (async () => {
    const gap = await api("/api/usd/gap");
    if (seq !== routeSeq) return;
    if (!gap.ok) {
      usdBody.replaceWith(h("div", { class: "hint" }, "نرخ دلار در دسترس نیست."));
      return;
    }
    if (!gap.latest) {
      usdBody.replaceWith(h("a", { class: "hint", href: "#/usd" }, "نرخ دلار هنوز دریافت نشده است. (بیشتر ← نرخ دلار آزاد)"));
      return;
    }
    const below = gap.items.filter((i) => i.gap > 0);
    usdBody.replaceWith(
      h("div", null,
        h("div", { class: "kv" },
          h("span", { class: "k" }, "دلار آزاد (" + toFaDigits(isoToJalali(gap.latest.rate_date)) + ")"),
          h("span", { class: "item-title" }, formatMoney(gap.latest.rate))),
        h("div", { class: "kv" },
          h("span", { class: "k" }, "کالاهای زیر قیمت دلاری"),
          h("span", { class: "item-title " + (below.length > 0 ? "neg" : "pos") },
            toFaDigits(below.length) + " از " + toFaDigits(gap.items.length))),
        ...below.slice(0, 3).map((i) =>
          h("a", { class: "history-row", href: "#/products/" + i.id },
            h("span", null, toFaDigits(i.name) + (i.estimated ? " (تخمینی)" : "")),
            h("span", { class: "neg" }, formatPercent(i.gap_permille * 100) + " زیر قیمت")
          ))
      )
    );
  })();

  (async () => {
    const [rep, acc] = await Promise.all([
      api("/api/reports?year=" + parts[0] + "&month=" + parts[1] + "&lite=1"),
      api("/api/accounts"),
    ]);
    if (seq !== routeSeq) return;
    if (!rep.ok) {
      summaryBody.textContent = "خلاصه این ماه در دسترس نیست.";
      return;
    }
    const s = rep.summary;
    const profitCls = s.approxProfit >= 0 ? "pos" : "neg";
    const debtors = acc.ok ? acc.totals.debtors : 0;
    const creditors = acc.ok ? acc.totals.creditors : 0;
    summaryBody.replaceWith(
      h("div", { class: "summary-grid" },
        h("div", { class: "summary-kpi" },
          h("div", { class: "summary-kpi-label" }, "فروش خالص ماه"),
          h("div", { class: "summary-kpi-val pos" }, formatMoney(s.netSales))
        ),
        h("div", { class: "summary-kpi" },
          h("div", { class: "summary-kpi-label" }, "کل هزینه‌های ماه"),
          h("div", { class: "summary-kpi-val neg" }, formatMoney(s.expensesTotal))
        ),
        h("div", { class: "summary-kpi" },
          h("div", { class: "summary-kpi-label" }, "سود تقریبی ماه"),
          h("div", { class: "summary-kpi-val " + profitCls }, formatMoney(s.approxProfit))
        ),
        h("div", { class: "summary-kpi" },
          h("div", { class: "summary-kpi-label" }, "وضعیت حساب‌ها"),
          h("div", { class: "summary-kpi-sub" },
            h("div", { class: "pos" }, "طلب: " + formatMoney(debtors)),
            h("div", { class: "neg" }, "بدهی: " + formatMoney(creditors))
          )
        )
      )
    );

    const p = rep.pending || {};
    const debtorsCnt = acc.ok ? acc.accounts.filter((a) => a.balance > 0).length : 0;
    const creditorsCnt = acc.ok ? acc.accounts.filter((a) => a.balance < 0).length : 0;
    const unpaidEmpCnt = acc.ok ? (acc.employeeAccounts || []).filter((e) => e.balance < 0).length : 0;

    const pendingItems = [];
    if (p.unpaidSales > 0) {
      pendingItems.push(["🔴", toFaDigits(p.unpaidSales) + " فاکتور فروش پرداخت‌نشده", "#/invoices/sale?pay=unpaid"]);
    }
    if (debtorsCnt > 0) {
      pendingItems.push(["📥", toFaDigits(debtorsCnt) + " شخص بدهکار", "#/accounts?tab=debtors"]);
    }
    if (creditorsCnt > 0) {
      pendingItems.push(["📤", toFaDigits(creditorsCnt) + " شخص بستانکار", "#/accounts?tab=creditors"]);
    }
    if (p.unshippedSales > 0) {
      pendingItems.push(["📦", toFaDigits(p.unshippedSales) + " فاکتور ارسال‌نشده", "#/invoices/shipping?filter=unshipped"]);
    }
    if (p.negStock > 0) {
      pendingItems.push(["⚠️", toFaDigits(p.negStock) + " کالا با موجودی منفی", "#/stock?level=neg"]);
    }
    if (unpaidEmpCnt > 0) {
      pendingItems.push(["👷", toFaDigits(unpaidEmpCnt) + " حقوق پرداخت‌نشده", "#/employees"]);
    }

    if (pendingItems.length === 0) {
      pendingBody.replaceWith(
        h("div", { class: "stmt-settled-bar", style: "padding:10px;font-size:13.5px" },
          "✨ همهٔ کارها انجام شده و مورد معوقه‌ای وجود ندارد!")
      );
    } else {
      pendingBody.replaceWith(
        h("div", { class: "quick-list" },
          pendingItems.map(([ico, label, href]) =>
            h("a", { class: "quick-row-item", href },
              h("span", { class: "quick-row-left" },
                iconSpan(ico),
                h("span", null, label)),
              h("span", { class: "quick-row-arrow" }, "←")
            )
          )
        )
      );
    }
  })();
}

function renderMore() {
  const versionLabel = h("span", { class: "version-badge" }, "نسخه فعلی: …");
  const updateMsg = h("div", { class: "hint", style: "margin-top:8px" });
  const checkBtn = h("button", {
    type: "button",
    class: "btn btn-small",
    onclick: async () => {
      checkBtn.disabled = true;
      checkBtn.textContent = "در حال بررسی…";
      updateMsg.textContent = "";
      const info = await checkRemoteUpdate(true, true);
      checkBtn.disabled = false;
      checkBtn.textContent = "بررسی بروزرسانی";
      if (!info) {
        updateMsg.textContent = "خطا در ارتباط با سرور یا گیت‌هاب.";
        return;
      }
      if (info.currentVersion) {
        versionLabel.textContent = "نسخه فعلی: " + toFaDigits(info.currentVersion);
      }
      if (info.offlineBlocked) {
        updateMsg.textContent = "حالت قطع کامل اینترنت روشن است.";
      } else if (info.hasUpdate) {
        updateMsg.textContent = "نسخه جدید (" + toFaDigits(info.latestVersion) + ") موجود است!";
      } else {
        updateMsg.textContent = "شما از آخرین نسخه استفاده می‌کنید ✅";
      }
    },
  }, "بررسی بروزرسانی");

  api("/api/health").then((r) => {
    if (r && r.ok && r.version) {
      versionLabel.textContent = "نسخه فعلی: " + toFaDigits(r.version);
    }
  }).catch(() => {});

  view.replaceChildren(
    h("h1", { class: "page-title" }, "بیشتر"),
    h("div", { class: "card" },
      h("div", { class: "quick-list" },
        h("a", { class: "quick-row-item", href: "#/expenses" }, h("span", { class: "quick-row-left" }, iconSpan("💸"), "هزینه‌های عمومی"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/employees" }, h("span", { class: "quick-row-left" }, iconSpan("👷"), "کارکنان و حقوق"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/reports" }, h("span", { class: "quick-row-left" }, iconSpan("📊"), "گزارش‌ها و آمار"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/usd" }, h("span", { class: "quick-row-left" }, iconSpan("💵"), "نرخ دلار آزاد"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/backup" }, h("span", { class: "quick-row-left" }, iconSpan("💾"), "پشتیبان‌گیری"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/fiscal-close" }, h("span", { class: "quick-row-left" }, iconSpan("🗓️"), "بستن سال مالی و آرشیو"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/data-manage" }, h("span", { class: "quick-row-left" }, iconSpan("🗂️"), "مدیریت اطلاعات"), h("span", { class: "quick-row-arrow" }, "←")),
        h("a", { class: "quick-row-item", href: "#/settings" }, h("span", { class: "quick-row-left" }, iconSpan("⚙️"), "تنظیمات"), h("span", { class: "quick-row-arrow" }, "←"))
      )
    ),
    h("div", { class: "card" },
      h("div", { class: "version-row" },
        versionLabel,
        checkBtn
      ),
      updateMsg
    ),
    h("button", {
      type: "button",
      class: "btn btn-block",
      onclick: async () => {
        await api("/api/logout", "POST", {});
        boot();
      },
    }, "خروج از حساب (" + toFaDigits(username) + ")")
  );
}

window.addEventListener("hashchange", () => {
  route();
});
window.addEventListener("ledger:backup-ui", () => {
  const hash = location.hash || "#/";
  updateHeaderBackupPill(hash === "#/" || hash === "#");
});
boot();

function showUpdateModal(releases, needsReload, latestVersion) {
  if (updateModalOpen || !releases || releases.length === 0) return;
  updateModalOpen = true;
  document.documentElement.classList.add("modal-open");
  document.body.classList.add("modal-open");
  const backdrop = h("div", { class: "modal-backdrop" });
  backdrop.addEventListener("touchmove", (e) => {
    if (!e.target.closest(".update-notes-list")) e.preventDefault();
  }, { passive: false });
  const finish = () => {
    localStorage.setItem(SEEN_VERSION_KEY, String(latestVersion));
    updateModalOpen = false;
    document.documentElement.classList.remove("modal-open");
    document.body.classList.remove("modal-open");
    backdrop.remove();
    if (needsReload) location.reload();
  };
  backdrop.append(
    h("div", { class: "modal-sheet" },
      h("h2", { class: "section-title" }, needsReload ? "نسخه جدید لجر آماده است" : "تغییرات نسخه جدید"),
      h("div", { class: "update-notes-list" },
        ...releases.map((rel) =>
          h("div", { class: "update-release" },
            h("div", { class: "update-release-title" }, rel.title || ("نسخه " + toFaDigits(rel.version))),
            h("ul", null, ...(rel.notes || []).map((n) => h("li", null, n)))
          )
        )
      ),
      h("button", {
        type: "button",
        class: "btn btn-primary btn-block",
        onclick: finish,
      }, needsReload ? "به‌روزرسانی و بارگذاری مجدد" : "متوجه شدم")
    )
  );
  document.body.append(backdrop);
}

async function checkForUpdateModal(needsReload) {
  try {
    const res = await fetch("/version.json?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !Array.isArray(data.releases)) return;
    const latest = Number(data.version) || 0;
    const seen = Number(localStorage.getItem(SEEN_VERSION_KEY) || 0);
    if (!needsReload && latest <= seen) return;
    const missed = seen > 0
      ? data.releases.filter((r) => r.version > seen)
      : data.releases.slice(0, 3);
    if (missed.length > 0) {
      showUpdateModal(missed, needsReload, latest);
    } else if (needsReload) {
      showUpdateModal(data.releases.slice(0, 1), true, latest);
    }
  } catch {}
}

function getAppPlatform() {
  if (!window.__daftarLocalMode) return "web";
  if (window.Capacitor || /Android/i.test(navigator.userAgent)) return "android";
  return "windows";
}

function showRemoteUpdateModal(info) {
  if (updateModalOpen || !info || !info.hasUpdate) return;
  updateModalOpen = true;
  document.documentElement.classList.add("modal-open");
  document.body.classList.add("modal-open");
  const platform = getAppPlatform();
  const backdrop = h("div", { class: "modal-backdrop" });
  backdrop.addEventListener("touchmove", (e) => {
    if (!e.target.closest(".update-notes-list")) e.preventDefault();
  }, { passive: false });

  const dismiss = () => {
    localStorage.setItem("daftar_remote_dismissed_" + info.latestVersion, String(Date.now()));
    updateModalOpen = false;
    document.documentElement.classList.remove("modal-open");
    document.body.classList.remove("modal-open");
    backdrop.remove();
  };

  let descText = "نسخه جدید دفتر (" + toFaDigits(info.latestVersion) + ") منتشر شده است (نسخه فعلی شما: " + toFaDigits(info.currentVersion) + ").";
  if (platform === "web") {
    descText += " برای بروزرسانی پنل وب، از ابزار Daftar-Deployer.exe استفاده کنید.";
  } else if (platform === "windows") {
    descText += " می‌توانید نسخه جدید ویندوز را از گیت‌هاب دانلود و جایگزین کنید (اطلاعات شما محفوظ می‌ماند).";
  } else {
    descText += " می‌توانید نسخه جدید اندروید را از صفحه گیت‌هاب دانلود و نصب کنید.";
  }

  const releases = Array.isArray(info.releases) && info.releases.length > 0
    ? info.releases
    : [{ version: info.latestVersion, title: info.latestTitle || ("نسخه " + toFaDigits(info.latestVersion)), notes: [] }];

  const actionButtons = [];
  if (platform === "windows" || platform === "android") {
    actionButtons.push(
      h("button", {
        type: "button",
        class: "btn btn-primary btn-block",
        onclick: () => {
          window.open(info.releasesUrl || "https://github.com/leohaghighi/Daftar/releases/latest", "_blank", "noopener");
          dismiss();
        },
      }, "دانلود نسخه جدید از گیت‌هاب")
    );
  }
  actionButtons.push(
    h("button", {
      type: "button",
      class: platform === "web" ? "btn btn-primary btn-block" : "btn btn-block",
      style: platform === "web" ? "" : "margin-top:8px",
      onclick: dismiss,
    }, platform === "web" ? "متوجه شدم" : "بعداً")
  );

  backdrop.append(
    h("div", { class: "modal-sheet" },
      h("h2", { class: "section-title" }, "نسخه جدید آماده است"),
      h("p", { class: "hint", style: "margin-top:0" }, descText),
      h("div", { class: "update-notes-list" },
        ...releases.map((rel) =>
          h("div", { class: "update-release" },
            h("div", { class: "update-release-title" }, rel.title || ("نسخه " + toFaDigits(rel.version))),
            h("ul", null, ...(rel.notes || []).map((n) => h("li", null, n)))
          )
        )
      ),
      ...actionButtons
    )
  );
  document.body.append(backdrop);
}

async function checkRemoteUpdate(force = false, alwaysShowModal = false) {
  try {
    const res = await api("/api/update-check" + (force ? "?force=1" : ""));
    if (!res || !res.ok) return null;
    if (res.hasUpdate) {
      const dismissedAt = Number(localStorage.getItem("daftar_remote_dismissed_" + res.latestVersion) || 0);
      const oneDay = 24 * 60 * 60 * 1000;
      if (alwaysShowModal || !dismissedAt || Date.now() - dismissedAt >= oneDay) {
        showRemoteUpdateModal(res);
      }
    }
    return res;
  } catch {
    return null;
  }
}

function initVersionWatcher() {
  checkForUpdateModal(false);
  checkRemoteUpdate(false, false);
  if ("serviceWorker" in navigator) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloaded) return;
      reloaded = true;
      checkForUpdateModal(true);
    });
    navigator.serviceWorker.getRegistration().then((reg) => {
      if (reg) reg.update().catch(() => {});
    }).catch(() => {});
  }
}
