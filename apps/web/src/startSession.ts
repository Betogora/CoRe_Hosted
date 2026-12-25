export interface AuthNotice {
  message: string;
  messageType: "status" | "alert";
  /** The account is signed in by a recovery link and has to set a new password first. */
  recovery?: boolean;
}

/** Where supabase-js keeps the session (`sb-<project>-auth-token`). */
export const STORED_SESSION_KEY = /^sb-.+-auth-token$/;
/** Parameters an e-mail link brings back to the app; auth-js reads them from the query or the fragment. */
export const AUTH_REDIRECT_PARAMETER = /[?&#](?:code|type|error|error_code|error_description|access_token)=/;

/** Whose data the device may open while the app loads; the app still checks the session. A sign-in link may bring another account. */
export function storedAccountId({ search, hash }: Pick<Location, "search" | "hash">, storage: () => Pick<Storage, "getItem">): string | null {
  if (AUTH_REDIRECT_PARAMETER.test(search + hash)) return null;
  try {
    const key = Object.keys(storage()).find((candidate) => STORED_SESSION_KEY.test(candidate));
    const id: unknown = key && JSON.parse(storage().getItem(key) ?? "null")?.user?.id;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/** Only a hint for what to load first: the app itself checks the session and sends a signed-out visitor to the login. */
export function startsInApp({ search, hash }: Pick<Location, "search" | "hash">, storage: () => Pick<Storage, "getItem">): boolean {
  if (AUTH_REDIRECT_PARAMETER.test(search + hash)) return true;
  try {
    return Object.keys(storage()).some((key) => STORED_SESSION_KEY.test(key));
  } catch {
    return false;
  }
}
