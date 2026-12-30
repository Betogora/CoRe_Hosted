import * as v from "valibot";
import type { CloudClient } from "./cloudQueries.ts";
import { OUTDATED_APP_CODE } from "#core/coreApi.ts";
import type { AccountProvider } from "./accountProviders.ts";
import type { Tables } from "./database.types.ts";
import { withGlobalSchedulerPreferences } from "#core/deckSettings.ts";
import type { ProfilePatch } from "./profileIntegrity.ts";
import { normalizeUiPreferences } from "#core/uiPreferences.ts";
import { isOnline, host } from "#core/host.ts";

const SESSION_MISSING_CODES = new Set(["AuthSessionMissingError", "session_not_found"]);

type CloudAuthRedirectOutcome =
  | { kind: "none" }
  | { kind: "recovery" }
  /** A sign-in link whose session auth-js still has to take from the URL. */
  | { kind: "sign-in" }
  | { kind: "error"; code: string; message: string };

interface CloudAuthLocation {
  href?: string;
  hash?: string;
  search?: string;
}

interface CloudAuthHistory {
  state?: unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

type ProfileRow = Tables<"profiles">;

interface CloudAuthUser {
  id: string;
  email?: string | null;
  created_at?: string;
  user_metadata?: Record<string, unknown>;
}

interface ProfileFields {
  userId?: string;
  email?: string | null;
  displayName?: string;
  timezone?: string;
  onboardingComplete?: boolean;
  schedulerPreferences?: unknown;
  uiPreferences?: unknown;
  account?: { authProvider?: string; [field: string]: unknown };
}

interface AuthAnswer<Data> {
  data: Data | null;
  error: unknown;
}

/** `from` stays `unknown` for the same reason as in `CloudClient` (cloudQueries.ts). */
interface UserClient<User extends CloudAuthUser> {
  auth: {
    getUser(): PromiseLike<AuthAnswer<{ user: User | null }>>;
    getSession?(): PromiseLike<AuthAnswer<{ session: { user: User } | null }>>;
  };
  from(table: string): unknown;
}

interface AuthClient<Auth> {
  auth: Auth;
  from(table: string): unknown;
}

type RedirectOptions = { emailRedirectTo?: string };

interface ProfileQuery {
  eq(column: string, value: string): ProfileQuery;
  gt(column: string, value: string): ProfileQuery;
  maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
}

interface ProfilesTable {
  select(columns: string): ProfileQuery;
  upsert(row: object, options: { onConflict: string; ignoreDuplicates?: boolean }): PromiseLike<{ error: unknown }> & {
    select(columns: string): { single(): PromiseLike<{ data: unknown; error: unknown }> };
  };
}
const profileRowSchema = v.looseObject({
  id: v.string(),
  email: v.optional(v.string()),
  display_name: v.optional(v.string()),
  timezone: v.optional(v.string()),
  onboarding_complete: v.optional(v.boolean()),
  scheduler_preferences: v.optional(v.record(v.string(), v.unknown())),
  ui_preferences: v.optional(v.record(v.string(), v.unknown())),
  created_at: v.optional(v.string()),
  updated_at: v.optional(v.string()),
});

function validateProfileRow(input: unknown): ProfileRow {
  const result = v.safeParse(profileRowSchema, input);
  if (!result.success) throw new Error("Die Daten ließen sich nicht laden. Lade die Seite neu.", { cause: result.issues });
  return result.output as ProfileRow;
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeEmail(email: unknown) {
  return String(email ?? "").trim().toLowerCase();
}

/** The name chosen at the sign-up or sent by Google; Apple's relay address says nothing about its owner, so it gives none. */
function initialDisplayName(chosen: string | undefined, user: Partial<CloudAuthUser> | null | undefined, email: string) {
  const { display_name, full_name, name } = user?.user_metadata ?? {};
  for (const candidate of [chosen, display_name, full_name, name]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return email.endsWith("@privaterelay.appleid.com") ? "" : email.split("@")[0] ?? "";
}

function accountFromUser(user: Partial<CloudAuthUser> | null | undefined, status = "signed-in", timestamp = nowIso()) {
  return {
    status,
    authProvider: "supabase",
    userId: user?.id ?? null,
    createdAt: user?.created_at ?? timestamp,
    lastSignedInAt: timestamp,
  };
}

function isSessionMissing(error: any) {
  const message = String(error?.message ?? "").toLowerCase();
  return (
    SESSION_MISSING_CODES.has(error?.name) ||
    SESSION_MISSING_CODES.has(error?.code) ||
    message.includes("auth session missing") ||
    message.includes("session not found")
  );
}

export function formatCloudAuthError(error: any, fallback = "Das hat nicht geklappt. Versuche es erneut."): string {
  const code = String(error?.code ?? error?.status ?? error?.name ?? "").toLowerCase();
  const message = String(error?.message ?? "").toLowerCase();
  const causeCode = String(error?.cause?.code ?? error?.cause?.status ?? error?.cause?.name ?? "").toLowerCase();
  const causeMessage = String(error?.cause?.message ?? "").toLowerCase();
  const combined = `${code} ${message} ${causeCode} ${causeMessage}`;

  if (error?.code === OUTDATED_APP_CODE) return error.message;

  if (
    combined.includes("otp_expired") ||
    combined.includes("flow_state_expired") ||
    combined.includes("flow_state_not_found") ||
    combined.includes("invite_not_found") ||
    combined.includes("email link is invalid") ||
    combined.includes("link is invalid") ||
    combined.includes("link has expired")
  ) {
    return "Dieser Link ist abgelaufen oder wurde schon benutzt. Fordere einen neuen an.";
  }

  if (code === "access_denied" || code.startsWith("user_cancelled")) return "Die Anmeldung wurde abgebrochen.";
  if (combined.includes("provider_email_needs_verification")) return "Bestätige zuerst deine E-Mail-Adresse. Der Link liegt in deinem Postfach, vielleicht auch im Spam.";
  if (/oauth|provider_disabled|unsupported provider|external (?:code|provider)/.test(combined)) return "Die Anmeldung mit Google oder Apple hat nicht geklappt. Versuche es erneut.";

  if (
    combined.includes("session_expired") ||
    combined.includes("session expired") ||
    combined.includes("refresh_token_not_found") ||
    combined.includes("invalid refresh token")
  ) {
    return "Deine Anmeldung ist abgelaufen. Melde dich neu an.";
  }
  if (code === "user_not_found") return "Dieses Konto gibt es nicht mehr.";
  if (isSessionMissing(error) || isSessionMissing(error?.cause)) {
    return "Deine Anmeldung ist abgelaufen. Melde dich neu an.";
  }
  if (
    combined.includes("authretryablefetcherror") ||
    combined.includes("failed to fetch") ||
    combined.includes("fetch failed") ||
    combined.includes("networkerror") ||
    combined.includes("network request failed") ||
    combined.includes("err_network")
  ) {
    return "CoRe ist gerade nicht erreichbar. Prüfe deine Verbindung und versuche es erneut.";
  }
  if (combined.includes("sync_device_registration_failed")) {
    return "Dieses Gerät kann gerade nicht synchronisieren. Versuche es später erneut.";
  }
  if (code === "invalid_credentials" || message.includes("invalid login credentials")) return "E-Mail oder Passwort stimmt nicht.";
  if (combined.includes("over_email_send_rate_limit") || combined.includes("email rate limit") || (combined.includes("rate limit") && combined.includes("email"))) {
    return "Du hast gerade schon eine E-Mail angefordert. Warte kurz und versuche es dann erneut.";
  }
  if (combined.includes("email not confirmed") || combined.includes("not confirmed")) {
    return "Bestätige zuerst deine E-Mail-Adresse. Der Link liegt in deinem Postfach, vielleicht auch im Spam.";
  }
  if (combined.includes("user already registered") || combined.includes("already registered") || combined.includes("already exists")) {
    return "Mit dieser E-Mail gibt es wohl schon ein Konto. Melde dich an oder nutze „Passwort vergessen“.";
  }
  if ((combined.includes("signup") || combined.includes("signups")) && (combined.includes("disabled") || combined.includes("not allowed"))) {
    return "Zurzeit kannst du per E-Mail kein Konto erstellen.";
  }
  if (combined.includes("unable to validate email") || combined.includes("invalid email") || combined.includes("email address is invalid")) {
    return "Diese E-Mail-Adresse scheint nicht zu stimmen. Prüfe die Schreibweise.";
  }
  if (combined.includes("reauthentication_needed")) {
    return "Melde dich noch einmal an, bevor du das Passwort änderst.";
  }
  if (combined.includes("reauthentication_not_valid")) {
    return "Der Code stimmt nicht oder ist abgelaufen. Fordere einen neuen an.";
  }
  if (combined.includes("weak_password") || combined.includes("authweakpassworderror")) {
    if (combined.includes("pwned") || combined.includes("leak") || combined.includes("compromised")) {
      return "Dieses Passwort tauchte in einem Datenleck auf. Wähle ein anderes.";
    }
    return "Das Passwort braucht mindestens 8 Zeichen.";
  }
  if (message.includes("password")) return "Das Passwort braucht mindestens 8 Zeichen.";
  if (message.includes("email")) return `Problem mit der E-Mail: ${error.message}`;
  return error?.message || fallback;
}

export function createCloudAuthRedirectUrl(origin: string) {
  try {
    return new URL("/", origin).toString();
  } catch {
    return undefined;
  }
}

function getDefaultAuthRedirectTo() {
  return host.location?.origin ? createCloudAuthRedirectUrl(host.location.origin) : undefined;
}

export function createProfileRow<Fields extends ProfileFields>(profile: Fields | null | undefined, user: CloudAuthUser, timestamp = nowIso()) {
  const email = normalizeEmail(user?.email ?? profile?.email);

  return {
    id: user.id,
    email,
    display_name: initialDisplayName(profile?.displayName, user, email),
    timezone: profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Europe/Berlin",
    onboarding_complete: Boolean(profile?.onboardingComplete ?? true),
    scheduler_preferences: withGlobalSchedulerPreferences(profile ?? {}).schedulerPreferences,
    ui_preferences: { ...normalizeUiPreferences(profile?.uiPreferences) },
    updated_at: timestamp,
  };
}

/** Only the patched columns; both preference objects carry only their patched top-level keys. */
export function createProfilePatchRow(patch: ProfilePatch) {
  return {
    ...(patch.displayName === undefined ? {} : { display_name: patch.displayName }),
    ...(patch.timezone === undefined ? {} : { timezone: patch.timezone }),
    ...(patch.onboardingComplete === undefined ? {} : { onboarding_complete: patch.onboardingComplete }),
    ...(patch.schedulerPreferences ? { scheduler_preferences: patch.schedulerPreferences } : {}),
    ...(patch.uiPreferences ? { ui_preferences: patch.uiPreferences } : {}),
  };
}

/** The account profile when its row changed after `since` (whenever `since` is null); null when unchanged. */
export async function loadCloudProfileChange(client: CloudClient, userId: string, since: string | null) {
  const query = (client.from("profiles") as ProfilesTable).select("*").eq("id", userId);
  const { data, error } = await (since ? query.gt("updated_at", since) : query).maybeSingle();
  if (error) throw error;
  if (data == null) return null;
  const row = validateProfileRow(data);
  return { updatedAt: row.updated_at ?? null, profile: createCloudProfile(row, { id: userId, email: row.email ?? null }) };
}

export function createCloudProfile<Fields extends ProfileFields>(row: unknown, user: CloudAuthUser | null | undefined, fallback: Fields | ProfileFields = {}, timestamp = nowIso()) {
  const validatedRow = row == null ? null : validateProfileRow(row);
  const email = normalizeEmail(validatedRow?.email ?? user?.email ?? fallback?.email);

  return withGlobalSchedulerPreferences({
    userId: user?.id ?? validatedRow?.id ?? fallback?.userId ?? "local-user",
    email,
    displayName: validatedRow?.display_name ?? initialDisplayName(fallback?.displayName, user, email),
    timezone: validatedRow?.timezone ?? fallback?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Europe/Berlin",
    onboardingComplete: validatedRow?.onboarding_complete ?? fallback?.onboardingComplete ?? true,
    schedulerPreferences: validatedRow?.scheduler_preferences ?? fallback?.schedulerPreferences,
    uiPreferences: normalizeUiPreferences(validatedRow?.ui_preferences ?? fallback?.uiPreferences),
    account: accountFromUser(user ?? { id: validatedRow?.id, email, created_at: validatedRow?.created_at }, "signed-in", timestamp),
  });
}

function isConnectivityFailure(error: any) {
  const combined = `${String(error?.code ?? "")} ${String(error?.message ?? "")} ${String(error?.cause?.message ?? "")}`.toLowerCase();
  return combined.includes("failed to fetch")
    || combined.includes("fetch failed")
    || combined.includes("networkerror")
    || combined.includes("network request failed")
    || combined.includes("offline");
}

export function createPendingCloudProfile<Fields extends ProfileFields>(profile: Fields | null | undefined, user: CloudAuthUser | null | undefined, timestamp = nowIso()) {
  const email = normalizeEmail(user?.email ?? profile?.email);

  return withGlobalSchedulerPreferences({
    userId: user?.id ?? profile?.userId ?? "local-user",
    email,
    displayName: profile?.displayName || email.split("@")[0] || "",
    timezone: profile?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Europe/Berlin",
    onboardingComplete: Boolean(profile?.onboardingComplete),
    schedulerPreferences: profile?.schedulerPreferences,
    uiPreferences: normalizeUiPreferences(profile?.uiPreferences),
    account: accountFromUser(user, "pending-email-confirmation", timestamp),
  });
}

export function markCloudSignedOut<Fields extends ProfileFields>(profile: Fields, timestamp = nowIso()) {
  return {
    ...profile,
    account: {
      ...(profile?.account ?? {}),
      status: "signed-out",
      authProvider: profile?.account?.authProvider ?? "supabase",
      signedOutAt: timestamp,
    },
  };
}

async function assertCloudClient(client: { auth?: unknown; from?: unknown } | null | undefined) {
  if (!client?.auth || !client?.from) {
    throw new Error("Die Anmeldung ist hier noch nicht eingerichtet.");
  }
}

async function getCurrentUser<User extends CloudAuthUser>(client: UserClient<User>) {
  await assertCloudClient(client);
  const { data, error } = await client.auth.getUser();
  if (error && !isSessionMissing(error)) throw error;
  return data?.user ?? null;
}

/**
 * The user of the session auth-js keeps in its storage, read without refreshing the token; null without a readable one.
 * An expired token cannot be refreshed without a network, and auth-js retries for up to 30 s before it gives up.
 */
export async function readStoredSessionUser<User extends CloudAuthUser>(client: UserClient<User>): Promise<User | null> {
  const storageKey: unknown = Reflect.get(client.auth, "storageKey");
  const storage: unknown = Reflect.get(client.auth, "storage");
  if (typeof storageKey !== "string" || !storage || typeof Reflect.get(storage, "getItem") !== "function") return null;
  try {
    const stored: unknown = await Reflect.apply(Reflect.get(storage, "getItem"), storage, [storageKey]);
    const session: unknown = typeof stored === "string" ? JSON.parse(stored) : stored;
    const user: unknown = session && typeof session === "object" ? Reflect.get(session, "user") : null;
    return user && typeof user === "object" && typeof Reflect.get(user, "id") === "string" ? user as User : null;
  } catch {
    return null;
  }
}

export async function getPersistedCloudUser<User extends CloudAuthUser>(client: UserClient<User>) {
  await assertCloudClient(client);
  if (typeof client?.auth?.getSession !== "function") return null;
  const { data, error } = await client.auth.getSession();
  if (error && isConnectivityFailure(error)) return readStoredSessionUser(client);
  if (error && !isSessionMissing(error)) throw error;
  return data?.session?.user ?? null;
}

export async function getCloudWorkspaceUser<User extends CloudAuthUser>(
  client: UserClient<User>,
  online = isOnline(),
) {
  if (!online) return (await readStoredSessionUser(client)) ?? getPersistedCloudUser(client);
  try {
    return await getCurrentUser(client);
  } catch (error) {
    if (!isConnectivityFailure(error) || typeof client?.auth?.getSession !== "function") throw error;
    return getPersistedCloudUser(client);
  }
}

export async function saveCloudProfile<User extends CloudAuthUser>(client: UserClient<User>, profile: ProfileFields, timestamp = nowIso()) {
  const user = await getCurrentUser(client);
  if (!user) throw new Error("Bitte melde dich zuerst an.");

  const row = createProfileRow(profile, user, timestamp);
  const { data, error } = await (client.from("profiles") as ProfilesTable).upsert(row, { onConflict: "id" }).select("*").single();
  if (error) throw error;

  return createCloudProfile(data, user, profile, timestamp);
}

export async function signUpCloudAccount<User extends CloudAuthUser>(
  client: UserClient<User> & AuthClient<{
    signUp(credentials: { email: string; password: string; options: RedirectOptions & { data: Record<string, unknown> } }): PromiseLike<AuthAnswer<{ user: User | null; session: unknown }>>;
  }>,
  profile: ProfileFields,
  password: string,
  timestamp = nowIso(),
  redirectTo = getDefaultAuthRedirectTo(),
) {
  await assertCloudClient(client);
  const email = normalizeEmail(profile?.email);
  if (!email || !email.includes("@")) throw new Error("Eine gültige E-Mail-Adresse ist erforderlich.");
  if (String(password ?? "").length < 8) throw new Error("Das Passwort braucht mindestens 8 Zeichen.");

  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      ...(redirectTo ? { emailRedirectTo: redirectTo } : {}),
      data: {
        display_name: profile?.displayName ?? "",
      },
    },
  });
  if (error) throw error;
  if (!data?.session) return createPendingCloudProfile(profile, data?.user, timestamp);

  return saveCloudProfile(client, createCloudProfile(null, data.user, profile, timestamp), timestamp);
}

/**
 * Resolves with the stored session; the first profile write may run alongside the app's start, because a later profile
 * patch inserts a missing row itself.
 */
export async function signInCloudAccount<User extends CloudAuthUser>(
  client: AuthClient<{ signInWithPassword(credentials: { email: string; password: string }): PromiseLike<{ data: { user: User | null }; error: unknown }> }>,
  profile: ProfileFields,
  password: string,
  timestamp = nowIso(),
) {
  await assertCloudClient(client);
  const email = normalizeEmail(profile?.email);
  if (!email || !email.includes("@")) throw new Error("Eine gültige E-Mail-Adresse ist erforderlich.");

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.user) throw new Error("Anmeldung konnte nicht bestätigt werden.");

  return { profileStored: storeInitialProfile(client, data.user, profile, timestamp) };
}

/** Creates the profile of an account that has none yet; an existing one stays. */
export async function storeInitialProfile(client: { from(table: string): unknown }, user: CloudAuthUser, profile: ProfileFields = {}, timestamp = nowIso()) {
  const { error } = await (client.from("profiles") as ProfilesTable).upsert(
    createProfileRow(createCloudProfile(null, user, profile, timestamp), user, timestamp),
    { onConflict: "id", ignoreDuplicates: true },
  );
  if (error) throw error;
}

/** Leaves the page for the provider, which sends the browser back with the session or an error in the address. */
export async function signInWithProvider(
  client: AuthClient<{ signInWithOAuth(credentials: { provider: AccountProvider; options: { redirectTo?: string; queryParams?: Record<string, string> } }): PromiseLike<{ error: unknown }> }>,
  provider: AccountProvider,
  { email = "", redirectTo = getDefaultAuthRedirectTo() }: { email?: string; redirectTo?: string } = {},
) {
  await assertCloudClient(client);
  const { error } = await client.auth.signInWithOAuth({
    provider,
    options: {
      ...(redirectTo ? { redirectTo } : {}),
      // Google would otherwise take the account last used in this browser without asking.
      ...(provider === "google" ? { queryParams: { prompt: "select_account", ...(email ? { login_hint: email } : {}) } } : {}),
    },
  });
  if (error) throw error;
}

export async function signInWithMagicLink(
  client: AuthClient<{ signInWithOtp(credentials: { email: string; options: RedirectOptions & { shouldCreateUser: boolean } }): PromiseLike<{ error: unknown }> }>,
  email: string,
  redirectTo = getDefaultAuthRedirectTo(),
) {
  await assertCloudClient(client);
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !normalizedEmail.includes("@")) throw new Error("Eine gültige E-Mail-Adresse ist erforderlich.");

  const { error } = await client.auth.signInWithOtp({
    email: normalizedEmail,
    options: {
      ...(redirectTo ? { emailRedirectTo: redirectTo } : {}),
      shouldCreateUser: false,
    },
  });
  if (error) throw error;

  return { email: normalizedEmail };
}

export async function signOutCloudAccount<Fields extends ProfileFields>(client: AuthClient<{ signOut(): PromiseLike<{ error: unknown }> }>, profile: Fields, timestamp = nowIso()) {
  await assertCloudClient(client);
  const { error } = await client.auth.signOut();
  if (error) throw error;

  return markCloudSignedOut(profile, timestamp);
}

export async function resetCloudPassword(
  client: AuthClient<{ resetPasswordForEmail(email: string, options?: { redirectTo: string }): PromiseLike<{ error: unknown }> }>,
  email: string,
  redirectTo = getDefaultAuthRedirectTo(),
) {
  await assertCloudClient(client);
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail || !normalizedEmail.includes("@")) throw new Error("Eine gültige E-Mail-Adresse ist erforderlich.");

  const { error } = await client.auth.resetPasswordForEmail(normalizedEmail, redirectTo ? { redirectTo } : undefined);
  if (error) throw error;
  return { email: normalizedEmail };
}

export async function updateCloudPassword<User extends CloudAuthUser>(
  client: AuthClient<{ updateUser(attributes: { password: string }): PromiseLike<AuthAnswer<{ user: User | null }>> }>,
  password: string,
) {
  await assertCloudClient(client);
  if (String(password ?? "").length < 8) throw new Error("Das Passwort braucht mindestens 8 Zeichen.");

  const { data, error } = await client.auth.updateUser({ password });
  if (error) throw error;

  return data?.user ?? null;
}

function authRedirectParameters(location: CloudAuthLocation) {
  const search = new URLSearchParams(String(location.search ?? "").replace(/^\?/, ""));
  const hash = new URLSearchParams(String(location.hash ?? "").replace(/^#/, ""));
  return {
    get(name: string) {
      return search.get(name) ?? hash.get(name);
    },
  };
}

export function readCloudAuthRedirectOutcome(location: CloudAuthLocation | null = host.location ?? null): CloudAuthRedirectOutcome {
  if (!location) return { kind: "none" };
  const parameters = authRedirectParameters(location);
  const code = parameters.get("error_code") ?? parameters.get("error") ?? "";
  const description = parameters.get("error_description") ?? "";
  if (code || description) {
    return {
      kind: "error",
      code: code || "auth_redirect_error",
      message: formatCloudAuthError({ code, message: description }, "Der Anmeldelink hat nicht funktioniert. Fordere einen neuen an."),
    };
  }

  const type = parameters.get("type")?.toLowerCase();
  if (type === "recovery" || type === "password_recovery") return { kind: "recovery" };
  if (parameters.get("access_token") || parameters.get("code")) return { kind: "sign-in" };
  return { kind: "none" };
}

export function clearCloudAuthRedirectParams(
  location: CloudAuthLocation | null = host.location ?? null,
  history: CloudAuthHistory | null = host.history ?? null,
) {
  if (!location?.href || !history?.replaceState) return undefined;
  const url = new URL(location.href);
  url.hash = "";
  for (const name of ["code", "type", "error", "error_code", "error_description"]) url.searchParams.delete(name);
  const cleanUrl = `${url.pathname}${url.search}`;
  history.replaceState(history.state, "", cleanUrl);
  return cleanUrl;
}
