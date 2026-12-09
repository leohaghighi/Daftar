// desktop/main.mjs
// Electron entry point for Daftar Windows Portable.
// Stores daftar.db inside the user's AppData folder so updating the .exe never overwrites data.

import { app, BrowserWindow, Menu, session, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openLocalDatabase } from "./d1-local.mjs";
import { startLocalServer } from "./server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveRootDir() {
  if (app.isPackaged && fs.existsSync(path.join(process.resourcesPath, "src"))) {
    return process.resourcesPath;
  }
  return path.resolve(__dirname, "..");
}

let dbHandle = null;
let serverHandle = null;

async function isKillSwitchOn() {
  if (!dbHandle) return false;
  try {
    const row = await dbHandle.DB
      .prepare("SELECT value FROM settings WHERE key = 'offline_kill_switch'")
      .first();
    return !!(row && row.value === "1");
  } catch {
    return false;
  }
}

async function createWindow() {
  const rootDir = resolveRootDir();
  const dbPath = path.join(app.getPath("userData"), "daftar.db");
  const migrationsDir = path.join(rootDir, "migrations");

  dbHandle = openLocalDatabase(dbPath, migrationsDir);
  serverHandle = await startLocalServer({ rootDir, DB: dbHandle.DB });

  // Enforce offline kill switch at the Electron network layer as well.
  let killOn = await isKillSwitchOn();
  setInterval(async () => { killOn = await isKillSwitchOn(); }, 1500);

  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (!killOn) return callback({ cancel: false });
    const u = details.url || "";
    const allowed =
      u.startsWith(serverHandle.url) ||
      u.startsWith("devtools://") ||
      u.startsWith("data:") ||
      u.startsWith("blob:");
    callback({ cancel: !allowed });
  });

  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 420,
    minHeight: 600,
    title: "دفتر | Daftar",
    icon: path.join(rootDir, "public", "icons", "icon-512.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://github.com/")) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  win.on("focus", () => {
    if (win && !win.isDestroyed()) win.webContents.focus();
  });
  win.webContents.on("did-finish-load", () => {
    if (win && !win.isDestroyed()) win.webContents.focus();
  });

  await win.loadURL(serverHandle.url);
}

app.whenReady().then(createWindow);

app.on("window-all-closed", async () => {
  if (serverHandle) await serverHandle.close();
  if (dbHandle) dbHandle.close();
  app.quit();
});
