import assert from "node:assert/strict";
import test from "node:test";
import { createNativeSessionStore } from "./nativeSessionStore.ts";
import { startsInApp, storedAccountId } from "./startSession.ts";

const KEY = "sb-core-auth-token", page = { search: "", hash: "" };

test("the stored sign-in of the device starts the app, and every change reaches the device", async () => {
  const device = new Map([[KEY, JSON.stringify({ user: { id: "u1" } })]]);
  const store = createNativeSessionStore(Object.fromEntries(device), {
    write: async ({ key, value }) => { device.set(key, value); },
    remove: async ({ key }) => { device.delete(key); },
  });
  assert.equal(storedAccountId(page, () => store), "u1");

  await store.setItem(KEY, JSON.stringify({ user: { id: "u2" } }));
  assert.equal(storedAccountId(page, () => store), "u2");
  assert.match(device.get(KEY)!, /u2/);

  await store.removeItem(KEY);
  assert.equal(startsInApp(page, () => store), false);
  assert.equal(store.getItem(KEY), null);
  assert.equal(device.size, 0);
});

test("a device that cannot store the sign-in still signs in", async (t) => {
  t.mock.method(console, "error", () => {});
  const store = createNativeSessionStore({}, { write: async () => { throw new Error("Keystore"); }, remove: async () => {} });
  await store.setItem(KEY, "{}");
  assert.equal(startsInApp(page, () => store), true);
});
