import assert from "node:assert/strict";
import test from "node:test";
import { deleteCloudAccount } from "./accountDeletion.ts";

type Client = Parameters<typeof deleteCloudAccount>[0];

/** A cloud with `files` left; `refusal` is what the server answers instead of deleting. */
function cloud({ files = 0, sessionUser = "a", refusal = null, exists = true }: { files?: number; sessionUser?: string; refusal?: string | null; exists?: boolean } = {}) {
  const calls: string[] = [];
  let left = files;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: sessionUser } } } }),
      signInWithPassword: async ({ password }: { password: string }) => ({ error: password === "richtig" ? null : { code: "invalid_credentials" } }),
      signOut: async () => { calls.push("signOut"); },
    },
    storage: { from: () => ({ remove: async (names: string[]) => { calls.push(`remove:${names.length}`); left -= names.length; return { data: names, error: null }; } }) },
    rpc: async (name: string) => {
      if (name === "account_exists") return { data: exists, error: null };
      if (name === "list_stored_files") return { data: Array.from({ length: Math.min(left, 2) }, (_, index) => ({ bucket_id: "core-media", name: `a/${index}` })), error: null };
      const code = refusal ?? (left ? "55006" : null);
      calls.push(code ?? "deleted");
      return { data: null, error: code ? { code } : null };
    },
  } as unknown as Client;
  return { client, calls };
}

test("the account goes after its last file, with the password as after a new sign-in", async () => {
  for (const proof of [{ password: "richtig" }, { userId: "a" }]) {
    const { client, calls } = cloud({ files: 3 });
    await deleteCloudAccount(client, "a@core.test", proof);
    assert.deepEqual(calls, ["55006", "remove:2", "55006", "remove:1", "deleted", "signOut"]);
  }
});

test("a confirmation that is too old keeps the files, and a session of another account deletes nothing", async () => {
  const expired = cloud({ files: 3, refusal: "42501" });
  await assert.rejects(deleteCloudAccount(expired.client, "a@core.test", { userId: "a" }), { code: "42501", message: /abgelaufen/ });
  assert.deepEqual(expired.calls, ["42501"]);

  const otherTab = cloud({ files: 3, sessionUser: "b" });
  await assert.rejects(deleteCloudAccount(otherTab.client, "a@core.test", { userId: "a" }), /anderes Konto/);
  assert.deepEqual(otherTab.calls, []);
});

test("an account an earlier attempt already deleted counts as deleted", async () => {
  for (const proof of [{ password: "falsch" }, { userId: "a" }]) {
    const { client, calls } = cloud({ refusal: "42501", exists: false });
    await deleteCloudAccount(client, "a@core.test", proof);
    assert.equal(calls.at(-1), "signOut");
  }
  await assert.rejects(deleteCloudAccount(cloud().client, "a@core.test", { password: "falsch" }), /Passwort stimmt nicht/);
});
