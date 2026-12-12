// public/sw.js
// App-shell service worker: serves HTML/CSS/JS/fonts/icons from local cache first so the
// app opens instantly. NEVER caches /api/* requests: accounting data always comes live
// from the server (zero sync risk). Bump CACHE_VERSION on every deploy that changes assets.

const CACHE_VERSION = "v48";
const CACHE = "ledger-shell-" + CACHE_VERSION;

const SHELL = [
  "/",
  "/manifest.webmanifest",
  "/css/app.css",
  "/js/app.js",
  "/js/icons.js",
  "/js/api.js",
  "/js/util.js",
  "/js/auth-view.js",
  "/js/products.js",
  "/js/bulk-price.js",
  "/js/parties.js",
  "/js/jalali.js",
  "/js/datepicker.js",
  "/js/invoices.js",
  "/js/returns.js",
  "/js/return-render.js",
  "/js/stock.js",
  "/js/settings.js",
  "/js/backup.js",
  "/js/usd.js",
  "/js/print.js",
  "/js/invoice-render.js",
  "/js/words.js",
  "/js/payments.js",
  "/js/party-picker.js",
  "/js/product-picker.js",
  "/js/money-hint.js",
  "/js/accounts.js",
  "/js/account-text.js",
  "/js/statement-render.js",
  "/js/employees.js",
  "/js/reports.js",
  "/js/expenses.js",
  "/js/data-manage.js",
  "/js/fiscal-close.js",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/fonts/Vazirmatn-Regular.woff2",
  "/fonts/Vazirmatn-Bold.woff2",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/version.json") return; // never cache API or version check

  // App shell (HTML, CSS, JS, fonts, icons): cache-first for instant startup.
  const cacheKey = req.mode === "navigate" ? "/" : req;
  event.respondWith(
    caches.match(cacheKey).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(cacheKey, copy));
          }
          return res;
        })
    )
  );
});
