# Ledger

A single-user Persian (RTL) accounting, inventory, and workshop management Progressive Web App (PWA) built for a handicraft workshop.

Designed to run on **Cloudflare Workers + D1** (free tier) with zero external CDNs, zero build steps, and full Jalali calendar support.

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
  * Full JSON export & restore, automated Telegram backup scheduling, and optional nightly GitHub Actions backup to a private repository.

---

## Architecture & Key Rules

* **No Build Step & Zero External CDNs:** Plain ES modules on both backend (`src/`) and frontend (`public/`). Fonts (`Vazirmatn`) and icons are bundled locally.
* **Isolated Database Layer (`src/db.js`):** Every SQL query lives in `src/db.js` using standard SQLite syntax, making it straightforward to migrate off Cloudflare D1 or wrap into a local desktop/mobile SQLite app.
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
│   ├── css/app.css
│   ├── fonts/               # Local Vazirmatn woff2 fonts
│   ├── icons/               # PWA & iOS home-screen icons
│   ├── js/                  # Modular frontend views & helpers
│   ├── index.html
│   ├── manifest.webmanifest
│   └── sw.js                # App-shell Service Worker
├── src/                     # Cloudflare Worker backend (/api/*)
│   ├── index.js             # Router, auth endpoints, cron trigger
│   ├── db.js                # Isolated SQL layer (all D1 queries)
│   └── ...                  # Feature handlers (invoices, stock, payroll, etc.)
├── tests/                   # Node.js test suite using an in-memory SQLite D1 shim
├── .github/workflows/       # Automatic deploy & optional nightly backup workflows
└── wrangler.jsonc           # Generic Cloudflare Workers & D1 configuration
```

---

## Automatic Deployment on Cloudflare (Recommended)

This repository includes `.github/workflows/deploy.yml`, which automatically creates/updates your D1 database, runs all SQL migrations, and deploys the Worker—with **no personal IDs hardcoded in Git**.

### 1. Fork or Create Your Repository
Push this repository to your own GitHub account (public or private).

### 2. Get Your Cloudflare Credentials
1. Log in to the **Cloudflare Dashboard** and copy your **Account ID** (from the right sidebar of Workers & Pages, or the URL).
2. Go to **My Profile** → **API Tokens** → **Create Token**.
3. Use the **Edit Cloudflare Workers** template (and make sure **D1: Edit** is included under Account Permissions). Copy the token.

### 3. Configure GitHub Environments (`production` and optional `development`)
In your GitHub repository, go to **Settings** → **Environments** → **New environment**:

1. Create an environment named **`production`** (used by the `main` branch):
   * Add **Environment secrets**:
     * `CLOUDFLARE_API_TOKEN`: your Cloudflare API token.
     * `CLOUDFLARE_ACCOUNT_ID`: your Cloudflare Account ID.
     * `SETUP_CODE`: a secret code you choose for the first-time `/api/setup` screen.
     * `BACKUP_TOKEN`: a long random string (20+ chars) for `/api/backup`.
   * *(Optional)* Add **Environment variables** if you already have an existing D1 database:
     * `D1_DATABASE_ID`: your existing D1 database UUID (leave empty on a fresh install—the workflow will create `ledger-db` automatically).
2. *(Optional, for a separate dev database)* Create a second environment named **`development`** (used by the `dev` branch):
   * Add the same secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SETUP_CODE`, `BACKUP_TOKEN`).
   * The workflow will automatically deploy to a separate `ledger-dev` Worker and a separate `ledger-db-dev` database so your live data is never touched.

### 4. Deploy & First-Time Setup
1. Run the **Deploy to Cloudflare** workflow from the **Actions** tab (or push a commit to `main`).
2. Open your Worker URL (`https://ledger.<your-subdomain>.workers.dev/`).
3. Enter your `SETUP_CODE`, choose a username, and set a strong password (at least 8 characters).
4. *(Optional)* Inside the app under **Settings**, configure your workshop name, logo/signature, and Telegram bot token/chat ID for scheduled Telegram backups.

### 5. Optional Nightly GitHub Backup (`.github/workflows/nightly-backup.yml`)
1. Create a **private** GitHub repository (e.g., `ledger-backups`).
2. In your `ledger` GitHub repo under **Settings** → **Secrets and variables** → **Actions**:
   * **Secrets:**
     * `BACKUP_TOKEN`: exact same value as `BACKUP_TOKEN` in Cloudflare.
     * `BACKUPS_PAT`: Fine-Grained Personal Access Token with **Contents: Read and write** on your private backup repo only.
   * **Variables:**
     * `APP_URL`: your live Worker URL (e.g., `https://ledger.<your-subdomain>.workers.dev`).
     * `BACKUPS_REPO`: `your-username/ledger-backups`.

---

## Migrating to ArvanCloud or Node.js (Clues & What to Look For)

Because this app has **zero build steps** and **all SQL is isolated in `src/db.js`**, moving it to a Node.js server (VPS, Docker, or ArvanCloud) is straightforward:

1. **Replace Cloudflare Worker entry (`src/index.js`):** Wrap `fetch(request, env)` with a lightweight Node HTTP adapter serving `public/` and forwarding `/api/*`, and read `SETUP_CODE` / `BACKUP_TOKEN` from `process.env`.
2. **Replace D1 binding (`env.DB`) with a SQLite Shim:** Use `tests/d1-shim.mjs` as a blueprint (`prepare`, `bind`, `run`, `all`, `first`, `batch`) backed by a local `.db` file and apply `migrations/*.sql` once.