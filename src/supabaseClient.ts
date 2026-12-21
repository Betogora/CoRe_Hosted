import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types.ts";

// Each key on its own: the whole `import.meta.env` would inline every VITE_ variable, on Vercel even the commit message.
export function getSupabaseBrowserConfig() {
  const url = String(import.meta.env.VITE_SUPABASE_URL ?? "").trim();
  const publishableKey = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "").trim();

  return {
    url,
    publishableKey,
    configured: Boolean(url && publishableKey),
  };
}

export function createSupabaseBrowserClient(): SupabaseClient<Database> | null {
  const config = getSupabaseBrowserConfig();
  if (!config.configured) return null;

  return createClient<Database>(config.url, config.publishableKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    },
  });
}
