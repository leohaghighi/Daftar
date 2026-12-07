// mobile/android-bridge.js
// Entry point inside the Android APK: uses dynamic imports inside try/catch so
// any startup error is shown clearly instead of a blank screen, patches window.fetch
// for /api/* and enforces the offline kill switch before loading /js/app.js.

const nativeFetch = window.fetch.bind(window);
let readyPromise = null;
let localCookie = "";
let killSwitchOn = false;

function showFatalError(err) {
  console.error("Android startup error:", err);
  const appEl = document.getElementById("app");
  if (appEl) {
    appEl.style.padding = "24px";
    appEl.style.direction = "ltr";
    appEl.style.fontFamily = "monospace";
    appEl.textContent = "Android Error: " + (err && err.stack ? err.stack : String(err));
  }
}

async function initBackend() {
  const [{ openAndroidDatabase }, workerMod, migRes] = await Promise.all([
    import("./d1-capacitor.js"),
    import("./src/index.js"),
    nativeFetch("/migrations-index.json"),
  ]);
  const migrationFiles = await migRes.json();
  const DB = await openAndroidDatabase(migrationFiles);
  const row = await DB.prepare("SELECT value FROM settings WHERE key = 'offline_kill_switch'").first();
  killSwitchOn = !!(row && row.value === "1");
  return { worker: workerMod.default, env: { DB, LOCAL_MODE: "1" } };
}

function getBackend() {
  if (!readyPromise) readyPromise = initBackend();
  return readyPromise;
}

window.fetch = async (input, init = {}) => {
  const urlStr = typeof input === "string" ? input : input.url;
  const url = new URL(urlStr, window.location.origin);

  if (url.origin !== window.location.origin) {
    if (killSwitchOn) {
      throw new Error("offline_mode_blocked");
    }
    return nativeFetch(input, init);
  }

  if (!url.pathname.startsWith("/api/")) {
    return nativeFetch(input, init);
  }

  try {
    const { worker, env } = await getBackend();
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    if (localCookie) headers.set("cookie", localCookie);

    const req = new Request(url.toString(), {
      method: init.method || (input instanceof Request ? input.method : "GET"),
      headers,
      body: init.body !== undefined ? init.body : undefined,
    });

    const res = await worker.fetch(req, env);
    if (url.pathname === "/api/offline-kill-switch" && req.method === "POST" && res.ok) {
      const clone = res.clone();
      const data = await clone.json().catch(() => null);
      if (data && typeof data.enabled === "boolean") killSwitchOn = data.enabled;
    }

    const setCookie = res.headers.get("set-cookie");
    if (setCookie) {
      if (/Max-Age=0/i.test(setCookie)) {
        localCookie = "";
      } else {
        const m = setCookie.match(/__Host-session=([^;]+)/);
        if (m) localCookie = `__Host-session=${m[1]}`;
      }
    }
    return res;
  } catch (err) {
    showFatalError(err);
    return new Response(
      JSON.stringify({ ok: false, error: "server_error" }),
      { status: 500, headers: { "content-type": "application/json" } }
    );
  }
};

(async () => {
  try {
    await getBackend();
    await import("./js/app.js");
  } catch (err) {
    showFatalError(err);
  }
})();
