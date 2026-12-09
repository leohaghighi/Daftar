// public/js/statement-render.js
// Draws a person's account statement ("صورت‌حساب") onto <canvas> pages (A4 or A5), the same way
// invoice-render.js draws invoices. The pages are turned into PDF/PNG by the shared output
// dialog (print.js). Columns: row, date, description, debit, credit, balance.
//   debit  = increases what the person owes us (sale invoice, money we paid him)
//   credit = decreases it (purchase invoice, money he paid us)

import { toFaDigits, formatAmount, currencyLabel, balanceText, t } 
import { isoToJalali, todayIso } from "./jalali.js";
import { entryDescription } from "./account-text.js";

const PAPER = {
  a4: { w: 210, h: 297, margin: 12, base: 10, cols: { row: 9, date: 22, debit: 26, credit: 26, bal: 30 } },
  a5: { w: 148, h: 210, margin: 8, base: 8, cols: { row: 7, date: 17, debit: 19, credit: 19, bal: 22 } },
};
const FONT = "Vazirmatn, Tahoma, sans-serif";

export function statementFileBase(party, size) {
  return "statement-" + party.id + "-" + todayIso() + "-" + size;
}

export async function renderStatementPages(account, workshop, size, dpi = 200) {
  const P = PAPER[size] || PAPER.a4;
  await Promise.all([document.fonts.load("400 16px Vazirmatn"), document.fonts.load("700 16px Vazirmatn")]);
  const mm = dpi / 25.4;
  const pt = dpi / 72;
  const W = Math.round(P.w * mm);
  const H = Math.round(P.h * mm);
  const M = P.margin * mm;
  const L = M;
  const R = W - M;
  const CW = R - L;
  const base = P.base * pt;
  const lh = base * 1.7;
  const padX = 1.6 * mm;
  const padY = 1.0 * mm;
  const cur = currencyLabel();
  const fa = (t) => toFaDigits(t || "");

  const pages = [];
  let ctx = null;
  let y = 0;
  let tableHeader = null;

  const setFont = (weight, px) => { ctx.font = weight + " " + Math.round(px) + "px " + FONT; };
  function newPage() {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#000";
    ctx.strokeStyle = "#000";
    ctx.direction = getLang() === "en" ? "ltr" : "rtl";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 0.25 * mm;
    pages.push(canvas);
    y = M;
    if (tableHeader) tableHeader();
  }
  function wrap(text, maxW) {
    const out = [];
    for (const para of String(text).split(/\r?\n/)) {
      const words = para.split(/\s+/).filter(Boolean);
      if (words.length === 0) { out.push(""); continue; }
      let line = "";
      for (const word of words) {
        const test = line ? line + " " + word : word;
        if (line && ctx.measureText(test).width > maxW) { out.push(line); line = word; } else line = test;
      }
      out.push(line);
    }
    return out;
  }
  function text(str, x, yTop, align, color) {
    ctx.textAlign = align;
    ctx.fillStyle = color || "#000";
    ctx.fillText(str, x, yTop + lh / 2);
    ctx.fillStyle = "#000";
  }
  function hline(x0, x1, yy, widthMm) {
    ctx.lineWidth = (widthMm || 0.25) * mm;
    ctx.beginPath();
    ctx.moveTo(x0, yy);
    ctx.lineTo(x1, yy);
    ctx.stroke();
    ctx.lineWidth = 0.25 * mm;
  }
  const ensure = (height) => { if (y + height > H - M) newPage(); };

  newPage();

  // ---------- Header ----------
  const headTop = y;
  setFont("700", base * 1.5);
  ctx.textAlign = "right";
  ctx.fillText(fa(workshop.workshop_name) || "", R, headTop + lh / 2);
  setFont("700", base * 1.7);
  ctx.textAlign = "center";
  ctx.fillText("صورت‌حساب", W / 2, headTop + lh / 2);
  setFont("400", base);
  text("تاریخ تهیه: " + fa(isoToJalali(todayIso())), L, headTop, "left");
  y = headTop + 2 * lh + 1 * mm;
  hline(L, R, y, 0.6);
  y += 3 * mm;

  // ---------- Person ----------
  const party = account.party;
  setFont("700", base * 1.15);
  text("نام: " + fa(party.name), R, y, "right");
  y += lh;
  setFont("400", base);
  if (party.phone) { text("تلفن: " + fa(party.phone), R, y, "right"); y += lh; }
  y += 2 * mm;

  // ---------- Table ----------
  const c = P.cols;
  const fixed = [c.row, c.date, c.debit, c.credit, c.bal].map((v) => v * mm);
  const descW = CW - fixed.reduce((a, b) => a + b, 0);
  // From the right edge: row, date, description, debit, credit, balance.
  const widths = [fixed[0], fixed[1], descW, fixed[2], fixed[3], fixed[4]];
  const kinds = ["c", "c", "r", "n", "n", "n"];
  const xs = [];
  let edge = R;
  for (const w of widths) { xs.push({ x1: edge, x0: edge - w }); edge -= w; }

  function drawRow(cells, weight, fill) {
    setFont(weight, base);
    const wrapped = cells.map((cell, i) => wrap(cell, widths[i] - 2 * padX));
    const rowH = Math.max(...wrapped.map((l) => l.length)) * lh + 2 * padY;
    ensure(rowH);
    if (fill) { ctx.fillStyle = fill; ctx.fillRect(L, y, CW, rowH); ctx.fillStyle = "#000"; }
    setFont(weight, base);
    wrapped.forEach((lines, i) => {
      const { x0, x1 } = xs[i];
      ctx.strokeRect(x0, y, x1 - x0, rowH);
      lines.forEach((line, k) => {
        const ty = y + padY + k * lh;
        if (kinds[i] === "c") text(line, (x0 + x1) / 2, ty, "center");
        else if (kinds[i] === "n") text(line, x0 + padX, ty, "left");
        else text(line, x1 - padX, ty, "right");
      });
    });
    y += rowH;
  }
  const dash = (n) => (n ? formatAmount(n) : "—");
  const balCell = (b) => (b === 0 ? t("۰") : formatAmount(Math.abs(b)) + (b > 0 ? t(" بد") : t(" بس")));
  const headerCells = [t("ردیف"), t("تاریخ"), t("شرح"), t("بدهکار"), t("بستانکار"), t("مانده")];
  tableHeader = () => drawRow(headerCells, "700", "#eeeeee");
  tableHeader();
  account.entries.forEach((e, i) => {
    drawRow([
      fa(String(i + 1)),
      e.date ? fa(isoToJalali(e.date)) : "",
      entryDescription(e),
      dash(e.debit), dash(e.credit), balCell(e.balance),
    ], "400");
  });
  tableHeader = null;
  if (account.entries.length === 0) {
    setFont("400", base);
    ensure(lh);
    text("هنوز گردشی ثبت نشده است.", W / 2, y + padY, "center", "#555");
    y += lh + padY;
  }
  y += 3 * mm;

  // ---------- Final balance ----------
  setFont("700", base * 1.15);
  const finalText = t("مانده نهایی: ") + balanceText(account.balance);
  const boxH = lh * 1.2 + 2 * padY;
  ensure(boxH + 6 * mm);
  ctx.strokeRect(L, y, CW, boxH);
  text(finalText, R - padX, y + padY, "right");
  y += boxH + 2 * mm;
  setFont("400", base * 0.85);
  text("مبالغ به " + cur + t(" است. «بد» = بدهکار (طلب ما)، «بس» = بستانکار (بدهی ما)."), R, y, "right", "#555");

  // ---------- Page numbers ----------
  if (pages.length > 1) {
    pages.forEach((canvas, i) => {
      ctx = canvas.getContext("2d");
      ctx.direction = getLang() === "en" ? "ltr" : "rtl";
      ctx.textBaseline = "middle";
      setFont("400", base * 0.85);
      text("صفحه " + fa(String(i + 1)) + t(" از ") + fa(String(pages.length)), W / 2, H - M * 0.75 - lh / 2, "center", "#666");
    });
  }
  return pages;
}
