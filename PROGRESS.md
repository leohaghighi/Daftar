# Ledger - Progress Notes

Simple accounting + inventory PWA (Persian RTL UI) for a small handicraft workshop.
Single user. Hosted on Cloudflare Workers (free plan) + D1.

## Rules (hard constraints)
- Cloudflare Workers free plan (~10 ms CPU/request, max 50 D1 queries/request): keep server logic light; PDF/PNG generation is client-side (`<canvas>` + embedded PDF writer).
- No external CDNs, fonts, or scripts. Everything (JS/CSS/Vazirmatn font) is bundled in this repo.
- Minimal dependencies, no build step (plain ES modules).
- All database access lives in ONE isolated layer (`src/db.js`, plain standard SQL) so the backend can move to another host or local SQLite wrapper.
- PWA (manifest + icons + `public/sw.js`). Online-first: `/api/*` is never cached.
- Security: single-user login, PBKDF2-SHA256 password hash, `__Host-session` HttpOnly/Secure/SameSite=Strict cookie, Origin CSRF check, brute-force rate limit (`login_attempts`).
- Never commit secrets, database IDs, real customer data, or backups to this repository.
- Persian UI, RTL, Persian digits in display (`toFaDigits`), accept Persian/Arabic/English digits in inputs (`normalizeDigits`).
- Jalali dates in the UI (`public/js/jalali.js` + `datepicker.js`); Gregorian ISO text / Unix epoch ms in DB. Fiscal year starts Farvardin 1.
- Money: integer Toman in DB (Rial display/input = x10). Quantities: integer thousandths (`milli-units`).

## Deployment & Workflow
- Automated via `.github/workflows/deploy.yml` using GitHub Environments (`production` for `main`, `development` for `dev`).
- `SETUP_CODE` is stored as a secret (never a plain variable or committed file).
- Android APK (`build-android.yml`) is a release build signed with a permanent key from the repository secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD` (alias `daftar`). Keep the `.jks` file and its password safe: if the key is lost, installs can no longer be updated in place.
- New schema changes go in `migrations/` as numbered SQL files; the deploy workflow runs `wrangler d1 migrations apply` automatically before deploying code.

## Database Schema (`migrations/`)
- **Auth**: `users`, `sessions`, `login_attempts`.
- **Catalog & Pricing**: `products` (`kind`: `raw` | `finished`), `variants` (every product has at least one variant; default has `name = ''`), `price_history`.
- **Parties & Payments**: `parties` (unified customers/suppliers, `opening_balance`), `payments` (void-only).
- **Invoices, Returns & Stock**: `invoices` (purchase void-only; sale editable + `discount_percent_milli` + `show_balance` + `shipped` + `private_note`), `invoice_items` (`note`), `returns` (`private_note`), `return_items` (`healthy` | `damaged`, `note`), `stock_movements`.
- **Payroll & Expenses**: `employees` (`daily` | `monthly`, `monthly_bonus`), `payroll_months` (`production_count_milli`), `payroll_payments` (void-only), `expenses` (void-only).
- **Archives & Settings**: `monthly_report_archives`, `settings(key, value)`.
- **Performance Indexes**: composite indexes on `invoices`, `invoice_items`, `stock_movements`, `returns`, and `expenses`.
- **Product USD price** (`0003_product_usd_price.sql`): `products.usd_price_cents` (nullable, finished products only; NULL = use the estimate). In `BACKUP_TABLES` + `upgradeOldBackup`.
- **USD rates** (`0002_usd_rates.sql`): `usd_rates(rate_date, rate, source, created_at)`; rate = Toman per 1 USD (free market), `source` = `archive` | `manual`. Part of `BACKUP_TABLES`.

## Completed Features (Phases 0–7 + Groups 1–2)
- **Auth & Setup**: First-run setup with `SETUP_CODE`, login/logout, change password (`POST /api/change-password`).
- **Products, Variants & Stock**: Unified `#/stock` & `#/products/:id` detail view, stock level filters, multi-item `#/stock/increase`, manual stock adjustments, bulk sale price updates (`#/bulk-price`), archive blocked while stock != 0. Product `kind` is locked after creation.
- **Parties & Accounts**: Customers/suppliers (`#/parties`), unified account ledger (`#/accounts/:id`), payments (`#/payments`), account statements with PDF/PNG export.
- **Invoices & Returns**: Purchase (void-only) and Sale (editable + percent discount + void) invoices, quick-add party/product modals inside invoice form, sales returns (`#/returns`) with healthy/damaged tracking. Lists support server-side Jalali `year` filter + pagination (`limit` + `offset`).
- **Employees & Payroll**: Separate work (`#/payroll/:id/:y/:m/work`), pay (`#/payroll/:id/:y/:m/pay`), and employee info (`#/employees/:id`).
- **Expenses & Reports**: General expenses (`#/expenses`), SQL-aggregated monthly/annual reports (`#/reports`), fiscal year closing (`#/fiscal-close`), and production report (`#/reports/production`).
- **Backup & Restore**: Manual JSON export/restore (`#/backup`, `BACKUP_TABLES` in `src/db.js`, `upgradeOldBackup` in `src/backup.js`), scheduled Telegram backups (the nightly GitHub Action was removed in v1.6.2), and `last_backup_at` displayed on Home.
- **UI/UX & Settings**: 5-tab bottom bar, Home dashboard with monthly KPIs & configurable shortcuts, 5 color themes (default `ocean`), collapsible settings sections, lazy-loaded & cached workshop logo/signature (`/api/settings/images`) for PDF/PNG output.
- **USD rates (v1.1.0, app version 43, branch `dev`)**: `src/usd.js` + `public/js/usd.js` (`#/usd`, menu: More). Rates come from the public GitHub archive SamadiPour/rial-exchange-rates-archive (bonbast "sell", Toman), one ~25 KB month file per fetch; refreshed lazily by `GET /api/usd` at most every 6 h (`usd_sync_at` setting), `POST /api/usd/sync {from?}` forces it (loads up to 24 months), `POST /api/usd/manual` types a rate (manual rows are never overwritten by the archive). Tests: `tests/phase8.test.mjs` (fake archive via `globalThis.fetch`).

## In Progress: USD price gap feature (approved plan, work on `dev`; Worker first, desktop/Android debugged later)
Goal: show per product how far below the dollar-adjusted price it is sold. Commit titles are only the semver (`v1.x.0`), details in the body.
1. DONE (v1.1.0): rates storage, auto fetch, manual entry, backup.
2. DONE (v1.2.0): per-product USD price (`usd_price_cents`, form field in `public/js/products.js`; API `usdPriceCents`: omitted = keep, `null` = clear). `usdPriceInfo()` in `src/usd.js` returns own value or an estimate: price right after the last increase in `price_history` / that day's rate (nearest earlier rate); with no increase recorded: current price at the start of the season of 2 months ago, e.g. 22 Azar -> 1 Mehr (or the creation date if newer; `seasonStartTwoMonthsAgo`). It loads older months with `syncUsdRates(env, from)` when rates do not reach back far enough (max 24 months). `GET /api/products/:id` returns `usd = { cents, estimated, basis_date?, rate? }`. Tests: `tests/phase9.test.mjs`.
3. DONE (v1.3.0): details page `#/reports/usd-gap` (`renderUsdGap` in `public/js/usd.js`, API `GET /api/usd/gap` = `usdGapReport()` in `src/usd.js`): per active finished product current price, fair price today = USD price x newest rate, gap amount and `gap_permille`; sorted most-below first; badge red >= 20 %, orange >= 5 %. Temporary entry point: button on `#/usd` (phase 4 adds the chart + details button in reports). Test in `tests/phase9.test.mjs`.
4. DONE (v1.4.0): Home widget (section id `usd` in `DEFAULT_HOME_SECTIONS`, `renderHome` in `public/js/app.js`: today's rate, count below, top 3 below) and a card in `#/reports` with a link to `#/reports/usd-gap`. The home widget reads `GET /api/usd/gap`.
5. DONE (v1.5.0): the reports card is now a line chart (`buildUsdTrendCard`/`drawTrendSvg` in `public/js/reports.js`, API `GET /api/usd/trend` = `usdTrend()` in `src/usd.js`): dollar (monthly average rate) vs the average price of the 5 best sellers by sales amount (price at each month end from `price_history`, current price if none), last 12 Jalali months, both indexed to 1000 (= 100.0) at the first month. `ensureRatesFrom()` loads older archive months once (setting `usd_back_from` remembers the request). Test in `tests/phase9.test.mjs`. App version 44. The feature plan is complete; ready to merge `dev` -> `main` after the owner's test (feature commits v1.1.0-v1.4.0 live on `dev`).
- Skipped on purpose: priceto.day (tgju) fallback source; add only if the archive stalls. Known: the archive publishes the day's file late, so "today" can be 1 day old.
- Pre-existing failing test: `tests/phase4.test.mjs` "bulk price update changes only selected finished products..." fails on clean `main` too (not caused by USD work).

## Watch List (future considerations)
- `syncUsdRates` parses up to 24 monthly archive files (~25 KB each) in one request; if Cloudflare error 1102 (CPU) ever shows when old rates are loaded, lower `MAX_MONTHS` in `src/usd.js`.
- The data-manage import (`src/data-manage.js`) does not carry `usd_price_cents`; imported products simply use the estimate.
- `POST /api/restore` uses `json_each()` chunked into <= 48 statements (D1 50-query limit); very large multi-year datasets may eventually need multi-request restore.
- PBKDF2 uses 100,000 iterations (`src/auth.js`); lower if Cloudflare free-plan CPU limit (error 1102) is ever hit.
