// public/js/auth-view.js
// First-time setup screen, online login screen, and optional local-app lock screen.

import { api } from "./api.js";
import { h, errorText, t } from "./util.js";

// mode: "setup" or "login". opts: { localMode?: boolean }. onDone() is called after success.
export function renderAuth(root, mode, onDone, firstMessage, opts = {}) {
  const msg = h("div", { class: "msg bad" }, firstMessage || "");
  const isLocal = !!opts.localMode;
  const isSetup = mode === "setup" && !isLocal;

  const button = h("button", { type: "submit", class: "btn btn-primary btn-block" },
    isSetup ? t("ساخت حساب") : t("ورود"));

  function field(id, label, type, autocomplete) {
    return [
      h("label", { for: id }, label),
      h("input", { id, type, autocomplete, autocapitalize: "none", required: true }),
    ];
  }

  const form = h("form", { autocomplete: isLocal ? "off" : "on" },
    h("p", { class: "sub" },
      isLocal
        ? t("برنامه قفل است. رمز عبور را وارد کنید")
        : isSetup
          ? t("راه‌اندازی اولیه: نام کاربری و رمز عبور خود را بسازید")
          : t("برای ورود، مشخصات خود را وارد کنید")),
    isSetup ? field("setup-code", t("کد راه‌اندازی (همان که در Cloudflare گذاشتید)"), "password", "off") : null,
    !isLocal ? field("username", t("نام کاربری"), "text", "username") : null,
    field("password", isSetup ? t("رمز عبور (حداقل ۸ حرف)") : t("رمز عبور"), "password",
      isSetup ? "new-password" : "current-password"),
    isSetup ? field("password2", t("تکرار رمز عبور"), "password", "new-password") : null,
    button,
    isSetup
      ? h("p", { class: "note" }, t("رمز را جایی امن یادداشت کنید. در این برنامه امکان «فراموشی رمز» وجود ندارد."))
      : null,
    msg
  );

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = (id) => form.querySelector("#" + id).value;
    if (isSetup && val("password") !== val("password2")) {
      msg.className = "msg bad";
      msg.textContent = t("تکرار رمز عبور با رمز عبور یکی نیست.");
      return;
    }
    button.disabled = true;
    msg.className = "msg ok";
    msg.textContent = t("لطفاً صبر کنید…");
    const body = isLocal
      ? { password: val("password") }
      : isSetup
        ? { setupCode: val("setup-code"), username: val("username"), password: val("password") }
        : { username: val("username"), password: val("password") };
    const res = await api(isSetup ? "/api/setup" : "/api/login", "POST", body);
    button.disabled = false;
    if (res.ok) return onDone();
    msg.className = "msg bad";
    msg.textContent = errorText(res.error);
  });

  root.replaceChildren(
    h("div", { class: "auth-wrap" },
      h("div", { class: "auth-card" }, h("h1", null, t("دفتر کل")), form))
  );
}
