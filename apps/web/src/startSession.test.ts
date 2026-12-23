import assert from "node:assert/strict";
import test from "node:test";
import { startsInApp, storedAccountId } from "./startSession.ts";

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

test("only a readable stored session without an auth link names the account to open early", () => {
  const session = (value: string) => () => ({ "sb-project-auth-token": value, getItem: () => value }) as unknown as Storage;
  assert.equal(storedAccountId(plain, session('{"user":{"id":"account-a"}}')), "account-a");
  assert.equal(storedAccountId({ search: "?code=abc", hash: "" }, session('{"user":{"id":"account-a"}}')), null);
  assert.equal(storedAccountId(plain, session("kaputt")), null);
  assert.equal(storedAccountId(plain, storageWith("core.theme.v1")), null);
});

test("a browser without readable storage starts with the login", () => {
  assert.equal(startsInApp(plain, () => { throw new Error("SecurityError"); }), false);
});
