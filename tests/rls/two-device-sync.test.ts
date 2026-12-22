import assert from "node:assert/strict";
import test from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { listAccountSyncConflicts } from "../../src/cloudRepository.ts";
import { createCoreRepository } from "../../src/coreRepository.ts";
import { createBasicNote, createCoreDeck, planNoteContentChange } from "../../src/coreModel.ts";
import { stableId } from "../../src/ids.ts";
import { answerVariant } from "../../src/reviewService.ts";
import { createAccountSyncEngine } from "../../src/syncEngine.ts";
import { SYNC_MUTATION_TYPES } from "../../src/syncMutationPlanner.ts";
import type { Card, Deck, Note, ReviewEvent } from "../../src/coreTypes.ts";
import { isLocalSupabaseUrl } from "../../scripts/localE2EEnvironment.ts";
import { seedAccountState } from "../support/seedAccountState.ts";

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} fehlt für den lokalen Zwei-Geräte-Test.`);
  return value;
}

async function createAuthenticatedClient(url: string, key: string, email: string, password: string): Promise<SupabaseClient> {
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user || !data.session) throw error ?? new Error(`Testaccount ${email} konnte nicht angemeldet werden.`);
  return client;
}

/** `entity` in a queued mutation stands for the device's replica value the sync reads when it sends the change. */
function createDevice(client: SupabaseClient, userId: string, id: string, isOnline?: () => boolean) {
  const rows = new Map<string, any>();
  const values = new Map<string, unknown>();
  const outbox = {
    enqueue(input: any) { const mutation = { userId, deviceId: id, table: null, entityId: null, baseRevision: null, payload: {}, createdAt: new Date().toISOString(), flushedAt: null, retryCount: 0, ...input }; rows.set(mutation.id, mutation); return mutation; },
    listPending: () => [...rows.values()].filter((row) => !row.flushedAt),
    markFlushed(ids: string[], flushedAt: string) { ids.forEach((key) => { const row = rows.get(key); if (row) rows.set(key, { ...row, flushedAt }); }); },
    markFailed(ids: string[], error: unknown) { ids.forEach((key) => { const row = rows.get(key); if (row) rows.set(key, { ...row, retryCount: row.retryCount + 1, lastError: String((error as Error)?.message ?? error) }); }); },
    remove(ids: string[]) { ids.forEach((key) => rows.delete(key)); },
    count: () => [...rows.values()].filter((row) => !row.flushedAt).length,
    readEntities: async (mutations: Array<{ id: string }>) => new Map(mutations.flatMap((mutation) => values.has(mutation.id) ? [[mutation.id, values.get(mutation.id)]] : [])),
    confirmRevisions() {},
  };
  const engine = createAccountSyncEngine(client, {
    userId,
    outbox,
    device: { id, label: id, userAgent: "CoRe Zwei-Geräte-Test" },
    isOnline,
  });
  return Object.assign(engine, {
    queue({ entity, ...input }: any) {
      if (entity !== undefined) values.set(input.id, entity);
      outbox.enqueue({ entityId: input.payload?.event?.id ?? null, ...input });
      engine.requestSync();
    },
  });
}

async function seedDeckWithNote(client: SupabaseClient, deviceId: string, name: string, front: string, back: string) {
  const { note, cards } = createBasicNote("pending", front, back);
  const deck = createCoreDeck({ name, source: "manual" });
  const card = { ...cards[0], deckId: deck.id };
  const seeded = await seedAccountState(client, { ...createCoreRepository().getState(), decks: [{ ...deck, cards: [card] }], notes: [note] }, deviceId);
  return {
    deck: seeded.decks[0] as Deck,
    note: seeded.notes[0] as Note,
    card: seeded.decks[0].cards[0] as Card,
  };
}

function reviewMutation(userId: string, deck: Deck, card: Card, answeredAt: string, id: string) {
  const result = answerVariant({ ...deck, cards: [card], reviewEvents: [] }, card.id, null, "good", { now: answeredAt, responseTimeMs: 1200 });
  const event: ReviewEvent = { ...result.event, id, userId, flags: { fixture: "two-device" } };
  return {
    id: `review-${id}`,
    type: SYNC_MUTATION_TYPES.reviewAtomic,
    payload: {
      event,
      card: { id: card.id, study: result.updatedCard.study, updatedAt: answeredAt },
      variant: null,
    },
  };
}

async function readDeckRow(client: SupabaseClient, userId: string, deckId: string) {
  const { data, error } = await client.from("decks").select("id,name,revision,deleted_at").eq("user_id", userId).eq("id", deckId).single();
  if (error) throw error;
  return data;
}

test("zwei Geräte schützen Entity-Revisionen, Offline-Reviews und Soft-Deletes", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  const email = requiredEnvironment("CORE_TWO_DEVICE_EMAIL");
  const password = requiredEnvironment("CORE_TWO_DEVICE_PASSWORD");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Zwei-Geräte-Test darf nur gegen lokales Supabase laufen.");

  const clientA = await createAuthenticatedClient(url, key, email, password);
  const clientB = await createAuthenticatedClient(url, key, email, password);
  const { data: userData } = await clientA.auth.getUser();
  assert.ok(userData.user);
  const userId = userData.user.id;
  const engineA = createDevice(clientA, userId, stableId("device_two_a"));
  const engineB = createDevice(clientB, userId, stableId("device_two_b"));
  const { error: staleConflictError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(staleConflictError);

  const { deck: seededDeck, card } = await seedDeckWithNote(clientA, stableId("device_two_a"), "Zwei-Geräte-Ausgang", "Welche Änderung wird synchronisiert?", "Das Review.");
  const deck = seededDeck;

  engineB.queue({
    id: `content-b-${deck.id}`,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: deck.id,
    table: "decks", baseRevision: seededDeck.revision, entity: { ...seededDeck, name: "Neuer Inhalt von Gerät B" }, payload: {},
  });
  await engineB.flush({ force: true });
  assert.equal(engineB.pendingCount(), 0);

  engineA.queue({
    id: `stale-a-${deck.id}`,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: deck.id,
    table: "decks", baseRevision: seededDeck.revision, entity: { ...seededDeck, name: "Veralteter Inhalt von Gerät A" }, payload: {},
  });
  const staleFlush = await engineA.flush({ force: true });
  assert.ok(staleFlush.conflicts.length > 0);
  assert.equal((await readDeckRow(clientA, userId, deck.id)).name, "Neuer Inhalt von Gerät B");
  const deckConflict = (await listAccountSyncConflicts(clientA)).find((conflict: { entityId?: string }) => conflict.entityId === deck.id);
  assert.ok(deckConflict);
  const resolved = await engineA.resolveConflicts([deckConflict.id], { action: "keep-remote" });
  assert.equal(resolved.resolved[0].status, "resolved");

  let online = false;
  const offlineEngine = createDevice(clientA, userId, stableId("device_two_offline"), () => online);
  const review = reviewMutation(userId, deck, card, "2026-07-14T12:00:00.000Z", stableId(`review_two_device_once_${card.id}`));
  offlineEngine.queue(review);
  await offlineEngine.flush();
  assert.equal(offlineEngine.pendingCount(), 1);
  online = true;
  await offlineEngine.flush({ force: true });
  await offlineEngine.flush({ force: true });
  const { count: reviewCount, error: reviewError } = await clientA.from("review_events").select("id", { count: "exact", head: true }).eq("id", review.payload.event.id);
  assert.ifError(reviewError);
  assert.equal(reviewCount, 1);

  const remoteDeck = await readDeckRow(clientA, userId, deck.id);
  assert.ok(remoteDeck);
  engineB.queue({
    id: `delete-b-${deck.id}`,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: deck.id,
    table: "decks",
    baseRevision: remoteDeck.revision,
    payload: { tombstone: true, deletedAt: "2026-07-14T13:00:00.000Z" },
  });
  await engineB.flush({ force: true });
  engineA.queue({
    id: `reactivate-a-${deck.id}`,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: deck.id,
    table: "decks", baseRevision: seededDeck.revision, entity: seededDeck, payload: {},
  });
  await engineA.flush({ force: true });
  assert.ok((await readDeckRow(clientA, userId, deck.id)).deleted_at);
  const { error: cleanupError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(cleanupError);
});

test("eine Folgeänderung nach verlorener Insert-Antwort wird nur auf dem eigenen Gerät übernommen", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  const email = requiredEnvironment("CORE_TWO_DEVICE_EMAIL");
  const password = requiredEnvironment("CORE_TWO_DEVICE_PASSWORD");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Zwei-Geräte-Test darf nur gegen lokales Supabase laufen.");

  const clientA = await createAuthenticatedClient(url, key, email, password);
  const clientB = await createAuthenticatedClient(url, key, email, password);
  const { data: userData } = await clientA.auth.getUser();
  assert.ok(userData.user);
  const userId = userData.user.id;
  const engineA = createDevice(clientA, userId, stableId("device_lost_insert_a"));
  const engineB = createDevice(clientB, userId, stableId("device_lost_insert_b"));
  const { error: staleConflictError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(staleConflictError);

  const { cards: _cards, reviewEvents: _reviewEvents, ...deck } = createCoreDeck({ name: "Verlorene Insert-Antwort", source: "manual" });
  const insertAndChange = (engine: ReturnType<typeof createDevice>, id: string, name: string) => engine.queue({
    id,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: deck.id,
    table: "decks", baseRevision: null, entity: { ...deck, name }, payload: {},
  });

  insertAndChange(engineA, `insert-a-${deck.id}`, "Angelegt auf Gerät A");
  await engineA.flush({ force: true });
  assert.equal((await readDeckRow(clientA, userId, deck.id)).revision, 1);

  insertAndChange(engineA, `follow-up-a-${deck.id}`, "Folgeänderung auf Gerät A");
  const ownFlush = await engineA.flush({ force: true });
  assert.equal(ownFlush.conflicts.length, 0);
  assert.deepEqual(await readDeckRow(clientA, userId, deck.id), { id: deck.id, name: "Folgeänderung auf Gerät A", revision: 2, deleted_at: null });

  insertAndChange(engineB, `foreign-b-${deck.id}`, "Fremde Anlage auf Gerät B");
  const foreignFlush = await engineB.flush({ force: true });
  assert.ok(foreignFlush.conflicts.some((conflict: { entityId?: string }) => conflict.entityId === deck.id));
  assert.equal((await readDeckRow(clientA, userId, deck.id)).name, "Folgeänderung auf Gerät A");

  const { error: cleanupError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(cleanupError);
});


test("Review auf Gerät A und Inhaltskorrektur auf Gerät B laufen ohne Konflikt zusammen", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  const email = requiredEnvironment("CORE_TWO_DEVICE_EMAIL");
  const password = requiredEnvironment("CORE_TWO_DEVICE_PASSWORD");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Zwei-Geräte-Test darf nur gegen lokales Supabase laufen.");

  const clientA = await createAuthenticatedClient(url, key, email, password);
  const clientB = await createAuthenticatedClient(url, key, email, password);
  const { data: userData } = await clientA.auth.getUser();
  assert.ok(userData.user);
  const userId = userData.user.id;
  const engineA = createDevice(clientA, userId, stableId("device_review_a"));
  const engineB = createDevice(clientB, userId, stableId("device_content_b"));
  const { error: staleConflictError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(staleConflictError);

  const { deck, note, card } = await seedDeckWithNote(clientA, stableId("device_review_a"), "Review und Korrektur", "Hauptstadt von Australien?", "Sydney");
  const corrected = planNoteContentChange({ note, cards: [card] }, {
    ...note.content,
    fields: note.content.fields.map((field) => field.id === "back" ? { ...field, html: "Canberra" } : field),
  });
  assert.equal(corrected.changed, true);

  engineA.queue(reviewMutation(userId, deck, card, "2026-07-15T08:00:00.000Z", stableId(`review_parallel_${card.id}`)));
  engineB.queue({
    id: `content-b-${note.id}`,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: note.id,
    table: "notes", baseRevision: note.revision, entity: corrected.note, payload: {},
  });
  const [flushA, flushB] = await Promise.all([engineA.flush({ force: true }), engineB.flush({ force: true })]);
  assert.equal(flushA.conflicts.length, 0);
  assert.equal(flushB.conflicts.length, 0);

  const { data: noteRow, error: noteError } = await clientA.from("notes").select("content,content_revision,revision").eq("user_id", userId).eq("id", note.id).single();
  assert.ifError(noteError);
  assert.equal(noteRow.content_revision, note.contentRevision + 1);
  assert.match(JSON.stringify(noteRow.content), /Canberra/);
  const { data: cardRow, error: cardError } = await clientA.from("cards").select("reps,state,study_revision,revision").eq("user_id", userId).eq("id", card.id).single();
  assert.ifError(cardError);
  assert.equal(cardRow.reps, card.study.reps + 1);
  assert.equal(cardRow.study_revision, card.studyRevision + 1);
  assert.equal(cardRow.revision, card.revision, "Ein Review darf die Kartenrevision für Inhaltsänderungen nicht verbrauchen.");

  engineA.queue({
    id: `stale-content-a-${note.id}`,
    type: SYNC_MUTATION_TYPES.entityMutation,
    entityId: note.id,
    table: "notes", baseRevision: note.revision, entity: { ...corrected.note, content: note.content }, payload: {},
  });
  const staleFlush = await engineA.flush({ force: true });
  assert.ok(staleFlush.conflicts.some((conflict: { entityId?: string }) => conflict.entityId === note.id));

  const { error: cleanupError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(cleanupError);
});

test("Karten einer Massenaktion gehen in einer Anfrage hinaus; Konflikt, abgewiesene Zeile und Löschung treffen nur ihre Zeile", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  const email = requiredEnvironment("CORE_TWO_DEVICE_EMAIL");
  const password = requiredEnvironment("CORE_TWO_DEVICE_PASSWORD");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Zwei-Geräte-Test darf nur gegen lokales Supabase laufen.");

  const clientA = await createAuthenticatedClient(url, key, email, password);
  const clientB = await createAuthenticatedClient(url, key, email, password);
  const { data: userData } = await clientA.auth.getUser();
  assert.ok(userData.user);
  const userId = userData.user.id;
  const deviceA = stableId("device_bundle_a");
  const rpcCalls: string[] = [];
  const rpc = clientA.rpc.bind(clientA);
  clientA.rpc = ((name: string, ...rest: unknown[]) => { rpcCalls.push(name); return (rpc as any)(name, ...rest); }) as typeof clientA.rpc;
  const engineA = createDevice(clientA, userId, deviceA);
  const engineB = createDevice(clientB, userId, stableId("device_bundle_b"));
  const { error: staleConflictError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(staleConflictError);

  const graphs = Array.from({ length: 4 }, (_, index) => createBasicNote("pending", `Bündel ${index}`, "Antwort"));
  const deck = createCoreDeck({ name: "Bündel", source: "manual" });
  const seeded = await seedAccountState(clientA, {
    ...createCoreRepository().getState(),
    decks: [{ ...deck, cards: graphs.map((graph) => ({ ...graph.cards[0], deckId: deck.id })) }],
    notes: graphs.map((graph) => graph.note),
  }, deviceA);
  const cards = seeded.decks[0].cards as Card[];
  const flagged = (card: Card, ankiFlag: number) => ({ id: `flag-${ankiFlag}-${card.id}`, type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", entityId: card.id, baseRevision: card.revision, entity: { ...card, ankiFlag }, payload: {} });
  const remoteCards = async () => {
    const { data, error } = await clientA.from("cards").select("id,anki_flag,revision,deleted_at").eq("user_id", userId).in("id", cards.map((card) => card.id));
    assert.ifError(error);
    return new Map((data ?? []).map((row) => [row.id, row]));
  };

  engineB.queue(flagged(cards[1], 2));
  await engineB.flush({ force: true });
  for (const card of cards.slice(0, 3)) engineA.queue(flagged(card, 1));
  rpcCalls.length = 0;
  const bundled = await engineA.flush({ force: true });
  assert.deepEqual(rpcCalls, ["apply_entity_mutations"], "drei Karten, eine Anfrage");
  assert.deepEqual(bundled.conflicts.map((conflict: { entityId?: string }) => conflict.entityId), [cards[1].id]);
  let remote = await remoteCards();
  assert.deepEqual(cards.map((card) => remote.get(card.id)?.anki_flag), [1, 2, 1, 0], "nur die fremd geänderte Karte bleibt beim Stand von Gerät B");

  const engineRejecting = createDevice(clientA, userId, deviceA);
  engineRejecting.queue({ ...flagged(cards[2], 3), baseRevision: remote.get(cards[2].id)?.revision });
  engineRejecting.queue({ ...flagged(cards[3], 3), entity: { ...cards[3], ankiFlag: 3, deckId: stableId("deck_bundle_missing") } });
  rpcCalls.length = 0;
  await engineRejecting.flush({ force: true });
  remote = await remoteCards();
  assert.deepEqual([remote.get(cards[2].id)?.anki_flag, remote.get(cards[3].id)?.anki_flag], [3, 0], "die abgewiesene Zeile hält ihre Nachbarin nicht auf");
  assert.equal(engineRejecting.pendingCount(), 1);

  // A review marks a card as this device's without a new revision, so a stale base conflicts even when this device wrote last.
  const { error: reviewError } = await clientA.from("cards").update({ updated_by_device_id: deviceA }).eq("user_id", userId).eq("id", cards[1].id);
  assert.ifError(reviewError);
  const staleTab = createDevice(clientA, userId, deviceA);
  staleTab.queue(flagged(cards[1], 4));
  await staleTab.flush({ force: true });
  assert.equal((await remoteCards()).get(cards[1].id)?.anki_flag, 2, "der Stand von Gerät B bleibt");

  const deleting = createDevice(clientA, userId, deviceA);
  const current = (await remoteCards()).get(cards[2].id)!;
  const removal = (id: string) => ({ id, type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", entityId: cards[2].id, baseRevision: current.revision, payload: { tombstone: true, deletedAt: "2026-07-16T10:00:00.000Z" } });
  deleting.queue(removal("delete-first"));
  await deleting.flush({ force: true });
  deleting.queue(removal("delete-replayed"));
  await deleting.flush({ force: true });
  remote = await remoteCards();
  assert.equal(Date.parse(remote.get(cards[2].id)?.deleted_at ?? ""), Date.parse("2026-07-16T10:00:00.000Z"));
  assert.equal(remote.get(cards[2].id)?.revision, current.revision + 1, "ein wiederholtes Löschen zählt nicht doppelt");

  const { error: cleanupError } = await clientA.from("sync_conflicts").delete().eq("user_id", userId);
  assert.ifError(cleanupError);
});

test("Profilpatches zweier Geräte ändern nur ihre Schlüssel und vereinigen Lerntage", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  const email = requiredEnvironment("CORE_TWO_DEVICE_EMAIL");
  const password = requiredEnvironment("CORE_TWO_DEVICE_PASSWORD");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Zwei-Geräte-Test darf nur gegen lokales Supabase laufen.");

  const clientA = await createAuthenticatedClient(url, key, email, password);
  const clientB = await createAuthenticatedClient(url, key, email, password);
  const { data: userData } = await clientA.auth.getUser();
  assert.ok(userData.user);
  const userId = userData.user.id;
  const { error: resetError } = await clientA.from("profiles").update({ scheduler_preferences: { settingsVersion: 3, dayStartHour: 0 }, ui_preferences: {} }).eq("id", userId);
  assert.ifError(resetError);
  const engineA = createDevice(clientA, userId, stableId("device_profile_a"));
  const engineB = createDevice(clientB, userId, stableId("device_profile_b"));
  const profilePatch = (id: string, patch: unknown) => ({ id, type: SYNC_MUTATION_TYPES.profilePatch, table: "profiles", entityId: userId, payload: { patch } });
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  engineA.queue(profilePatch("profile-a", { uiPreferences: { dashboardPinnedDeckIds: ["deck-a"], dashboardStudyDays: [{ deckId: "deck-a", day: day(-1) }, { deckId: "deck-old", day: day(-30) }] } }));
  engineB.queue(profilePatch("profile-b", { schedulerPreferences: { dayStartHour: 4 }, uiPreferences: { dashboardStudyDays: [{ deckId: "deck-b", day: day(0) }, { deckId: "deck-a", day: day(-1) }, { deckId: "deck-future", day: "2099-01-01" }, { deckId: "deck-invalid", day: "2026-02-30" }] } }));
  await engineA.syncNow();
  await engineB.syncNow();

  const { data, error } = await clientA.from("profiles").select("scheduler_preferences,ui_preferences").eq("id", userId).single();
  assert.ifError(error);
  assert.equal((data.scheduler_preferences as any).dayStartHour, 4);
  assert.deepEqual((data.ui_preferences as any).dashboardPinnedDeckIds, ["deck-a"]);
  assert.deepEqual((data.ui_preferences as any).dashboardStudyDays, [{ deckId: "deck-a", day: day(-1) }, { deckId: "deck-b", day: day(0) }]);

  const anonymous = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: anonymousError } = await anonymous.rpc("patch_account_profile", { p_patch: { display_name: "Fremd" } });
  assert.ok(anonymousError, "Ohne Anmeldung darf kein Profil geändert werden.");
});
