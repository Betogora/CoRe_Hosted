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
