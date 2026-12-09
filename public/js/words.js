// public/js/words.js
// Whole number -> Persian or English words, for the "amount in words" line of printed invoices.

import { getLang } from "./i18n.js";

const ONES = ["", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه", "ده", "یازده", "دوازده",
  "سیزده", "چهارده", "پانزده", "شانزده", "هفده", "هجده", "نوزده"];
const TENS = ["", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود"];
const HUNDREDS = ["", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد"];
const SCALES = ["", "هزار", "میلیون", "میلیارد", "تریلیون", "کوادریلیون"];

const EN_ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion"];

function below1000(n) {
  const parts = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (rest) {
    if (rest < 20) parts.push(ONES[rest]);
    else {
      parts.push(TENS[Math.floor(rest / 10)]);
      if (rest % 10) parts.push(ONES[rest % 10]);
    }
  }
  return parts.join(" و ");
}

function below1000En(n) {
  const parts = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(EN_ONES[h] + " hundred");
  if (rest) {
    if (rest < 20) parts.push(EN_ONES[rest]);
    else {
      const t = EN_TENS[Math.floor(rest / 10)];
      const o = rest % 10 ? "-" + EN_ONES[rest % 10] : "";
      parts.push(t + o);
    }
  }
  return parts.join(" ");
}

export function numberToWords(value) {
  if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return "";
  if (getLang() === "en") {
    if (value === 0) return "zero";
    const groups = [];
    let n = value;
    while (n > 0) {
      groups.push(n % 1000);
      n = Math.floor(n / 1000);
    }
    if (groups.length > EN_SCALES.length) return "";
    const parts = [];
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i] === 0) continue;
      const w = below1000En(groups[i]);
      parts.push(EN_SCALES[i] ? w + " " + EN_SCALES[i] : w);
    }
    const text = parts.join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  if (value === 0) return "صفر";
  const groups = [];
  let n = value;
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }
  if (groups.length > SCALES.length) return "";
  const parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i] === 0) continue;
    const words = below1000(groups[i]);
    parts.push(SCALES[i] ? words + " " + SCALES[i] : words);
  }
  return parts.join(" و ");
}
