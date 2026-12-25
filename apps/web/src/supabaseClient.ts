import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import type { Database } from "#data/database.types.ts";
import { platform } from "./platform.ts";
import { getSupabaseBrowserConfig } from "./supabaseConfig.ts";

let browserClient: SupabaseClient<Database> | undefined;

/** One client for login and app: a second one would refresh the same stored session concurrently. */
export function getSupabaseBrowserClient(): SupabaseClient<Database> {
  if (!browserClient) {
    const { url, publishableKey } = getSupabaseBrowserConfig();
    browserClient = createClient<Database>(url, publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        // On the website supabase-js picks localStorage itself and falls back to memory where it is blocked or full.
        storage: import.meta.env.MODE === "app" ? platform.sessionStore() : undefined,
      },
      global: { headers: CORE_API_HEADERS },
    });
  }
  return browserClient;
}
