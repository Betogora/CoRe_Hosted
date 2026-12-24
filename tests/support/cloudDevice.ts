import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { Deck, NoteContent } from "#core/coreTypes.ts";
import { stableId } from "#core/ids.ts";
import { createWorkspaceSyncEngine } from "#data/authenticatedWorkspaceBoot.ts";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import type { Database } from "#data/database.types.ts";
import { createWorkspaceHydrationService } from "#data/workspaceHydrationService.ts";
import { isLocalSupabaseUrl } from "../../scripts/localE2EEnvironment.ts";
import { createTestDevice, openTestRepository } from "./localReplica.ts";
import { emptyAccount } from "./seedAccountState.ts";

function requiredEnvironment(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} fehlt für den lokalen Zwei-Geräte-Test.`);
  return value;
}

/** The two-device account, emptied, and its devices: each with its own database file, the app's repository and its sync. */
export async function openCloudAccount() {
  const [url, key] = [requiredEnvironment("VITE_SUPABASE_URL"), requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY")];
  if (!isLocalSupabaseUrl(url)) throw new Error("Der Zwei-Geräte-Test darf nur gegen lokales Supabase laufen.");
  const connect = async (request: typeof fetch = fetch): Promise<SupabaseClient<Database>> => {
    const client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: CORE_API_HEADERS, fetch: request } });
    const { error } = await client.auth.signInWithPassword({ email: requiredEnvironment("CORE_TWO_DEVICE_EMAIL"), password: requiredEnvironment("CORE_TWO_DEVICE_PASSWORD") });
    if (error) throw error;
    return client;
  };
  const client = await connect();
  const { data } = await client.auth.getUser();
  const userId = data.user!.id;
  await emptyAccount(client, userId);

  const openDevice = async (name: string) => {
    let next: { path: string; act(): void | Promise<void> } | null = null;
    const client = await connect(async (input, init) => {
      const response = await fetch(input, init);
      if (!next || (init?.method ?? "GET") === "GET" || !String(input instanceof Request ? input.url : input).includes(next.path)) return response;
      const { act } = next;
      next = null;
      await act();
      return response;
    });
    const repository = await openTestRepository({ userId, initialState: createCoreRepository().getState(), device: createTestDevice() });
    const engine = await createWorkspaceSyncEngine(client, userId, repository, null, { id: stableId(`${userId} ${name} ${Date.now()}`), label: name, userAgent: "CoRe-Test" });
    await engine.initialize();
    const hydration = createWorkspaceHydrationService({ client, repository, mediaStore: () => null });
    return {
      client,
      repository,
      engine,
      hydration,
      /** The cloud carries out the next write to this function or table, but its answer does not arrive. */
      loseNextAnswer(path: string) { next = { path, act() { throw new TypeError("Failed to fetch"); } }; },
      /** Something happens on this device after the next write to this function or table, before its answer arrives. */
      duringNextWrite(path: string, act: () => Promise<void>) { next = { path, act }; },
      /** Failed changes stay queued; a rejected one throws. */
      async sync() {
        const result = await engine.syncNow();
        await repository.flush();
        return result;
      },
      async graph(noteId: string) {
        const cards = (await this.cards()).filter((body) => body.note.id === noteId);
        if (!cards.length) throw new ContentNotLoaded(`Inhalt ${noteId} ist nicht geladen.`);
        return { note: cards[0].note, cards: cards.map((body) => body.card) };
      },
      /** Every card of the device with its content, bodies loaded as when a list opens them; one deleted elsewhere since has none. */
      async cards() {
        const ids = await repository.listCardIds(repository.getShellState().decks.map((deck: Deck) => deck.id));
        const bodies = [];
        for (let start = 0; start < ids.length; start += 50) bodies.push(...await hydration.openCards(ids.slice(start, start + 50)));
        return bodies.flatMap((body) => body ?? []).sort((left, right) => left.card.id.localeCompare(right.card.id));
      },
    };
  };
  return { userId, client, openDevice };
}

/** Deleted, or just changed by a sync that has not brought its body yet. */
export class ContentNotLoaded extends Error {}

export type CloudDevice = Awaited<ReturnType<Awaited<ReturnType<typeof openCloudAccount>>["openDevice"]>>;

export const withText = (content: NoteContent, fieldId: string, html: string): NoteContent => ({ ...content, fields: content.fields.map((field) => field.id === fieldId ? { ...field, html } : field) });
