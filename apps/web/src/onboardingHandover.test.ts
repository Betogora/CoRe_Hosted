import assert from "node:assert/strict";
import test from "node:test";
import { clearOnboardingHandover, markOnboardingSeen, onboardingSeen, readOnboardingHandover, storeOnboardingHandover } from "./onboardingHandover.ts";

function memoryStorage() {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  return { values, access: () => storage };
}
const NOW = Date.parse("2026-12-30T12:00:00Z"), DAY = 86_400_000;
const account = { email: "lena@uni.de", created_at: "2026-12-30T12:00:02Z" };
const blocked = () => { throw new Error("SecurityError"); };

test("the choices from the onboarding reach only the account they were made for, once", () => {
  const { access } = memoryStorage();
  storeOnboardingHandover(access, { email: " Lena@Uni.de ", name: "Lena", plan: "plus", start: "anki" }, NOW);
  assert.equal(readOnboardingHandover(access, { ...account, email: "anders@uni.de" }, NOW), null);
  assert.equal(readOnboardingHandover(access, null, NOW), null);
  assert.deepEqual(readOnboardingHandover(access, account, NOW + DAY), { email: "lena@uni.de", name: "Lena", plan: "plus", start: "anki" });
  clearOnboardingHandover(access);
  assert.equal(readOnboardingHandover(access, account, NOW), null);
});

test("an account that already existed, or a confirmation weeks later, keeps its plan", () => {
  const { access } = memoryStorage();
  storeOnboardingHandover(access, { email: "lena@uni.de", name: "Lena", plan: "plus", start: "neu" }, NOW);
  assert.equal(readOnboardingHandover(access, { ...account, created_at: "2026-10-01T08:00:00Z" }, NOW), null);
  assert.equal(readOnboardingHandover(access, { email: "lena@uni.de" }, NOW), null);
  assert.equal(readOnboardingHandover(access, account, NOW + 8 * DAY), null);
});

test("unknown plans, unknown starts and broken values are ignored", () => {
  const { access, values } = memoryStorage();
  storeOnboardingHandover(access, { email: "lena@uni.de", name: "Lena", plan: "plus", start: "neu" }, NOW);
  const [key] = values.keys();
  for (const broken of [`{"email":"lena@uni.de","plan":"gold","start":"neu","at":${NOW}}`, `{"email":"lena@uni.de","plan":"plus","start":"weg","at":${NOW}}`, '{"email":"lena@uni.de","plan":"plus","start":"neu"}', "kaputt", "null"]) {
    values.set(key, broken);
    assert.equal(readOnboardingHandover(access, account, NOW), null, broken);
  }
});

test("the onboarding shows once, and never where the browser cannot remember it", () => {
  const { access } = memoryStorage();
  assert.equal(onboardingSeen(access), false);
  markOnboardingSeen(access);
  assert.equal(onboardingSeen(access), true);
  assert.equal(onboardingSeen(blocked), true);
  assert.doesNotThrow(() => { markOnboardingSeen(blocked); clearOnboardingHandover(blocked); });
});
