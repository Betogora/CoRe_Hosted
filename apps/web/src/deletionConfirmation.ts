import type { AccountProvider } from "#data/accountProviders.ts";

type StorageAccess = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Outcome = "confirmed" | "cancelled" | "failed";
interface Confirmation { userId: string; provider: AccountProvider; outcome?: Outcome }

/** Waits in this tab while the account confirms its deletion at the provider. */
const KEY = "core.accountDeletion";

function read(storage: StorageAccess): Confirmation | null {
  try {
    return JSON.parse(storage().getItem(KEY) ?? "null");
  } catch {
    return null;
  }
}

export function startDeletionConfirmation(storage: StorageAccess, confirmation: Pick<Confirmation, "userId" | "provider">) {
  storage().setItem(KEY, JSON.stringify(confirmation));
}

/**
 * Before the app reads the address: only a session the provider sent back confirms, coming back by the browser's back
 * button does not. An error would otherwise lead the still signed-in account to the login, so it leaves the address.
 */
export function noteDeletionReturn(storage: StorageAccess, { search, hash, pathname }: Pick<Location, "search" | "hash" | "pathname">, history: Pick<History, "state" | "replaceState">) {
  const started = read(storage);
  if (!started) return;
  const address = search + hash, failed = /[?&#]error(?:_code|_description)?=/.test(address);
  const outcome: Outcome = failed && !/[?&#]error=(?:access_denied|user_cancelled)/.test(address) ? "failed" : !failed && /[?&#]access_token=/.test(address) ? "confirmed" : "cancelled";
  storage().setItem(KEY, JSON.stringify({ ...started, outcome }));
  if (failed) history.replaceState(history.state, "", pathname);
}

/** How the confirmation started in this tab ended, once; null without one or when the page was never left for it. */
export function takeDeletionConfirmation(storage: StorageAccess, userId: string): { provider: AccountProvider; outcome: Outcome | "other-account" } | null {
  const started = read(storage);
  if (!started) return null;
  storage().removeItem(KEY);
  if (!started.outcome) return null;
  return { provider: started.provider, outcome: started.userId === userId ? started.outcome : "other-account" };
}
