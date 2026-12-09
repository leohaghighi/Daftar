// public/js/api.js
// One function for all calls to the server.

import { t } from "./util.js";
let onUnauthorized = () => {};

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

// Always returns an object like { ok: true, ... } or { ok: false, error: "code" }.
export async function api(path, method, body) {
  const opts = { method: method || "GET", headers: {}, credentials: "same-origin" };
  if (body !== undefined) {
    opts.headers["content-type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 30000) : null;
  if (ctrl) opts.signal = ctrl.signal;
  let res;
  try {
    res = await fetch(path, opts);
  } catch (e) {
    return { ok: false, error: "network_error" };
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    data = { ok: false, error: "server_error" };
  }
  if (res.status === 401 && data.error === "not_logged_in") onUnauthorized();
  return data;
}

let cachedImages = null;
let imagesPromise = null;

export async function getWorkshopImages() {
  if (cachedImages) return cachedImages;
  if (!imagesPromise) {
    imagesPromise = api("/api/settings/images").then((res) => {
      if (res.ok) {
        cachedImages = {
          workshop_logo: res.workshop_logo || "",
          workshop_signature: res.workshop_signature || "",
        };
        return cachedImages;
      }
      imagesPromise = null;
      return { workshop_logo: "", workshop_signature: "" };
    });
  }
  return imagesPromise;
}

export function clearWorkshopImagesCache() {
  cachedImages = null;
  imagesPromise = null;
}
