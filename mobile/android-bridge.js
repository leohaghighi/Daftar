// mobile/android-bridge.js
// Entry point inside the Android APK: patches window.fetch for /api/* FIRST,
// then loads /js/app.js so app.js can never boot before the local bridge is ready.

import { openAndroidDatabase } from "./d1-capacitor.js";
import worker from "./src/index.js";

const nativeFetch = window.fetch.bind(window);
let readyPromise = null;
let localCookie = "";

async function initBackend() {
  const migRes = await nativeFetch("/migrations-index.json");
  const migrationFiles = await migRes.json();
  const DB = await openAndroidDatabase(migrationFiles);
  return { DB, LOCAL_MODE: "1" };
}

function getEnv() {
  if (!readyPromise) readyPromise = initBackend();
  return readyPromise;
}

window.fetch = async (input, init = {}) => {
  const urlStr = typeof input === "string" ? input : input.url;
  const url = new URL(urlStr, window.location.origin);
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
    return nativeFetch(input, init);
  }

  try {
    const env = await getEnv();
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    if (localCookie) headers.set("cookie", localCookie);

    const req = new Request(url.toString(), {
      method: init.method || (input instanceof Request ? input.method : "GET"),
      headers,
      body: init.body !== undefined ? init.body : undefined,
    });

    const res = await worker.fetch(req, env);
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
    console.error("Android local bridge error:", err);
    const appEl = document.getElementById("app");
    if (appEl) {
      appEl.textContent = "خطای دیتابیس اندروید: " + (err && err.message ? err.message : String(err));
    }
    return new Response(
      JSON.stringify({ ok: false, error: "server_error" }),
      { status: 500, headers: { "content-type": "application/json" } }
    );
  }
};

// Now that window.fetch is patched, start the app.
import("./js/app.js");
