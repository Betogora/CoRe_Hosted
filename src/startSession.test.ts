import assert from "node:assert/strict";
import test from "node:test";
import { startsInApp } from "./startSession.ts";

const storageWith = (...keys: string[]) => () => Object.fromEntries(keys.map((key) => [key, "x"])) as unknown as Storage;
const plain = { search: "", hash: "" };

test("a stored session or an auth link starts the app, everything else the login", () => {
  assert.equal(startsInApp(plain, storageWith("core.theme.v1", "sb-project-auth-token")), true);
  assert.equal(startsInApp(plain, storageWith("core.theme.v1", "sb-project-auth-token-code-verifier")), false);
  assert.equal(startsInApp({ search: "?deck=barcode=1", hash: "" }, storageWith()), false);
  assert.equal(startsInApp({ search: "?code=abc", hash: "" }, storageWith()), true);
  assert.equal(startsInApp({ search: "?view=lernen", hash: "#access_token=abc&type=recovery" }, storageWith()), true);
  assert.equal(startsInApp({ search: "?error=access_denied", hash: "" }, storageWith()), true);
});

test("a browser without readable storage starts with the login", () => {
  assert.equal(startsInApp(plain, () => { throw new Error("SecurityError"); }), false);
});
