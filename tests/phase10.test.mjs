// tests/phase10.test.mjs
// Run:  node --test tests/phase10.test.mjs        (Node 22+, no packages needed)
// Changing the password must log out every other session but keep the current one.

import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { sha256Hex, hashPassword } from "../src/auth.js";
import { makeEnv } from "./d1-shim.mjs";

test("change-password keeps the current session and drops all other sessions", async () => {
  const env = makeEnv();
  const salt = "00".repeat(16);
  const hash = await hashPassword("old-password-1", salt, 1);
  env._sqlite
    .prepare("INSERT INTO users (username, password_hash, password_salt, password_iterations, created_at) VALUES ('t', ?, ?, 1, 1)")
    .run(hash, salt);

  const here = "a".repeat(64);
  const other = "b".repeat(64);
  for (const token of [here, other]) {
    env._sqlite
      .prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 1, 1, ?)")
      .run(await sha256Hex(token), Date.now() + 1e9);
  }

  async function call(token, method, path, body) {
    const res = await worker.fetch(
      new Request("https://app.test" + path, {
        method,
        headers: { cookie: "__Host-session=" + token, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env
    );
    return res.status;
  }

  assert.equal(await call(other, "GET", "/api/me"), 200);
  assert.equal(
    await call(here, "POST", "/api/change-password", { currentPassword: "old-password-1", newPassword: "new-password-2" }),
    200
  );
  assert.equal(await call(here, "GET", "/api/me"), 200);
  assert.equal(await call(other, "GET", "/api/me"), 401);
});
