import assert from "node:assert/strict";
import test from "node:test";
import { noteDeletionReturn, startDeletionConfirmation, takeDeletionConfirmation } from "./deletionConfirmation.ts";

/** What a deletion of account "a", confirmed at Google, leads to when the page starts at `address` as `userId`. */
function returned(address: string | null, userId = "a") {
  const values = new Map<string, string>(), cleaned: unknown[] = [];
  const storage = () => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } });
  startDeletionConfirmation(storage, { userId: "a", provider: "google" });
  if (address !== null) noteDeletionReturn(storage, { search: "", hash: address, pathname: "/" }, { state: null, replaceState: (...args: unknown[]) => { cleaned.push(args[2]); } });
  const outcome = takeDeletionConfirmation(storage, userId)?.outcome ?? null;
  assert.equal(takeDeletionConfirmation(storage, userId), null);
  return { outcome, cleaned };
}

test("only a session sent back by the provider confirms the deletion, and only for the account that started it", () => {
  assert.deepEqual(returned("#access_token=x&refresh_token=y"), { outcome: "confirmed", cleaned: [] });
  assert.equal(returned("#access_token=x", "b").outcome, "other-account");
  assert.equal(returned("").outcome, "cancelled");
  assert.equal(returned(null).outcome, null);
});

test("an error leaves the address, so that the account stays signed in, and is told apart from giving up", () => {
  assert.deepEqual(returned("#error=access_denied&error_description=denied"), { outcome: "cancelled", cleaned: ["/"] });
  assert.deepEqual(returned("#error=user_cancelled_authorize"), { outcome: "cancelled", cleaned: ["/"] });
  assert.deepEqual(returned("#error=server_error&error_description=Unable+to+exchange+external+code"), { outcome: "failed", cleaned: ["/"] });
});

test("without a started deletion an error in the address stays for the login", () => {
  const history = { state: null, replaceState() { assert.fail("Adresse geändert"); } };
  noteDeletionReturn(() => ({ getItem: () => null, setItem() {}, removeItem() {} }), { search: "", hash: "#error=access_denied", pathname: "/" }, history);
  noteDeletionReturn(() => { throw new Error("gesperrt"); }, { search: "", hash: "#error=access_denied", pathname: "/" }, history);
});
