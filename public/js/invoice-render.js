// public/js/invoice-render.js
// Draws a Persian invoice onto <canvas> pages (A4 or A5) and packs them into a PDF.
// Why canvas and not window.print(): iPhone Safari cannot print a hidden page reliably, and
// browser print layouts differ between devices. A canvas has an exact paper size, so the
// result looks the same everywhere and can be saved or shared as PDF / PNG.
// No libraries: the PDF writer below embeds each page as a JPEG image.

import {
  toFaDigits, formatAmount, formatQty, formatNumber, formatPercent, currencyLabel, displayAmount, balanceText, balanceLabel,
} from "./util.js";
import { isoToJalali } from "./jalali.js";
import { numberToWords } from "./words.js";

// Paper sizes in millimetres. "base" is the body font size in points.
const PAPER = {
  a4: { w: 210, h: 297, margin: 8, base: 10.5, logo: 13, cols: { row: 9, qty: 16, unit: 13, price: 26, total: 28 }, totalsShare: 0.55 },
  a5: { w: 148, h: 210, margin: 6, base: 8.5, logo: 10, cols: { row: 7, qty: 13, unit: 10, price: 20, total: 22 }, totalsShare: 0.62 },
};
const TITLE = { sale: "فاکتور فروش", purchase: "فاکتور خرید" };
const FONT = "Vazirmatn, Tahoma, sans-serif";

export function invoiceFileBase(inv, size) {
  return "invoice-" + inv.fiscal_year + "-" + String(inv.number).padStart(3, "0") + "-" + size;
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

// Returns an array of canvases, one per page.
export async function renderInvoicePages(inv, workshop, size, dpi = 200) {
  const P = PAPER[size] || PAPER.a4;
  await Promise.all([document.fonts.load("400 16px Vazirmatn"), document.fonts.load("700 16px Vazirmatn")]);
  const isSale = inv.type === "sale";
  const [logoImg, sigImg] = await Promise.all([
    isSale ? loadImage(workshop.workshop_logo) : null,
    isSale ? loadImage(workshop.workshop_signature) : null,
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
  let tableHeader = null; // function that draws the table header row (repeated on every page)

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
    ctx.direction = "rtl";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 0.25 * mm;
    pages.push(canvas);
    y = M;
    if (tableHeader) tableHeader();
  }
  // Wraps text into lines that fit maxW (uses the current font).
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
  // Draws one line of text; yTop is the top of its line box.
  function text(str, x, yTop, align, color, lineH = lh, maxW = undefined) {
    ctx.textAlign = align;
    ctx.fillStyle = color || "#000";
    if (maxW !== undefined) ctx.fillText(str, x, yTop + lineH / 2, maxW);
    else ctx.fillText(str, x, yTop + lineH / 2);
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
  const title = TITLE[inv.type];
  const titleLh = base * 1.45 * 1.3;
  const headH = Math.max(logoImg ? logoSize : 0, titleLh, 2 * lh);
  const headTop = y;
  const headMid = headTop + headH / 2;
  if (logoImg) drawContain(logoImg, R - logoSize, headTop + (headH - logoSize) / 2, logoSize, logoSize, true);
  setFont("700", base * 1.45);
  ctx.textAlign = "center";
  ctx.fillText(title, W / 2, headMid);
  setFont("400", base);
  const number = fa(inv.fiscal_year + "-" + String(inv.number).padStart(3, "0"));
  const metaTop = headMid - lh;
  // The number is drawn left-to-right (1405-007) next to its label.
  ctx.direction = "ltr";
  const numW = ctx.measureText(number).width;
  text(number, L, metaTop, "left");
  ctx.direction = "rtl";
  text("شماره:", L + numW + 1.5 * mm, metaTop, "left");
  text("تاریخ: " + fa(isoToJalali(inv.invoice_date)), L, metaTop + lh, "left");
  y = headTop + headH + 1.5 * mm;
  hline(L, R, y, 0.6);
  y += 2 * mm;

  // ---------- Seller / buyer boxes ----------
  const workshopParty = {
    name: workshop.workshop_name, id: workshop.workshop_id,
    phone: workshop.workshop_phone, address: workshop.workshop_address,
  };
  const otherParty = {
    name: inv.party_name || (isSale ? "مشتری متفرقه" : ""),
    id: inv.party_national_id, phone: inv.party_phone, address: inv.party_address,
  };
  const seller = isSale ? workshopParty : otherParty;
  const buyer = isSale ? otherParty : workshopParty;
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
    add("کد اقتصادی / شناسه: ", p.id);
    add("تلفن: ", p.phone);
    add("آدرس: ", p.address);
    if (items.length === 0) items.push({ t: "—", w: "400" });
    return items;
  }
  const sellerLines = partyLines(seller);
  const buyerLines = partyLines(buyer);
  const partyH = (Math.max(sellerLines.length, buyerLines.length) + 1) * lh + 2 * padY;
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
  drawParty("فروشنده", sellerLines, R - boxW);
  drawParty("خریدار", buyerLines, L);
  y += partyH + 3 * mm;

  // ---------- Items table ----------
  const c = P.cols;
  const hasAnyItemNote = inv.items.some((it) => it.note && it.note.trim());
  const hasAnyItemDiscount = inv.items.some((it) =>
    (it.item_discount || 0) > 0 ||
    (it.item_discount_percent_milli !== null && it.item_discount_percent_milli !== undefined && it.item_discount_percent_milli > 0)
  );
  const discountCellText = (it) => {
    if (!((it.item_discount || 0) > 0)) return "—";
    const hasPct = it.item_discount_percent_milli !== null && it.item_discount_percent_milli !== undefined && it.item_discount_percent_milli > 0;
    return hasPct ? formatAmount(it.item_discount) + " (" + formatPercent(it.item_discount_percent_milli) + ")" : formatAmount(it.item_discount);
  };
  let discColW = 0;
  if (hasAnyItemDiscount) {
    setFont("700", rowBase);
    let maxDiscW = ctx.measureText("تخفیف (" + cur + ")").width + 2 * padX + 1 * mm;
    setFont("400", rowBase);
    for (const it of inv.items) {
      const w = ctx.measureText(discountCellText(it)).width + 2 * padX + 1 * mm;
      if (w > maxDiscW) maxDiscW = w;
    }
    discColW = Math.min(CW * 0.28, Math.max((size === "a5" ? 16 : 21) * mm, maxDiscW));
  }
  const fixed = [c.row, c.qty, c.unit, c.price, c.total].map((v) => v * mm);
  const remW = CW - fixed.reduce((a, b) => a + b, 0) - discColW;
  let descW = remW;
  let noteColW = 0;
  if (hasAnyItemNote) {
    setFont("700", rowBase);
    const headerNameW = ctx.measureText("شرح کالا").width + 2 * padX + 1.5 * mm;
    setFont("400", rowBase);
    let maxItemW = headerNameW;
    for (const it of inv.items) {
      const label = fa(it.product_name) + (it.variant_name ? " — " + fa(it.variant_name) : "");
      const w = ctx.measureText(label).width + 2 * padX + 2.5 * mm;
      if (w > maxItemW) maxItemW = w;
    }
    descW = Math.min(remW * 0.56, Math.max(headerNameW, maxItemW));
    noteColW = remW - descW;
  }

  const cols = [
    { header: "ردیف", width: fixed[0], kind: "c", singleLine: true, value: (_it, i) => fa(String(i + 1)) },
    { header: "شرح کالا", width: descW, kind: "r", value: (it) => fa(it.product_name) + (it.variant_name ? " — " + fa(it.variant_name) : "") },
  ];
  if (hasAnyItemNote) {
    cols.push({ header: "توضیحات", width: noteColW, kind: "r", value: (it) => fa(it.note || "") });
  }
  cols.push(
    { header: "مقدار", width: fixed[1], kind: "c", singleLine: true, value: (it) => formatQty(it.qty_milli) },
    { header: "واحد", width: fixed[2], kind: "c", singleLine: true, value: (it) => fa(it.unit) },
    { header: "قیمت واحد (" + cur + ")", width: fixed[3], kind: "n", singleLine: true, value: (it) => formatAmount(it.unit_price) }
  );
  if (hasAnyItemDiscount) {
    cols.push({
      header: "تخفیف (" + cur + ")",
      width: discColW,
      kind: "n",
      singleLine: true,
      value: discountCellText,
    });
  }
  cols.push({ header: "مبلغ (" + cur + ")", width: fixed[4], kind: "n", singleLine: true, value: (it) => formatAmount(it.line_total) });

  const widths = cols.map((col) => col.width);
  const kinds = cols.map((col) => col.kind);
  const xs = [];
  let edge = R;
  for (const w of widths) { xs.push({ x1: edge, x0: edge - w }); edge -= w; }

  function drawRow(cells, weight, fill) {
    setFont(weight, rowBase);
    const wrapped = cells.map((cell, i) => cols[i].singleLine ? [String(cell)] : wrap(cell, widths[i] - 2 * padX));
    const rowH = Math.max(...wrapped.map((l) => l.length)) * rowLh + 2 * rowPadY;
    ensure(rowH);
    if (fill) { ctx.fillStyle = fill; ctx.fillRect(L, y, CW, rowH); ctx.fillStyle = "#000"; }
    setFont(weight, rowBase);
    wrapped.forEach((lines, i) => {
      const { x0, x1 } = xs[i];
      const maxW = cols[i].singleLine ? Math.max(1, widths[i] - 2 * padX) : undefined;
      ctx.strokeRect(x0, y, x1 - x0, rowH);
      lines.forEach((line, k) => {
        const ty = y + rowPadY + k * rowLh;
        if (kinds[i] === "c") text(line, (x0 + x1) / 2, ty, "center", null, rowLh, maxW);
        else if (kinds[i] === "n") text(line, x0 + padX, ty, "left", null, rowLh, maxW);
        else text(line, x1 - padX, ty, "right", null, rowLh, maxW);
      });
    });
    y += rowH;
  }
  const headerCells = cols.map((col) => col.header);
  tableHeader = () => drawRow(headerCells, "700", "#eeeeee");
  tableHeader();
  inv.items.forEach((it, i) => {
    drawRow(cols.map((col) => col.value(it, i)), "400", i % 2 === 1 ? "#f7f7f7" : null);
  });
  tableHeader = null;
  y += 3 * mm;

  // ---------- Totals & Invoice Note (side-by-side) ----------
  const qtyByUnit = new Map();
  for (const it of inv.items) {
    const u = it.unit || "";
    qtyByUnit.set(u, (qtyByUnit.get(u) || 0) + it.qty_milli);
  }
  const qtySummary = Array.from(qtyByUnit.entries())
    .map(([u, q]) => formatQty(q) + (u ? " " + fa(u) : ""))
    .join(" + ");

  const discountLabel = inv.discount_percent_milli !== null && inv.discount_percent_milli !== undefined
    ? "تخفیف (" + formatPercent(inv.discount_percent_milli) + ")" : "تخفیف";
  const totalRows = [];
  totalRows.push(["جمع تعداد (مقدار)", qtySummary, false]);
  if (inv.discount > 0 || inv.vat_percent > 0) {
    totalRows.push(["جمع کل", formatAmount(inv.subtotal) + " " + cur, false]);
  }
  if (inv.discount > 0) totalRows.push([discountLabel, formatAmount(inv.discount) + " " + cur, false]);
  if (inv.vat_percent > 0) {
    totalRows.push(["مالیات بر ارزش افزوده (" + formatNumber(inv.vat_percent) + "٪)", formatAmount(inv.vat) + " " + cur, false]);
  }
  totalRows.push(["مبلغ قابل پرداخت", formatAmount(inv.total) + " " + cur, true]);

  const totalsW = CW * P.totalsShare;
  const totalsH = totalRows.length * lh + 2 * padY + 1 * mm;
  const noteGap = 3 * mm;
  const noteX = L + totalsW + noteGap;
  const noteW = R - noteX;

  let noteLines = [];
  let noteNaturalH = 0;
  if (inv.note) {
    setFont("400", base);
    noteLines = wrap(fa(inv.note), noteW - 2 * padX);
    noteNaturalH = (noteLines.length + 1) * lh + 2 * padY;
  }

  const balRows = inv.balance_info
    ? [
        ["مانده حساب قبل از این فاکتور", balanceText(inv.balance_info.before)],
        ["مانده حساب پس از این فاکتور", balanceText(inv.balance_info.after)],
      ]
    : null;
  const balH = balRows ? balRows.length * lh + 2 * padY : 0;
  const leftTotalH = totalsH + (balRows ? 3 * mm + balH : 0);
  const blockH = Math.max(leftTotalH, noteNaturalH);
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

  // Left (below Totals): Customer balance (only when the invoice asks for it; see invoices.js)
  if (balRows) {
    const balY = sectionY + totalsH + 3 * mm;
    box(L, balY, totalsW, balH);
    balRows.forEach(([label, value], i) => {
      setFont(i === balRows.length - 1 ? "700" : "400", base);
      text(label, L + totalsW - padX, balY + padY + i * lh, "right");
      text(value, L + padX, balY + padY + i * lh, "left");
    });
  }

  // Right (next to Totals / payable amount): Invoice note box
  if (inv.note) {
    const noteDrawH = Math.max(noteNaturalH, totalsH);
    box(noteX, sectionY, noteW, noteDrawH);
    setFont("700", base);
    text("توضیحات فاکتور", noteX + noteW - padX, sectionY + padY, "right");
    hline(noteX + padX, noteX + noteW - padX, sectionY + padY + lh, 0.2);
    setFont("400", base);
    noteLines.forEach((line, i) => text(line, noteX + noteW - padX, sectionY + padY + (i + 1) * lh, "right"));
  }

  y = sectionY + blockH + 3 * mm;

  // ---------- Amount in words ----------
  // With a balance box the words give the account balance AFTER this invoice
  // (payable amount + balance before); otherwise the payable amount.
  const after = inv.balance_info ? inv.balance_info.after : null;
  const words = numberToWords(displayAmount(after === null ? inv.total : Math.abs(after)));
  if (words || after === 0) {
    setFont("700", base);
    const wordsText = after === null
      ? "به حروف: " + words + " " + cur
      : "مانده حساب پس از فاکتور به حروف: " + (after === 0 ? "صفر" : words + " " + cur + " " + balanceLabel(after));
    const lines = wrap(wordsText, CW - 2 * padX);
    const hh = lines.length * lh + 2 * padY;
    ensure(hh);
    box(L, y, CW, hh, true);
    lines.forEach((line, i) => text(line, R - padX, y + padY + i * lh, "right"));
    y += hh + 3 * mm;
  }

  // ---------- Bank info (sale invoices only, 2-column layout when filled) ----------
  if (isSale) {
    const rightEntries = [];
    if (workshop.bank_card) rightEntries.push({ label: "شماره کارت: ", value: fa(workshop.bank_card), ltr: true });
    if (workshop.bank_account) rightEntries.push({ label: "شماره حساب: ", value: fa(workshop.bank_account), ltr: true });
    const leftEntries = [];
    if (workshop.bank_sheba) leftEntries.push({ label: "شماره شبا: ", value: fa(workshop.bank_sheba), ltr: true });
    if (workshop.bank_owner) leftEntries.push({ label: "به نام: ", value: fa(workshop.bank_owner), ltr: false });

    if (rightEntries.length > 0 || leftEntries.length > 0) {
      setFont("400", base);
      const twoCols = rightEntries.length > 0 && leftEntries.length > 0;
      const colGap = 4 * mm;
      const colW = twoCols ? (CW - 2 * padX - colGap) / 2 : (CW - 2 * padX);
      const buildColLines = (entries) => {
        const out = [];
        for (const entry of entries) {
          if (!entry.ltr) {
            for (const l of wrap(entry.label + entry.value, colW)) out.push({ rtl: l });
          } else {
            const labelW = ctx.measureText(entry.label).width;
            ctx.direction = "ltr";
            const valW = ctx.measureText(entry.value).width;
            ctx.direction = "rtl";
            if (labelW + valW <= colW) {
              out.push({ label: entry.label, labelW, ltrVal: entry.value });
            } else {
              out.push({ rtl: entry.label.trim() });
              out.push({ ltrOnly: entry.value });
            }
          }
        }
        return out;
      };
      const rightLines = buildColLines(rightEntries);
      const leftLines = buildColLines(leftEntries);
      const lineCount = Math.max(rightLines.length, leftLines.length);
      const bankH = lineCount * lh + 2 * padY;
      ensure(bankH);
      box(L, y, CW, bankH);
      const drawColLines = (lines, rightEdgeX) => {
        lines.forEach((line, i) => {
          const ly = y + padY + i * lh;
          if (line.rtl !== undefined) {
            text(line.rtl, rightEdgeX, ly, "right");
          } else if (line.ltrOnly !== undefined) {
            ctx.direction = "ltr";
            text(line.ltrOnly, rightEdgeX, ly, "right");
            ctx.direction = "rtl";
          } else {
            text(line.label, rightEdgeX, ly, "right");
            ctx.direction = "ltr";
            text(line.ltrVal, rightEdgeX - line.labelW, ly, "right");
            ctx.direction = "rtl";
          }
        });
      };
      if (rightLines.length > 0) drawColLines(rightLines, R - padX);
      if (leftLines.length > 0) drawColLines(leftLines, twoCols ? (L + padX + colW) : (R - padX));
      y += bankH + 3 * mm;
    }
  }

  // ---------- Signatures ----------
  const signH = 22 * mm;
  ensure(signH);
  const signW = Math.min(45 * mm, CW * 0.4);
  const signLineY = y + 16 * mm;
  [["امضای فروشنده", R - CW * 0.25, sigImg], ["امضای خریدار", L + CW * 0.25, null]].forEach(([label, cx, img]) => {
    if (img) drawContain(img, cx - signW / 2, signLineY - 15 * mm, signW, 15 * mm, false);
    hline(cx - signW / 2, cx + signW / 2, signLineY, 0.25);
    setFont("400", base);
    text(label, cx, signLineY + 0.8 * mm, "center");
  });
  y = signLineY + lh + 3 * mm;

  // ---------- Footer text ----------
  if (workshop.invoice_footer) {
    setFont("400", base * 0.9);
    const lines = wrap(fa(workshop.invoice_footer), CW);
    ensure(lines.length * lh);
    lines.forEach((line, i) => text(line, W / 2, y + i * lh, "center", "#333"));
  }

  // ---------- Page numbers and the "void" mark ----------
  pages.forEach((canvas, i) => {
    ctx = canvas.getContext("2d");
    ctx.direction = "rtl";
    ctx.textBaseline = "middle";
    if (pages.length > 1) {
      setFont("400", base * 0.85);
      text("صفحه " + fa(String(i + 1)) + " از " + fa(String(pages.length)), W / 2, H - M * 0.75 - lh / 2, "center", "#666");
    }
    if (inv.status === "void") {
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

  // Try normal row font first; if the invoice spills onto >1 page, shrink item rows until it fits on 1 page.
  const scales = [1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6, 0.55, 0.5];
  let best = null;
  for (const s of scales) {
    best = renderPass(s);
    if (best.length === 1) return best;
  }
  return best;
}

export function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), type, quality);
  });
}

// Packs canvases into a PDF (one page per canvas, each stored as a JPEG image).
export async function pagesToPdf(canvases, size) {
  const P = PAPER[size] || PAPER.a4;
  const wPt = ((P.w / 25.4) * 72).toFixed(2);
  const hPt = ((P.h / 25.4) * 72).toFixed(2);
  const jpegs = [];
  for (const canvas of canvases) {
    const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
    jpegs.push(new Uint8Array(await blob.arrayBuffer()));
  }
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let pos = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    chunks.push(bytes);
    pos += bytes.length;
  };
  const obj = (num, parts) => {
    offsets[num] = pos;
    push(num + " 0 obj\n");
    parts.forEach(push);
    push("\nendobj\n");
  };
  push("%PDF-1.4\n");
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, ["<< /Type /Pages /Kids [" + canvases.map((_, i) => (3 + 3 * i) + " 0 R").join(" ") +
    "] /Count " + canvases.length + " >>"]);
  canvases.forEach((canvas, i) => {
    const page = 3 + 3 * i;
    const content = page + 1;
    const image = page + 2;
    obj(page, ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + wPt + " " + hPt + "] " +
      "/Resources << /XObject << /Im0 " + image + " 0 R >> >> /Contents " + content + " 0 R >>"]);
    const stream = "q " + wPt + " 0 0 " + hPt + " 0 0 cm /Im0 Do Q";
    obj(content, ["<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream"]);
    obj(image, ["<< /Type /XObject /Subtype /Image /Width " + canvas.width + " /Height " + canvas.height +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpegs[i].length +
      " >>\nstream\n", jpegs[i], "\nendstream"]);
  });
  const count = 3 + 3 * canvases.length;
  const xrefPos = pos;
  let xref = "xref\n0 " + count + "\n0000000000 65535 f \n";
  for (let n = 1; n < count; n++) xref += String(offsets[n]).padStart(10, "0") + " 00000 n \n";
  push(xref + "trailer\n<< /Size " + count + " /Root 1 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF\n");
  return new Blob(chunks, { type: "application/pdf" });
}
