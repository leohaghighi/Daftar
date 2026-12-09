// public/js/icons.js
// Small line-icon set (inline SVG, no external files). Used for the tab bar and shortcut lists.
// Icons are built with createElementNS, never innerHTML.

import { t } from "./util.js";
const NS = "http://www.w3.org/2000/svg";

// Each icon is a list of shapes: a string = path "d", { c: [cx, cy, r] } = circle,
// { f: [cx, cy, r] } = filled dot.
const ICONS = {
  home: ["M3.5 11.2 12 4l8.5 7.2", "M5.5 9.8V19a1 1 0 0 0 1 1H10v-5h4v5h3.5a1 1 0 0 0 1-1V9.8"],
  invoice: ["M6 3.5h12v17l-3-2-3 2-3-2-3 2z", "M9.5 8h5", "M9.5 12h5"],
  ledger: [{ c: [9, 8, 3.2] }, "M3 19.5c0-3.1 2.7-5 6-5s6 1.9 6 5", { c: [17, 9, 2.4] }, "M16.2 14.2c2.8-.2 4.8 1.5 4.8 4.3"],
  box: ["M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z", "M3.5 7.5 12 12l8.5-4.5", "M12 12v9"],
  menu: ["M4.5 7h15", "M4.5 12h15", "M4.5 17h15"],
  save: ["M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z", "M8 4v5h7V4", "M8 20v-6h8v6"],
  cash: ["M3 7h18v10H3z", { c: [12, 12, 2.5] }, "M6.5 10v4", "M17.5 10v4"],
  wallet: ["M4 7a2 2 0 0 1 2-2h11v3", "M4 7v10a2 2 0 0 0 2 2h14V8H6a2 2 0 0 1-2-1z", { f: [16, 13.5, 1] }],
  cart: ["M3 4h2.4l2.1 11h10l2-8H6.3", { c: [9.5, 19.5, 1.2] }, { c: [17, 19.5, 1.2] }],
  undo: ["M9 14 4 9l5-5", "M4 9h9.5a6.5 6.5 0 0 1 0 13H11"],
  store: ["M12 3 3 8l9 5 9-5z", "M3 12.5l9 5 9-5", "M3 17l9 5 9-5"],
  user: [{ c: [12, 8, 3.5] }, "M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"],
  chart: ["M5 20V11", "M12 20V4", "M19 20v-6"],
  calendar: ["M4 6h16v14H4z", "M4 10.5h16", "M8 3.5v4", "M16 3.5v4"],
  folder: ["M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"],
  sliders: ["M4 7h9", "M19 7h1", "M4 17h1", "M11 17h9", { c: [16, 7, 2.5] }, { c: [8, 17, 2.5] }],
  dot: [{ f: [12, 12, 4.5] }],
  tray_in: ["M12 4v10", "M8 10.5 12 14.5l4-4", "M5 19h14"],
  tray_out: ["M12 15V5", "M8 8.5 12 4.5l4 4", "M5 19h14"],
  alert: ["M12 4 3 19.5h18z", "M12 10v4.5", { f: [12, 17.2, 0.6] }],
  sparkle: ["M12 4v4", "M12 16v4", "M4 12h4", "M16 12h4"],
};

// Emoji used by the app (shortcut lists, tab bar) -> icon name.
const EMOJI = {
  "🏠": "home", "🧾": "invoice", "📒": "ledger", "📦": "box", "☰": "menu", "💾": "save",
  "💵": "cash", "💸": "wallet", "🛒": "cart", "↩": "undo", "🏬": "store", "👷": "user",
  "📊": "chart", "🗓": "calendar", "🗂": "folder", "⚙": "sliders", "🔴": "dot",
  "📥": "tray_in", "📤": "tray_out", "⚠": "alert", "✨": "sparkle",
};

// Icon name -> color tone (the colors live in app.css as .ico[data-tone="..."]).
const TONE = {
  home: "blue", invoice: "blue", chart: "blue", sliders: "slate", menu: "slate",
  cash: "green", tray_in: "green", sparkle: "green",
  wallet: "red", tray_out: "red", undo: "red", alert: "red", dot: "red",
  cart: "orange", box: "orange", store: "orange",
  ledger: "purple", user: "purple",
  save: "teal", calendar: "teal", folder: "teal",
};

function shape(tag, attrs) {
  const el = document.createElementNS(NS, tag);
  for (const k of Object.keys(attrs)) el.setAttribute(k, attrs[k]);
  return el;
}

export function iconSvg(name) {
  const svg = shape("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", focusable: "false" });
  for (const s of ICONS[name] || []) {
    if (typeof s === "string") svg.append(shape("path", { d: s }));
    else if (s.c) svg.append(shape("circle", { cx: s.c[0], cy: s.c[1], r: s.c[2] }));
    else if (s.f) svg.append(shape("circle", { cx: s.f[0], cy: s.f[1], r: s.f[2], class: "fill" }));
  }
  return svg;
}

// Returns <span class="ico"> holding the SVG for a known emoji, or the plain text otherwise.
export function iconSpan(emoji) {
  const span = document.createElement("span");
  span.className = "ico";
  const key = String(emoji || "").replace(/️/g, "");
  const name = EMOJI[key];
  if (name) {
    span.append(iconSvg(name));
    span.dataset.tone = TONE[name] || "blue";
  }
  else span.textContent = emoji;
  return span;
}
