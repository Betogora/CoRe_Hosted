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

/**
 * Deletes the account for good: first its files, then everything else at once. Until the last step the account still
 * works, so an interrupted deletion is repeated from the start.
 */
export async function deleteCloudAccount(client: AccountClient, email: string, password: string) {
  const { data: { session } } = await client.auth.getSession();
  // The server only accepts a sign-in of the last minutes.
  if (!await checkAccountPassword(client, email, password)) {
    // The answer of an earlier attempt may have been lost after it had deleted the account.
    if (!session || await cloudAccountExists(client, session.user.id)) throw new Error("Das Passwort stimmt nicht.");
    await client.auth.signOut({ scope: "local" });
    return;
  }
  while (true) {
    const { data: files, error } = await client.rpc("list_stored_files");
    if (error) throw error;
    if (!files.length) break;
    for (const bucket of new Set(files.map((file) => file.bucket_id))) {
      const { data: removed, error: removeError } = await client.storage.from(bucket).remove(files.flatMap((file) => file.bucket_id === bucket ? [file.name] : []));
      if (removeError) throw removeError;
      if (!removed.length) throw new Error("Dein Konto konnte nicht gelöscht werden. Versuche es erneut.");
    }
  }
  const { error } = await client.rpc("delete_own_account");
  if (error) throw error;
  await client.auth.signOut({ scope: "local" });
}

/** False only when the cloud says so; without an answer the copy on this device stays. */
export async function cloudAccountExists(client: AccountClient, userId: string): Promise<boolean> {
  const { data, error } = await client.rpc("account_exists", { p_user_id: userId });
  return Boolean(error) || data !== false;
}
