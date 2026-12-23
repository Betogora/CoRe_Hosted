import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types.ts";

type AccountClient = SupabaseClient<Database>;

/**
 * Deletes the account for good: first its files, then everything else at once. Until the last step the account still
 * works, so an interrupted deletion is repeated from the start.
 * @public Until the settings call it.
 */
export async function deleteCloudAccount(client: AccountClient, email: string, password: string) {
  // The server only accepts a sign-in of the last minutes.
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  while (true) {
    const { data: files, error } = await client.rpc("list_stored_files");
    if (error) throw error;
    if (!files.length) break;
    for (const bucket of new Set(files.map((file) => file.bucket_id))) {
      const { data: removed, error: removeError } = await client.storage.from(bucket).remove(files.flatMap((file) => file.bucket_id === bucket ? [file.name] : []));
      if (removeError) throw removeError;
      if (!removed.length) throw new Error("Die Dateien des Kontos ließen sich nicht löschen.");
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
