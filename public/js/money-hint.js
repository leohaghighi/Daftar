// public/js/money-hint.js
// Small grey line under a money input that writes the typed amount in words, live:
// 400000 -> "چهارصد هزار تومان". Usage:
//   const words = moneyWords(input);            // put `words` right under the input
//   const words = moneyWords(input, () => mode === "amount");   // only while the callback is true
//   words.refresh();                            // call after changing input.value from code

import { h, parseMoneyInput, displayAmount, currencyLabel, t } from "./util.js";
import { numberToWords } from "./words.js";

export function moneyWords(input, isActive = () => true) {
  const el = h("div", { class: "words-hint" });
  function refresh() {
    el.textContent = "";
    if (!isActive()) return;
    const n = parseMoneyInput(input.value);
    if (Number.isNaN(n) || n <= 0) return;
    const words = numberToWords(displayAmount(n));
    if (words) el.textContent = words + " " + currencyLabel();
  }
  input.addEventListener("input", refresh);
  input.addEventListener("blur", refresh);
  el.refresh = refresh;
  refresh();
  return el;
}
