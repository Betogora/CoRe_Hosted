import type { AccountProvider } from "#data/accountProviders.ts";
import { clearCloudAuthRedirectParams, formatCloudAuthError, readCloudAuthRedirectOutcome, resetCloudPassword, signInCloudAccount, signInWithMagicLink, signInWithProvider, signUpCloudAccount, updateCloudPassword } from "#data/cloudAuth.ts";
import type { AuthNotice } from "./startSession.ts";
import { getSupabaseBrowserClient } from "./supabaseClient.ts";

/** What the login shows next; null once the browser holds a session the app can start with. */
type LoginResult = Promise<AuthNotice | null>;

const failure = (error: unknown, fallback: string): AuthNotice => ({ message: formatCloudAuthError(error, fallback), messageType: "alert" });

/** An unused link in the address would otherwise decide how the app starts after a sign-in with the password. */
function dropAuthRedirect() {
  if (readCloudAuthRedirectOutcome().kind !== "none") clearCloudAuthRedirectParams();
}

/** The first profile write runs alongside the start; `onProfileFailure` reports it once the app is already open. */
export async function signIn({ email, password }: { email: string; password: string }, onProfileFailure: (notice: AuthNotice) => void): LoginResult {
  try {
    const { profileStored } = await signInCloudAccount(getSupabaseBrowserClient(), { email }, password);
    profileStored.catch((error: unknown) => onProfileFailure(failure(error, "Anmeldung fehlgeschlagen.")));
    dropAuthRedirect();
    return null;
  } catch (error) {
    return failure(error, "Anmeldung fehlgeschlagen.");
  }
}

export async function signUp({ displayName, email, password }: { displayName: string; email: string; password: string }): LoginResult {
  try {
    const profile = await signUpCloudAccount(getSupabaseBrowserClient(), { displayName, email }, password);
    if (profile.account?.status === "pending-email-confirmation") {
      return { message: "Fast fertig: Öffne den Link in deiner E-Mail und melde dich an.", messageType: "status" };
    }
    dropAuthRedirect();
    return null;
  } catch (error) {
    return failure(error, "Das Konto konnte nicht erstellt werden. Versuche es erneut.");
  }
}

export async function resetPassword({ email }: { email: string }): LoginResult {
  try {
    await resetCloudPassword(getSupabaseBrowserClient(), email);
    return { message: "Falls es zu dieser E-Mail ein Konto gibt, ist ein Link zum Zurücksetzen unterwegs.", messageType: "status" };
  } catch (error) {
    return failure(error, "Die E-Mail konnte nicht gesendet werden. Versuche es erneut.");
  }
}

export async function sendMagicLink({ email }: { email: string }): LoginResult {
  try {
    await signInWithMagicLink(getSupabaseBrowserClient(), email);
    return { message: "Falls es zu dieser E-Mail ein Konto gibt, ist ein Anmeldelink unterwegs.", messageType: "status" };
  } catch (error) {
    return failure(error, "Die E-Mail konnte nicht gesendet werden. Versuche es erneut.");
  }
}

/** Leaves CoRe for the provider; `StartGate` takes up the session or the error it brings back. */
export async function signInWith(provider: AccountProvider): LoginResult {
  try {
    await signInWithProvider(getSupabaseBrowserClient(), provider);
    return { message: "", messageType: "status" };
  } catch (error) {
    return failure(error, "Die Anmeldung hat nicht geklappt. Versuche es erneut.");
  }
}

export async function updatePassword({ password, passwordRepeat }: { password: string; passwordRepeat: string }): LoginResult {
  try {
    if (password !== passwordRepeat) throw new Error("Die Passwörter stimmen nicht überein.");
    await updateCloudPassword(getSupabaseBrowserClient(), password);
    dropAuthRedirect();
    return null;
  } catch (error) {
    return { ...failure(error, "Das Passwort konnte nicht gespeichert werden. Versuche es erneut."), recovery: true };
  }
}
