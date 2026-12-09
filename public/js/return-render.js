// public/js/return-render.js
// Draws a Persian sales return slip onto <canvas> pages (A4 or A5) for PDF/PNG export.

import { toFaDigits, formatAmount, formatQty, currencyLabel, displayAmount, t } 
import { isoToJalali } from "./jalali.js";
import { numberToWords } from "./words.js";

const PAPER = {
  a4: { w: 210, h: 297, margin: 8, base: 10.5, logo: 13, cols: { row: 9, qty: 16, unit: 13, cond: 22, price: 24, total: 26 }, totalsShare: 0.55 },
  a5: { w: 148, h: 210, margin: 6, base: 8.5, logo: 10, cols: { row: 7, qty: 12, unit: 10, cond: 17, price: 18, total: 20 }, totalsShare: 0.62 },
};
const FONT = "Vazirmatn, Tahoma, sans-serif";

export function returnFileBase(ret, size) {
  return "return-" + ret.fiscal_year + "-" + String(ret.number).padStart(3, "0") + "-" + size;
}

function fa(text) {
  return toFaDigits(text || "");
}

function loadImage(src) {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderReturnPages(ret, workshop, size, dpi = 200) {
  const P = PAPER[size] || PAPER.a4;
  await Promise.all([document.fonts.load("400 16px Vazirmatn"), document.fonts.load("700 16px Vazirmatn")]);
  const [logoImg, sigImg] = await Promise.all([
    loadImage(workshop.workshop_logo),
    loadImage(workshop.workshop_signature),
  ]);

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

  function renderPass(rowScale) {
    const rowBase = base * rowScale;
    const rowLh = lh * rowScale;
    const rowPadY = padY * Math.max(0.45, rowScale);
    const pages = [];
    let ctx = null;
    let y = 0;
    let tableHeader = null;

    function setFont(weight, px) {
      ctx.font = weight + " " + Math.round(px) + "px " + FONT;
    }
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
    function text(str, x, yTop, align, color, lineH = lh) {
      ctx.textAlign = align;
      ctx.fillStyle = color || "#000";
      ctx.fillText(str, x, yTop + lineH / 2);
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
    function box(x, yy, w, hh, dashed) {
      if (dashed) ctx.setLineDash([1.2 * mm, 0.8 * mm]);
      ctx.strokeRect(x, yy, w, hh);
      ctx.setLineDash([]);
    }
    function drawContain(img, x, yy, w, hh, alignRight) {
      const s = Math.min(w / img.width, hh / img.height);
      const dw = img.width * s;
      const dh = img.height * s;
      ctx.drawImage(img, alignRight ? x + w - dw : x + (w - dw) / 2, yy + (hh - dh) / 2, dw, dh);
    }
    function ensure(height) {
      if (y + height > H - M) newPage();
    }

    newPage();

    // ---------- Header: logo (right), title (center), number/date (left), vertically centered ----------
    const logoSize = P.logo * mm;
    const title = t("برگه مرجوعی فروش");
    const titleLh = base * 1.45 * 1.3;
    const headH = Math.max(logoImg ? logoSize : 0, titleLh, 2 * lh);
    const headTop = y;
    const headMid = headTop + headH / 2;
    if (logoImg) drawContain(logoImg, R - logoSize, headTop + (headH - logoSize) / 2, logoSize, logoSize, true);
    setFont("700", base * 1.45);
    ctx.textAlign = "center";
    ctx.fillText(title, W / 2, headMid);
    setFont("400", base);
    const number = fa(ret.fiscal_year + "-" + String(ret.number).padStart(3, "0"));
    const metaTop = headMid - lh;
    ctx.direction = "ltr";
    const numW = ctx.measureText(number).width;
    text(number, L, metaTop, "left");
    ctx.direction = getLang() === "en" ? "ltr" : "rtl";
    text("شماره:", L + numW + 1.5 * mm, metaTop, "left");
    text("تاریخ: " + fa(isoToJalali(ret.return_date)), L, metaTop + lh, "left");
    y = headTop + headH + 1.5 * mm;
    hline(L, R, y, 0.6);
    y += 2 * mm;

    // ---------- Customer & Workshop boxes ----------
    const gap = 3 * mm;
    const boxW = (CW - gap) / 2;
    function partyLines(p) {
      const items = [];
      setFont("700", base);
      if (p.name) wrap(fa(p.name), boxW - 2 * padX).forEach((l) => items.push({ t: l, w: "700" }));
      setFont("400", base);
      const add = (label, value) => {
        if (value) wrap(label + fa(value), boxW - 2 * padX).forEach((l) => items.push({ t: l, w: "400" }));
      };
      add(t("کد اقتصادی / شناسه: "), p.id);
      add(t("تلفن: "), p.phone);
      add(t("آدرس: "), p.address);
      if (items.length === 0) items.push({ t: "—", w: "400" });
      return items;
    }
    const custLines = partyLines({
      name: ret.party_name, id: ret.party_national_id, phone: ret.party_phone, address: ret.party_address,
    });
    const shopLines = partyLines({
      name: workshop.workshop_name, id: workshop.workshop_id, phone: workshop.workshop_phone, address: workshop.workshop_address,
    });
    const partyH = (Math.max(custLines.length, shopLines.length) + 1) * lh + 2 * padY;
    ensure(partyH);
    function drawParty(title2, items, x) {
      box(x, y, boxW, partyH);
      setFont("700", base);
      text(title2, x + boxW - padX, y + padY, "right");
      hline(x + padX, x + boxW - padX, y + padY + lh, 0.2);
      items.forEach((item, i) => {
        setFont(item.w, base);
        text(item.t, x + boxW - padX, y + padY + (i + 1) * lh, "right");
      });
    }
    drawParty(t("مشتری (مرجوع‌کننده)"), custLines, R - boxW);
    drawParty(t("کارگاه / فروشنده"), shopLines, L);
    y += partyH + 3 * mm;

    // ---------- Items table ----------
    const c = P.cols;
    const fixed = [c.row, c.qty, c.unit, c.cond, c.price, c.total].map((v) => v * mm);
    const remW = CW - fixed.reduce((a, b) => a + b, 0);
    const hasAnyItemNote = ret.items.some((it) => it.note && it.note.trim());
    let descW = remW * 0.65;
    if (hasAnyItemNote) {
      setFont("700", rowBase);
      const headerNameW = ctx.measureText("شرح کالا").width + 2 * padX + 1.5 * mm;
      setFont("400", rowBase);
      let maxItemW = headerNameW;
      for (const it of ret.items) {
        const label = fa(it.product_name) + (it.variant_name ? " — " + fa(it.variant_name) : "");
        const w = ctx.measureText(label).width + 2 * padX + 2.5 * mm;
        if (w > maxItemW) maxItemW = w;
      }
      descW = Math.min(remW * 0.56, Math.max(headerNameW, maxItemW));
    }
    const noteColW = remW - descW;
    // Columns from right: row, item, item note, qty, unit, condition, price, total.
    const widths = [fixed[0], descW, noteColW, fixed[1], fixed[2], fixed[3], fixed[4], fixed[5]];
    const kinds = ["c", "r", "r", "c", "c", "c", "n", "n"];
    const xs = [];
    let edge = R;
    for (const w of widths) { xs.push({ x1: edge, x0: edge - w }); edge -= w; }

    function drawRow(cells, weight, fill) {
      setFont(weight, rowBase);
      const wrapped = cells.map((cell, i) => wrap(cell, widths[i] - 2 * padX));
      const rowH = Math.max(...wrapped.map((l) => l.length)) * rowLh + 2 * rowPadY;
      ensure(rowH);
      if (fill) { ctx.fillStyle = fill; ctx.fillRect(L, y, CW, rowH); ctx.fillStyle = "#000"; }
      setFont(weight, rowBase);
      wrapped.forEach((lines, i) => {
        const { x0, x1 } = xs[i];
        ctx.strokeRect(x0, y, x1 - x0, rowH);
        lines.forEach((line, k) => {
          const ty = y + rowPadY + k * rowLh;
          if (kinds[i] === "c") text(line, (x0 + x1) / 2, ty, "center", null, rowLh);
          else if (kinds[i] === "n") text(line, x0 + padX, ty, "left", null, rowLh);
          else text(line, x1 - padX, ty, "right", null, rowLh);
        });
      });
      y += rowH;
    }

    const headerCells = [t("ردیف"), t("شرح کالا"), t("توضیحات"), t("مقدار"), t("واحد"), t("وضعیت"), t("قیمت واحد (") + cur + ")", t("بستانکاری (") + cur + ")"];
    tableHeader = () => drawRow(headerCells, "700", "#eeeeee");
    tableHeader();
    ret.items.forEach((it, i) => {
      const condLabel = it.condition === "healthy" ? t("سالم") : it.credit_customer ? t("آسیب‌دیده (کسر)") : t("آسیب‌دیده (بدون کسر)");
      drawRow([
        fa(String(i + 1)),
        fa(it.product_name) + (it.variant_name ? " — " + fa(it.variant_name) : ""),
        fa(it.note || ""),
        formatQty(it.qty_milli),
        fa(it.unit),
        condLabel,
        formatAmount(it.unit_price),
        formatAmount(it.line_total),
      ], "400", i % 2 === 1 ? "#f7f7f7" : null);
    });
    tableHeader = null;
    y += 3 * mm;

    // ---------- Totals & Return Note (side-by-side) ----------
    const qtyByUnit = new Map();
    for (const it of ret.items) {
      const u = it.unit || "";
      qtyByUnit.set(u, (qtyByUnit.get(u) || 0) + it.qty_milli);
    }
    const qtySummary = Array.from(qtyByUnit.entries())
      .map(([u, q]) => formatQty(q) + (u ? " " + fa(u) : ""))
      .join(" + ");

    const totalRows = [
      [t("جمع تعداد (مقدار)"), qtySummary, false],
      [t("جمع کل بستانکاری"), formatAmount(ret.total) + " " + cur, true],
    ];

    const totalsW = CW * P.totalsShare;
    const totalsH = totalRows.length * lh + 2 * padY + 1 * mm;
    const noteGap = 3 * mm;
    const noteX = L + totalsW + noteGap;
    const noteW = R - noteX;

    let noteLines = [];
    let noteNaturalH = 0;
    if (ret.note) {
      setFont("400", base);
      noteLines = wrap(fa(ret.note), noteW - 2 * padX);
      noteNaturalH = (noteLines.length + 1) * lh + 2 * padY;
    }

    const blockH = Math.max(totalsH, noteNaturalH);
    ensure(blockH);
    const sectionY = y;

    // Left: Totals box
    box(L, sectionY, totalsW, totalsH);
    totalRows.forEach(([label, value, grand], i) => {
      const ty = sectionY + padY + i * lh + (grand ? 1 * mm : 0);
      if (grand) hline(L + padX, L + totalsW - padX, ty, 0.25);
      setFont(grand ? "700" : "400", grand ? base * 1.1 : base);
      text(label, L + totalsW - padX, ty, "right");
      text(value, L + padX, ty, "left");
    });

    // Right: Return note box
    if (ret.note) {
      const noteDrawH = Math.max(noteNaturalH, totalsH);
      box(noteX, sectionY, noteW, noteDrawH);
      setFont("700", base);
      text("توضیحات مرجوعی", noteX + noteW - padX, sectionY + padY, "right");
      hline(noteX + padX, noteX + noteW - padX, sectionY + padY + lh, 0.2);
      setFont("400", base);
      noteLines.forEach((line, i) => text(line, noteX + noteW - padX, sectionY + padY + (i + 1) * lh, "right"));
    }

    y = sectionY + blockH + 3 * mm;

    // ---------- Amount in words (dashed box) ----------
    const words = numberToWords(displayAmount(ret.total));
    if (words || ret.total === 0) {
      setFont("700", base);
      const wordsText = t("بستانکاری مشتری به حروف: ") + (ret.total === 0 ? t("صفر") : words + " " + cur);
      const lines = wrap(wordsText, CW - 2 * padX);
      const hh = lines.length * lh + 2 * padY;
      ensure(hh);
      box(L, y, CW, hh, true);
      lines.forEach((line, i) => text(line, R - padX, y + padY + i * lh, "right"));
      y += hh + 3 * mm;
    }

    // ---------- Signatures ----------
    const signH = 22 * mm;
    ensure(signH);
    const signW = Math.min(45 * mm, CW * 0.4);
    const signLineY = y + 16 * mm;
    [[t("امضای فروشنده"), R - CW * 0.25, sigImg], [t("امضای خریدار"), L + CW * 0.25, null]].forEach(([label, cx, img]) => {
      if (img) drawContain(img, cx - signW / 2, signLineY - 15 * mm, signW, 15 * mm, false);
      hline(cx - signW / 2, cx + signW / 2, signLineY, 0.25);
      setFont("400", base);
      text(label, cx, signLineY + 0.8 * mm, "center");
    });
    y = signLineY + lh + 3 * mm;

    // ---------- Page numbers and void watermark ----------
    pages.forEach((canvas, i) => {
      ctx = canvas.getContext("2d");
      ctx.direction = getLang() === "en" ? "ltr" : "rtl";
      ctx.textBaseline = "middle";
      if (pages.length > 1) {
        setFont("400", base * 0.85);
        text("صفحه " + fa(String(i + 1)) + t(" از ") + fa(String(pages.length)), W / 2, H - M * 0.75 - lh / 2, "center", "#666");
      }
      if (ret.status === "void") {
        ctx.save();
        ctx.translate(W / 2, H * 0.45);
        ctx.rotate(-20 * Math.PI / 180);
        setFont("700", W * 0.26);
        ctx.fillStyle = "rgba(180, 35, 24, 0.18)";
        ctx.textAlign = "center";
        ctx.fillText("باطل", 0, 0);
        ctx.restore();
      }
    });

    return pages;
  }

  // Try normal row font first; if the return slip spills onto >1 page, shrink item rows until it fits on 1 page.
  const scales = [1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6, 0.55, 0.5];
  let best = null;
  for (const s of scales) {
    best = renderPass(s);
    if (best.length === 1) return best;
  }
  return best;
}
