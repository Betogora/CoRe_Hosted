/** Accounts elsewhere that sign in to CoRe; the keys are Supabase's names. */
export const ACCOUNT_PROVIDER_NAMES = { google: "Google", apple: "Apple" } as const;
export type AccountProvider = keyof typeof ACCOUNT_PROVIDER_NAMES;

/** How the account signs in, as Supabase names it ("email" for a password). A session stored on this device may lack the field. */
export function accountSignInMethods(user: { app_metadata?: { providers?: unknown } } | null): unknown[] {
  const methods = user?.app_metadata?.providers;
  return Array.isArray(methods) ? methods : [];
}

/** The known providers among `names`, always in the same order. */
export function knownAccountProviders(names: readonly unknown[]): AccountProvider[] {
  return (Object.keys(ACCOUNT_PROVIDER_NAMES) as AccountProvider[]).filter((provider) => names.includes(provider));
}
