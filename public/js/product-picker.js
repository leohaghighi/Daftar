// public/js/product-picker.js
// Product/variant picker used by the sale invoice form: text box with live suggestions
// while typing, plus a "لیست" button that shows all available products.

import { h, normalizeDigits, formatMoney } from "./util.js";

const norm = (t) =>
  normalizeDigits(String(t || "")).replace(/ي/g, "ی").replace(/ك/g, "ک").toLowerCase().trim();

export function createProductPicker({ choices, initialVariantId = null, onChange }) {
  let selected = initialVariantId ? (choices.find((c) => c.variantId === initialVariantId) || null) : null;
  const input = h("input", {
    type: "text",
    autocomplete: "off",
    placeholder: "نام محصول را تایپ کنید…",
    value: selected ? selected.label : "",
  });
  const box = h("div", { class: "suggest hidden" });
  const listButton = h("button", { type: "button", class: "btn btn-small pick-btn" }, "لیست");
  const rowEl = h("div", { class: "pick-row" }, input, listButton);

  function scrollPickerIntoView() {
    requestAnimationFrame(() => {
      rowEl.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function show(list) {
    if (list.length === 0) {
      box.replaceChildren(h("div", { class: "suggest-empty" }, "محصولی با این نام پیدا نشد."));
    } else {
      box.replaceChildren(
        ...list.map((c) =>
          h("button", { type: "button", class: "suggest-item", onclick: () => pick(c) },
            c.label,
            c.price > 0 ? h("span", { class: "suggest-sub" }, formatMoney(c.price)) : null
          )
        )
      );
    }
    box.classList.remove("hidden");
  }

  function hide() {
    box.classList.add("hidden");
  }

  function pick(choice) {
    selected = choice;
    input.value = choice.label;
    hide();
    if (onChange) onChange(choice);
  }

  input.addEventListener("focus", () => {
    scrollPickerIntoView();
  });

  input.addEventListener("input", () => {
    scrollPickerIntoView();
    const q = norm(input.value);
    if (!q) {
      show(choices.slice(0, 12));
      return;
    }
    show(choices.filter((c) => norm(c.label).includes(q)).slice(0, 12));
  });

  input.addEventListener("blur", () => {
    setTimeout(() => {
      if (selected && input.value.trim() === "") {
        input.value = selected.label;
      }
    }, 150);
  });

  listButton.addEventListener("click", () => {
    if (!box.classList.contains("hidden")) { hide(); return; }
    scrollPickerIntoView();
    show(choices);
  });

  return {
    el: h("div", null, rowEl, box),
    getSelected: () => selected,
  };
}
