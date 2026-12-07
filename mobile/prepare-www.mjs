// mobile/prepare-www.mjs
// Builds mobile/www/ from ../public, ../src, and ../migrations with zero code duplication.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const www = path.join(here, "www");

fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(path.join(root, "public"), www, { recursive: true });
fs.cpSync(path.join(root, "src"), path.join(www, "src"), { recursive: true });
fs.cpSync(path.join(root, "migrations"), path.join(www, "migrations"), { recursive: true });
fs.cpSync(path.join(here, "android-bridge.js"), path.join(www, "android-bridge.js"));

// Bundle d1-capacitor.js so @capacitor-community/sqlite resolves cleanly in the WebView.
execFileSync(
  path.join(here, "node_modules", ".bin", "esbuild"),
  [
    path.join(here, "d1-capacitor.js"),
    "--bundle",
    "--format=esm",
    `--outfile=${path.join(www, "d1-capacitor.js")}`,
  ],
  { stdio: "inherit" }
);

const migFiles = fs
  .readdirSync(path.join(root, "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort();
fs.writeFileSync(path.join(www, "migrations-index.json"), JSON.stringify(migFiles));

// Load android-bridge.js INSTEAD of app.js directly; android-bridge.js patches window.fetch
// first and then dynamically imports /js/app.js so there is zero race condition.
let html = fs.readFileSync(path.join(www, "index.html"), "utf8");
html = html.replace(
  '<script type="module" src="/js/app.js"></script>',
  '<script type="module" src="/android-bridge.js"></script>'
);
html = html.replace(/<script>\s*if \("serviceWorker"[\s\S]*?<\/script>/, "");
fs.writeFileSync(path.join(www, "index.html"), html);
console.log("Prepared mobile/www/ successfully.");
