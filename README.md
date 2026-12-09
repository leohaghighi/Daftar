<div dir="rtl">

# دفتر (Daftar)

**سیستم جامع حسابداری، انبارداری و مدیریت کارگاه و تولید** — قابل اجرا به‌صورت **وب‌اپلیکیشن آنلاین (PWA)** روی Cloudflare Workers + D1 و همچنین **نسخه آفلاین ویندوز (فایل تک‌اجرایی `.exe`)** و **اندروید** با قابلیت پشتیبان‌گیری ۱۰۰٪ سازگار بین همه نسخه‌ها.

[![دانلود آخرین نسخه](https://img.shields.io/badge/%D8%AF%D8%A7%D9%86%D9%84%D9%88%D8%AF_%D8%A2%D8%AE%D8%B1%DB%8C%D9%86_%D9%86%D8%B3%D8%AE%D9%87-GitHub_Releases-1b6ca8?style=for-the-badge&logo=github)](https://github.com/leohaghighi/Daftar/releases/latest)
[![Download Latest Release](https://img.shields.io/badge/Download_Latest_Release-Windows_%2F_Android_%2F_Deployer-217a52?style=for-the-badge&logo=github)](https://github.com/leohaghighi/Daftar/releases/latest)

[مشاهده خلاصه انگلیسی (English Summary)](#english-summary)

---

## امکانات اصلی برنامه

* **داشبورد خانه و شخصی‌سازی ظاهر:** نمایش خلاصه مالی ماه (فروش خالص، هزینه‌ها، سود تقریبی، طلب و بدهی)، دسترسی‌های سریع قابل چیدمان، موارد نیازمند پیگیری، نشانگر آخرین پشتیبان، و امکان نمایش **نام کارگاه**، **لوگوی کارگاه** یا **نام برنامه** در نوار بالای خانه.
* **راه‌اندازی اولیه سریع (Welcome Wizard):** راهنمای گام‌به‌گام در اولین ورود برای تنظیم مشخصات کارگاه، تنظیمات فاکتور، لوگو و اتصال ربات تلگرام (با امکان رد کردن هر مرحله برای بعد).
* **کالاها و انبارداری (`#/stock`, `#/products`):**
  * مدیریت مواد اولیه و محصولات نهایی با تنوع‌های نامحدود (رنگ، سایز و…).
  * ثبت گردش موجودی با دقت هزارم، افزایش گروهی موجودی، تعدیل انبار و تغییر قیمت گروهی با تاریخچه قیمت.
* **اشخاص و حساب‌ها (`#/parties`, `#/accounts`, `#/payments`):**
  * ثبت مشتریان و تأمین‌کنندگان با مانده اول دوره، دریافت و پرداخت‌ها، و خروجی صورت‌حساب (PDF / PNG / چاپ).
* **فاکتورها و مرجوعی فروش (`#/invoices`, `#/returns`):**
  * فاکتور خرید و فاکتور فروش (قابل ویرایش، تخفیف درصدی یا مبلغی، مالیات، نمایش اختیاری مانده حساب مشتری روی فاکتور و وضعیت ارسال).
  * ثبت مرجوعی فروش با تفکیک کالای سالم (برگشت به انبار) و آسیب‌دیده.
  * تولید خروجی **PDF و تصویر PNG** بدون نیاز به اینترنت و با فونت فارسی، لوگو و امضای کارگاه.
* **کارکنان و حقوق (`#/employees`):** قراردادهای روزانه و ماهانه، اضافه‌کاری، مزایا، آمار تولید و پرداخت حقوق ماهانه.
* **هزینه‌ها و گزارش‌ها (`#/expenses`, `#/reports`):** ثبت هزینه‌های عمومی، گزارش‌های ماهانه و سالانه، مقایسه فروش سال‌ها، و گزارش‌گیری از فایل پشتیبان چندساله.
* **پشتیبان‌گیری و تلگرام (`#/backup`, `#/fiscal-close`):** خروجی و بازیابی کامل JSON، ارسال خودکار فاکتور و بکاپ به ربات تلگرام، و بستن سال مالی.

---

## دانلود و نصب سریع

### ۱. نسخه آفلاین ویندوز (`.exe` قابل حمل)
1. از بخش **[GitHub Releases](https://github.com/leohaghighi/Daftar/releases/latest)** فایل **`Daftar-Windows-Portable.exe`** را دانلود کنید.
2. فایل را اجرا کنید — بدون نیاز به کد راه‌اندازی یا اینترنت وارد برنامه می‌شوید (در تنظیمات می‌توانید قفل رمز عبور یا حالت قطع کامل اینترنت را فعال کنید).
3. اطلاعات شما در مسیر `%APPDATA%\Daftar\daftar.db` ذخیره می‌شود؛ بنابراین با جایگزینی `.exe` جدید، اطلاعاتتان محفوظ می‌ماند.

### ۲. نسخه آنلاین روی Cloudflare (PWA)
* **روش سریع بدون نیاز به دانش فنی (`Daftar-Deployer.exe`):**
  1. فایل **`Daftar-Deployer.exe`** را از **[GitHub Releases](https://github.com/leohaghighi/Daftar/releases/latest)** دانلود و اجرا کنید.
  2. گزینه **Deploy New Panel** را بزنید تا دیتابیس D1 و Worker اختصاصی شما روی Cloudflare ساخته شود و آدرس و کد راه‌اندازی را تحویل بگیرید.
* **روش خودکار با GitHub Actions (Fork):**
  1. مخزن را Fork کنید و در **Settings → Environments** محیط `production` را با `CLOUDFLARE_API_TOKEN`، `CLOUDFLARE_ACCOUNT_ID` و `SETUP_CODE` تنظیم کنید.
  2. از تب **Actions → Deploy to Cloudflare** خروجی بگیرید.

---

## ساختار پروژه

```text
├── migrations/              # اسکریپت‌های دیتابیس SQLite / D1
├── public/                  # رابط کاربری PWA (HTML / CSS / ES Modules بدون نیاز به Build)
├── src/                     # بک‌اند مشترک (/api/*) برای Cloudflare Worker و نسخه دسکتاپ
├── desktop/                 # نسخه آفلاین ویندوز (Electron + SQLite محلی)
├── mobile/                  # ساختار نسخه اندروید (Capacitor + SQLite)
├── deployer/                # ابزار ویندوزی ساخت و آپدیت پنل‌های Cloudflare
└── tests/                   # تست‌های خودکار با SQLite
```

</div>

---

<a id="english-summary"></a>

## English Summary

**Daftar** is a lightweight, zero-build-step accounting, inventory, and workshop management app available as an **online PWA** (Cloudflare Workers + D1) and **offline Windows (`.exe`) / Android** apps with 100% compatible JSON backups.

[![Download Latest Release](https://img.shields.io/badge/Download_Latest_Release-GitHub_Releases-1b6ca8?style=for-the-badge&logo=github)](https://github.com/leohaghighi/Daftar/releases/latest)

### Key Features
- **Dashboard & Branding:** Monthly KPIs (net sales, expenses, estimated profit, receivables/payables), customizable quick shortcuts, and configurable top-bar branding (Workshop Name, Workshop Logo, or App Name).
- **First-Time Setup Wizard:** Guided onboarding for workshop details, invoice defaults, and Telegram bot setup (each step can be skipped).
- **Inventory & Products:** Raw materials and finished goods with variants, milli-unit precision stock tracking, bulk stock increases, adjustments, and bulk price updates.
- **Parties, Invoices & Returns:** Customer/supplier ledgers, sale & purchase invoices, sales returns (healthy vs. damaged), and client-side PDF/PNG export.
- **Employees, Expenses & Reports:** Daily/monthly payroll, overtime, production tracking, general expenses, and multi-year sales/financial reports.
- **Backups & Telegram:** Full JSON export/restore across web and desktop, scheduled Telegram backups, and fiscal year closing.

### Quick Start
- **Windows Offline App:** Download `Daftar-Windows-Portable.exe` from [GitHub Releases](https://github.com/leohaghighi/Daftar/releases/latest) and run it directly. Data is stored safely in `%APPDATA%\Daftar\daftar.db`.
- **Cloudflare PWA:** Download `Daftar-Deployer.exe` from [Releases](https://github.com/leohaghighi/Daftar/releases/latest) for one-click panel deployment, or fork the repo and configure `.github/workflows/deploy.yml` with your Cloudflare Secrets.
