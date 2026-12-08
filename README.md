# Daftar (Ledger)

A single-user Persian (RTL) accounting, inventory, and workshop management app—available as an **online Progressive Web App (PWA)** on Cloudflare Workers + D1 and as a **standalone offline Windows desktop app** (`.exe`), with compatible backups across all versions.

Designed with zero external CDNs, minimal dependencies, and full Jalali calendar support.

---

## What the App Does

* **Dashboard (Home):** Monthly KPIs (sales, purchases, expenses, profit), configurable quick shortcuts, and last-backup indicator.
* **Products & Inventory (`#/stock`, `#/products/:id`):**
  * Raw materials (`raw`) and finished goods (`finished`) with variants.
  * Stock movements tracked in thousandths (`milli-units`) per variant, multi-item stock increases (`#/stock/increase`), manual adjustments, and bulk sale price updates (`#/bulk-price`) with price history.
* **Parties & Accounts (`#/parties`, `#/accounts/:id`, `#/payments`):**
  * Unified customer/supplier directory with opening balances.
  * Full account ledger, receipts/payments (`in` / `out`), and printable/exportable account statements.
* **Invoices & Sales Returns (`#/invoices`, `#/returns`):**
  * Purchase invoices (void-only) and Sale invoices (editable, percent or fixed discount, optional customer balance display, void-only).
  * Sales returns with `healthy` (restocked) vs. `damaged` (non-restocked) item tracking.
  * Client-side PDF & PNG export (using `<canvas>` + embedded Vazirmatn font + workshop logo/signature).
* **Employees & Payroll (`#/employees`, `#/payroll`):**
  * Daily or monthly contracts, overtime rates, monthly bonuses, production counts, and payroll payment tracking per Jalali month.
* **Expenses & Reports (`#/expenses`, `#/reports`):**
  * General workshop expenses and SQL-aggregated monthly/annual financial & production reports.
* **Backups & Data Management (`#/backup`, `#/data-manage`):**
  * Full JSON export & restore (100% compatible between the online PWA and offline desktop app), automated Telegram backup scheduling.

---

## Architecture & Key Rules

* **No Build Step & Zero External CDNs:** Plain ES modules on both backend (`src/`) and frontend (`public/`). Fonts (`Vazirmatn`) and icons are bundled locally.
* **Isolated Database Layer (`src/db.js`):** Every SQL query lives in `src/db.js` using standard SQLite syntax, so the exact same backend runs on Cloudflare D1 and local SQLite (Windows desktop).
* **Dates & Numbers:**
  * UI uses **Jalali dates** (`public/js/jalali.js`) and Persian digits; database stores **Gregorian ISO dates** (`YYYY-MM-DD`) and Unix epoch milliseconds.
  * Money is stored as **integer Toman** (Rial display/input = ×10). Quantities are stored as **integer milli-units** (e.g., `2.5` = `2500`).
* **Online-First PWA (`public/sw.js`):** Caches only the static app shell (`HTML/CSS/JS/fonts/icons`). `/api/*` requests are **never** cached so accounting data stays live.
* **Security:** Single-user PBKDF2-SHA256 login, `__Host-session` HttpOnly/Secure/SameSite=Strict cookie, Origin CSRF checks, and IP-based login rate limiting.

---

## Project Structure

```text
├── migrations/              # Numbered SQLite/D1 migrations (0001_schema.sql ...)
├── public/                  # Static PWA frontend (served by Cloudflare Assets)
├── src/                     # Shared backend (/api/*) for Cloudflare Worker & Desktop
├── desktop/                 # Offline Windows Electron wrapper (single portable .exe)
├── tests/                   # Node.js test suite using an in-memory SQLite D1 shim
├── .github/workflows/       # Auto-deploy (Cloudflare), Windows .exe build, nightly backup
└── wrangler.jsonc           # Generic Cloudflare Workers & D1 configuration
```

---

## Automatic Deployment on Cloudflare

This repository includes `.github/workflows/deploy.yml`, which automatically creates/updates your D1 database, runs SQL migrations, and deploys the Worker—with **no personal IDs hardcoded in Git**.

### 1. Fork or Create Your Repository
Push this repository to your own GitHub account (public or private).

### 2. Get Your Cloudflare Credentials
1. Log in to the **Cloudflare Dashboard** → **Workers & Pages** and copy your **Account ID** from the right-hand sidebar.
2. Go to **My Profile** → **API Tokens** → **Create Token**.
3. Use the **Edit Cloudflare Workers** template, and under **Account Permissions**, add **D1 → Edit**. Create and copy the token.

### 3. Configure GitHub Environments (`production` and optional `development`)
In your GitHub repository, go to **Settings** → **Environments** → **New environment**:

1. Create an environment named **`production`** (used by the `main` branch):
   * **Environment secrets:**
     * `CLOUDFLARE_API_TOKEN`: your Cloudflare API token.
     * `CLOUDFLARE_ACCOUNT_ID`: your Cloudflare Account ID.
     * `SETUP_CODE`: a secret code you choose for the first-time `/api/setup` screen.
   * **Environment variables:**
     * `WORKER_NAME`: your Worker name (e.g. `daftar`). Defaults to `ledger` if omitted.
     * `D1_DATABASE_NAME`: your D1 database name (e.g. `daftar-db`). Defaults to `ledger-db` if omitted.
     * `D1_DATABASE_ID` *(optional)*: leave empty on a fresh install—the workflow creates `D1_DATABASE_NAME` automatically.
2. *(Optional, for a separate dev database)* Create a second environment named **`development`** (used by the `dev` branch):
   * Add the same 3 secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SETUP_CODE`).
   * Add the 2 variables (`WORKER_NAME`, e.g. `daftar-dev`, and `D1_DATABASE_NAME`, e.g. `daftar-db-dev`).
   * Pushing to `dev` deploys to a completely separate Worker and database so live data is never touched, and merging `dev` → `main` causes zero conflicts.

### 4. Deploy & First-Time Setup
1. Open the **Actions** tab → **Deploy to Cloudflare** → **Run workflow** (or push to `main`).
2. Open your Worker URL (`https://<WORKER_NAME>.<your-subdomain>.workers.dev/`).
3. Enter your `SETUP_CODE`, choose a username, and set a strong password (at least 8 characters).

### 5. Multi-User Deployment Without Forking (`Daftar-Deployer.exe`)
If you want to deploy isolated instances (1 Worker + 1 D1 database per user) without forking the repository or using GitHub Secrets:
1. Download **`Daftar-Deployer.exe`** from GitHub **Releases** (or **Actions → Build Deployer Wizard**).
2. Double-click `Daftar-Deployer.exe` and choose **Deploy New Panel**.
3. The wizard opens Cloudflare's API Token page with all required permissions pre-filled—click **Create Token → Copy**, and the wizard auto-detects it from your clipboard, creates the D1 database + Worker from `main`, and prints the live URL and one-time `SETUP_CODE`.
4. Open the URL and create the username and password directly in the PWA.
5. Later, run `Daftar-Deployer.exe` and choose **Update an Existing Panel** or **Update ALL Saved Panels** to push new releases without touching user data or passwords.

---

## Offline Windows App (Single Portable `.exe`)

The `desktop/` folder wraps the exact same `public/` UI, `src/` backend, and `migrations/` into a 100% offline Windows app powered by local SQLite.

* **Building via GitHub (no coding tools needed):**
  1. In GitHub, go to **Actions** → **Build Windows App** → **Run workflow** (select the branch you want to build).
  2. Once finished, download **`Daftar-Windows-Portable`** from the workflow run's **Artifacts** (or from **Releases** when pushing a `v*` tag).
* **First-time local launch:** Double-click `Daftar-Windows-Portable.exe`—it opens straight into the app with no setup code or login required. You can optionally enable a password lock anytime under **Settings**.
* **Where your data lives:** Your local database is saved in `%APPDATA%\Daftar\daftar.db` (outside the `.exe`), so replacing the `.exe` with a newer version never overwrites your accounting data.
* **Moving data between PWA and Windows:** Use **Backup → Export JSON** and **Restore JSON** inside the app.