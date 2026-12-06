import * as v from "valibot";
import { getCloudUser, normalizeEmail, nowIso, type CloudAuthUser, type ProfileFields, type UserClient } from "./cloudAuth.ts";
import type { CloudClient } from "./cloudQueries.ts";
import type { Tables } from "./database.types.ts";
import { withGlobalSchedulerPreferences } from "./deckSettings.ts";
import type { ProfilePatch } from "./profileIntegrity.ts";
import { normalizeUiPreferences } from "./uiPreferences.ts";

type ProfileRow = Tables<"profiles">;

interface ProfileQuery {
  eq(column: string, value: string): ProfileQuery;
  gt(column: string, value: string): ProfileQuery;
  maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ProfilesTable {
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
  if (!result.success) throw new Error("Cloud-Profildaten hatten ein ungültiges Format.");
  return result.output as ProfileRow;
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

export function createProfileRow<Fields extends ProfileFields>(profile: Fields | null | undefined, user: CloudAuthUser, timestamp = nowIso()) {
  const email = normalizeEmail(user?.email ?? profile?.email);

  return {
    id: user.id,
    email,
    display_name: String(profile?.displayName ?? "").trim() || email.split("@")[0] || "",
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
    displayName: validatedRow?.display_name ?? fallback?.displayName ?? email.split("@")[0] ?? "",
    timezone: validatedRow?.timezone ?? fallback?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Europe/Berlin",
    onboardingComplete: validatedRow?.onboarding_complete ?? fallback?.onboardingComplete ?? true,
    schedulerPreferences: validatedRow?.scheduler_preferences ?? fallback?.schedulerPreferences,
    uiPreferences: normalizeUiPreferences(validatedRow?.ui_preferences ?? fallback?.uiPreferences),
    account: accountFromUser(user ?? { id: validatedRow?.id, email, created_at: validatedRow?.created_at }, "signed-in", timestamp),
  });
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

export async function saveCloudProfile<User extends CloudAuthUser>(client: UserClient<User>, profile: ProfileFields, timestamp = nowIso()) {
  const user = await getCloudUser(client);
  if (!user) throw new Error("Bitte melde dich zuerst an.");

  const row = createProfileRow(profile, user, timestamp);
  const { data, error } = await (client.from("profiles") as ProfilesTable).upsert(row, { onConflict: "id" }).select("*").single();
  if (error) throw error;

  return createCloudProfile(data, user, profile, timestamp);
}
