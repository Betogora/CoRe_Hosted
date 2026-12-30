import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types.ts";

type AccountClient = SupabaseClient<Database>;

export interface AccountSize { decks: number; cards: number; reviews: number; media: number }

/** What a deletion removes, as the cloud counts it. */
export async function loadAccountSize(client: AccountClient): Promise<AccountSize> {
  const count = async (request: PromiseLike<{ count: number | null; error: unknown }>) => {
    const { count: rows, error } = await request;
    if (error) throw error;
    return rows ?? 0;
  };
  const [decks, cards, reviews, media] = await Promise.all([
    count(client.from("decks").select("*", { count: "exact", head: true }).is("deleted_at", null)),
    count(client.from("cards").select("*", { count: "exact", head: true }).is("deleted_at", null)),
    count(client.from("review_events").select("*", { count: "exact", head: true })),
    count(client.from("media_files").select("*", { count: "exact", head: true })),
  ]);
  return { decks, cards, reviews, media };
}

export async function checkAccountPassword(client: AccountClient, email: string, password: string): Promise<boolean> {
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error && error.code !== "invalid_credentials") throw error;
  return !error;
}

/** What shows that the account owner asks for the deletion: the password, or a sign-in at a provider just made as this account. */
export type DeletionProof = { password: string } | { userId: string };

/** The server's answers: the last sign-in is too long ago; the account still has files. */
export const CONFIRMATION_EXPIRED_CODE = "42501";
const FILES_LEFT_CODE = "55006";

/**
 * Deletes the account for good: first its files, then everything else at once. Until the last step the account still
 * works, so an interrupted deletion is repeated from the start.
 */
export async function deleteCloudAccount(client: AccountClient, email: string, proof: DeletionProof) {
  const { data: { session } } = await client.auth.getSession();
  // The answer of an earlier attempt may have been lost after it had deleted the account.
  const alreadyDeleted = async () => session !== null && !await cloudAccountExists(client, session.user.id);
  const finish = async () => { await client.auth.signOut({ scope: "local" }); };
  if ("password" in proof) {
    if (!await checkAccountPassword(client, email, proof.password)) {
      if (await alreadyDeleted()) return finish();
      throw new Error("Das Passwort stimmt nicht.");
    }
  } else if (session?.user.id !== proof.userId) {
    // Tabs share the session; another one may have signed in a different account meanwhile.
    throw new Error("Inzwischen ist ein anderes Konto angemeldet. Lade die Seite neu.");
  }
  while (true) {
    // Asked before any file goes: a confirmation too old must not cost the account its files.
    const { error: refused } = await client.rpc("delete_own_account");
    if (!refused) return finish();
    if (refused.code === CONFIRMATION_EXPIRED_CODE) {
      if (await alreadyDeleted()) return finish();
      throw Object.assign(new Error("Die Bestätigung ist abgelaufen. Bestätige noch einmal, dass es dein Konto ist."), { code: refused.code });
    }
    if (refused.code !== FILES_LEFT_CODE) throw refused;
    const { data: files, error } = await client.rpc("list_stored_files");
    if (error) throw error;
    if (!files.length) throw refused;
    for (const bucket of new Set(files.map((file) => file.bucket_id))) {
      const { data: removed, error: removeError } = await client.storage.from(bucket).remove(files.flatMap((file) => file.bucket_id === bucket ? [file.name] : []));
      if (removeError) throw removeError;
      if (!removed.length) throw new Error("Dein Konto konnte nicht gelöscht werden. Versuche es erneut.");
    }
  }
}

/** False only when the cloud says so; without an answer the copy on this device stays. */
export async function cloudAccountExists(client: AccountClient, userId: string): Promise<boolean> {
  const { data, error } = await client.rpc("account_exists", { p_user_id: userId });
  return Boolean(error) || data !== false;
}
