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
- `SETUP_CODE` and `BACKUP_TOKEN` are stored as secrets (never plain variables or committed files).
- New schema changes go in `migrations/` as numbered SQL files; the deploy workflow runs `wrangler d1 migrations apply` automatically before deploying code.

## Database Schema (`migrations/`)
- **Auth**: `users`, `sessions`, `login_attempts`.
- **Catalog & Pricing**: `products` (`kind`: `raw` | `finished`), `variants` (every product has at least one variant; default has `name = ''`), `price_history`.
- **Parties & Payments**: `parties` (unified customers/suppliers, `opening_balance`), `payments` (void-only).
- **Invoices, Returns & Stock**: `invoices` (purchase void-only; sale editable + `discount_percent_milli` + `show_balance` + `shipped` + `private_note`), `invoice_items` (`note`), `returns` (`private_note`), `return_items` (`healthy` | `damaged`, `note`), `stock_movements`.
- **Payroll & Expenses**: `employees` (`daily` | `monthly`, `monthly_bonus`), `payroll_months` (`production_count_milli`), `payroll_payments` (void-only), `expenses` (void-only).
- **Archives & Settings**: `monthly_report_archives`, `settings(key, value)`.
- **Performance Indexes**: composite indexes on `invoices`, `invoice_items`, `stock_movements`, `returns`, and `expenses`.

## Completed Features (Phases 0–7 + Groups 1–2)
- **Auth & Setup**: First-run setup with `SETUP_CODE`, login/logout, change password (`POST /api/change-password`).
- **Products, Variants & Stock**: Unified `#/stock` & `#/products/:id` detail view, stock level filters, multi-item `#/stock/increase`, manual stock adjustments, bulk sale price updates (`#/bulk-price`), archive blocked while stock != 0. Product `kind` is locked after creation.
- **Parties & Accounts**: Customers/suppliers (`#/parties`), unified account ledger (`#/accounts/:id`), payments (`#/payments`), account statements with PDF/PNG export.
- **Invoices & Returns**: Purchase (void-only) and Sale (editable + percent discount + void) invoices, quick-add party/product modals inside invoice form, sales returns (`#/returns`) with healthy/damaged tracking. Lists support server-side Jalali `year` filter + pagination (`limit` + `offset`).
- **Employees & Payroll**: Separate work (`#/payroll/:id/:y/:m/work`), pay (`#/payroll/:id/:y/:m/pay`), and employee info (`#/employees/:id`).
- **Expenses & Reports**: General expenses (`#/expenses`), SQL-aggregated monthly/annual reports (`#/reports`), fiscal year closing (`#/fiscal-close`), and production report (`#/reports/production`).
- **Backup & Restore**: Manual JSON export/restore (`#/backup`, `BACKUP_TABLES` in `src/db.js`, `upgradeOldBackup` in `src/backup.js`), optional nightly GitHub Action (`.github/workflows/nightly-backup.yml`), and `last_backup_at` displayed on Home.
- **UI/UX & Settings**: 5-tab bottom bar, Home dashboard with monthly KPIs & configurable shortcuts, 5 color themes (default `ocean`), collapsible settings sections, lazy-loaded & cached workshop logo/signature (`/api/settings/images`) for PDF/PNG output.

## Watch List (future considerations)
- `POST /api/restore` uses `json_each()` chunked into <= 48 statements (D1 50-query limit); very large multi-year datasets may eventually need multi-request restore.
- PBKDF2 uses 100,000 iterations (`src/auth.js`); lower if Cloudflare free-plan CPU limit (error 1102) is ever hit.
