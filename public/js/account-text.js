// public/js/account-text.js
// Shared texts for payments and account statements (used by the screens AND the canvas statement).

import { toFaDigits } from "./util.js";

export const METHOD_LABEL = { cash: "نقد", card: "کارت‌به‌کارت", other: "سایر" };
const TYPE_LABEL = { purchase: "فاکتور خرید", sale: "فاکتور فروش" };

export function invoiceRefText(ref) {
  if (!ref) return "";
  return TYPE_LABEL[ref.type] + " " + toFaDigits(ref.fiscal_year + "-" + String(ref.number).padStart(3, "0"));
}

// One line of description for a statement entry (see src/accounts.js for the entry shapes).
export function entryDescription(e) {
  if (e.kind === "opening") return "مانده اول دوره";
  if (e.kind === "invoice") {
    return TYPE_LABEL[e.type] + " " + toFaDigits(e.fiscal_year + "-" + String(e.number).padStart(3, "0"));
  }
  if (e.kind === "return") {
    return "مرجوعی فروش " + toFaDigits(e.fiscal_year + "-" + String(e.number).padStart(3, "0"));
  }
  let text = (e.direction === "in" ? "دریافت" : "پرداخت") + " (" + (METHOD_LABEL[e.method] || e.method) + ")";
  if (e.invoice_ref) text += " بابت " + invoiceRefText(e.invoice_ref);
  if (e.note) text += " — " + toFaDigits(e.note);
  return text;
}
