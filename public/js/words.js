// public/js/words.js
// Whole number -> Persian words, for the "amount in words" line of printed invoices.
//   numberToWords(1250000) -> "یک میلیون و دویست و پنجاه هزار"

const ONES = ["", "یک", "دو", "سه", "چهار", "پنج", "شش", "هفت", "هشت", "نه", "ده", "یازده", "دوازده",
  "سیزده", "چهارده", "پانزده", "شانزده", "هفده", "هجده", "نوزده"];
const TENS = ["", "", "بیست", "سی", "چهل", "پنجاه", "شصت", "هفتاد", "هشتاد", "نود"];
const HUNDREDS = ["", "صد", "دویست", "سیصد", "چهارصد", "پانصد", "ششصد", "هفتصد", "هشتصد", "نهصد"];
const SCALES = ["", "هزار", "میلیون", "میلیارد", "تریلیون", "کوادریلیون"];

// 0..999 -> words ("" for 0)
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

export function numberToWords(value) {
  if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) return "";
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
