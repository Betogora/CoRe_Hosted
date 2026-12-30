import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "#data/database.types.ts";

/**
 * Prepares the end of the access Apple granted CoRe, with the token of the sign-in just made; the account's deletion
 * discards that session. The returned call answers false when the account owner has to remove CoRe at Apple.
 */
export async function prepareAppleRevocation(client: SupabaseClient<Database>, fetchImpl: typeof fetch = fetch): Promise<() => Promise<boolean>> {
  const { data: { session } } = await client.auth.getSession();
  const token = session?.provider_refresh_token || session?.provider_token;
  return async () => {
    if (!session || !token) return false;
    try {
      const response = await fetchImpl("/api/auth/apple-revoke", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ token, type: session.provider_refresh_token ? "refresh_token" : "access_token" }),
      });
      return response.ok && (await response.json()).revoked === true;
    } catch {
      return false;
    }
  };
}
