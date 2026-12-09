// public/js/party-picker.js
// Person picker used by the payment form and the invoice form: an (initially empty) text box with
// live suggestions while typing, plus a "list" button that shows everybody. A person counts as
// chosen after tapping a suggestion / list row; typing the exact full name also works on submit.
//
//   const picker = createPartyPicker({ parties, allowNone, placeholder, initial, onChange });
//   picker.el          -> put this in the form
//   picker.resolve()   -> { ok: true, party } (party may be null when allowNone and the box is empty)
//                         or { ok: false } (the typed text matches nobody: show PICK_ERROR)
//   picker.getSelected(), picker.setParty(p, notify = true)
//   onChange(p | null) is called when a person is tapped or the typed text is changed afterwards.

import { h, normalizeDigits, toFaDigits, t } from "./util.js";

export const PICK_ERROR = t("شخص را از پیشنهادها یا دکمهٔ «لیست» انتخاب کنید.");

const norm = (t) =>
  normalizeDigits(String(t || "")).replace(/ي/g, t("ی")).replace(/ك/g, t("ک")).toLowerCase().trim();

export function createPartyPicker({ parties, allowNone = false, placeholder = t("نام را تایپ کنید…"), initial = null, onChange }) {
  let selected = null;
  const input = h("input", { type: "text", autocomplete: "off", placeholder });
  const box = h("div", { class: "suggest hidden" });
  const listButton = h("button", { type: "button", class: "btn btn-small pick-btn" }, t("لیست"));

  function show(list) {
    if (list.length === 0) {
      box.replaceChildren(h("div", { class: "suggest-empty" }, t("شخصی با این نام پیدا نشد.")));
    } else {
      box.replaceChildren(...list.map((p) =>
        h("button", { type: "button", class: "suggest-item", onclick: () => setParty(p, true) },
          toFaDigits(p.name), p.phone ? h("span", { class: "suggest-sub" }, toFaDigits(p.phone)) : null)));
    }
    box.classList.remove("hidden");
  }
  function hide() {
    box.classList.add("hidden");
  }
  function setParty(p, notify = true) {
    selected = p;
    input.value = toFaDigits(p.name);
    hide();
    if (notify && onChange) onChange(p);
  }

  input.addEventListener("input", () => {
    if (selected) {
      selected = null;
      if (onChange) onChange(null);
    }
    const q = norm(input.value);
    if (!q) { hide(); return; }
    show(parties.filter((p) => norm(p.name).includes(q)).slice(0, 8));
  });
  listButton.addEventListener("click", () => {
    if (!box.classList.contains("hidden")) { hide(); return; }
    show(parties);
  });

  function resolve() {
    if (selected) return { ok: true, party: selected };
    const q = norm(input.value);
    if (!q) return allowNone ? { ok: true, party: null } : { ok: false };
    const exact = parties.filter((p) => norm(p.name) === q);
    if (exact.length === 1) return { ok: true, party: exact[0] };
    return { ok: false };
  }

  if (initial) setParty(initial, false);

  return {
    el: h("div", null, h("div", { class: "pick-row" }, input, listButton), box),
    resolve,
    getSelected: () => selected,
    setParty,
  };
}
