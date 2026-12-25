import assert from "node:assert/strict";
import test from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { listAccountTags, listCardReviewEvents, listSimilarNotes, listStudyCatalog, recordAtomicReviews } from "#data/cloudRepository.ts";
import { createBasicNote, createCoreDeck, setCardLeech } from "#core/coreModel.ts";
import { stableId } from "#core/ids.ts";
import type { CardCatalogEntry, NoteIndexEntry } from "#core/workspaceReplica.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { Card, Deck, Note, ReviewEvent } from "#core/coreTypes.ts";
import { isLocalSupabaseUrl } from "../../scripts/localE2EEnvironment.ts";
import { seedAccountState } from "../support/seedAccountState.ts";

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} fehlt für den lokalen Editor-Abfragetest.`);
  return value;
}

async function signedInClient(url: string, key: string, email: string, password: string): Promise<{ client: SupabaseClient; userId: string }> {
  const client = createClient(url, key, { global: { headers: CORE_API_HEADERS }, auth: { persistSession: false, autoRefreshToken: false } });
  let result = await client.auth.signInWithPassword({ email, password });
  if (result.error) {
    await client.auth.signUp({ email, password });
    result = await client.auth.signInWithPassword({ email, password });
  }
  if (result.error || !result.data.user) throw result.error ?? new Error(`Testaccount ${email} konnte nicht angemeldet werden.`);
  return { client, userId: result.data.user.id };
}

async function seedNotes(client: SupabaseClient, deviceId: string, contents: Array<{ front: string; tags: string[]; flag?: number; importedTags?: string[] }>) {
  const deck = createCoreDeck({ name: "Editor-Abfragen", source: "manual" });
  const graphs = contents.map(({ front, tags, flag = 0, importedTags }, index) => {
    const createdAt = new Date(Date.parse("2026-10-30T10:00:00.000Z") + index * 60_000).toISOString();
    const { note, cards } = createBasicNote(deck.id, front, "Die Antwort steht hier ausführlich genug für Trigramme.", { tags, createdAt });
    return { note: { ...note, importedTags: importedTags ?? null } as Note, card: { ...cards[0], deckId: deck.id, ankiFlag: flag } as Card };
  });
  const seeded = await seedAccountState(client, {
    ...createCoreRepository().getState(),
    decks: [{ ...deck, cards: graphs.map((graph) => graph.card) }],
    notes: graphs.map((graph) => graph.note),
  }, deviceId);
  return { deck: seeded.decks[0] as Deck, notes: seeded.notes as Note[], cards: seeded.decks[0].cards as Card[] };
}

test("Tag-Verzeichnis, ähnliche Inhalte, nächste Lernkarten und Lernbremse bleiben je Konto getrennt", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Test darf nur gegen lokales Supabase laufen.");
  const a = await signedInClient(url, key, requiredEnvironment("CORE_E2E_EMAIL"), requiredEnvironment("CORE_E2E_PASSWORD"));
  const b = await signedInClient(url, key, requiredEnvironment("CORE_RLS_USER_B_EMAIL"), requiredEnvironment("CORE_RLS_USER_B_PASSWORD"));

  const seededA = await seedNotes(a.client, stableId("device_editor_a"), [
    { front: "Welche Klappe schließt zu Beginn der Systole am Herzen?", tags: ["#AK::Herz::Klappen", "Eigen"], flag: 3, importedTags: ["#AK::Herz::Klappen"] },
    { front: "Welche Klappe schließt zu Beginn der Systole im Herzen?", tags: ["#ak::herz::klappen"] },
    { front: "Wie heißt das größte Organ des Menschen?", tags: [] },
  ]);
  await seedNotes(b.client, stableId("device_editor_b"), [
    { front: "Welche Klappe schließt zu Beginn der Systole am Herzen?", tags: ["Fremd"] },
  ]);

  assert.deepEqual(await listAccountTags(a.client), [
    { tag: "#AK::Herz::Klappen", noteCount: 2, importedCount: 1 },
    { tag: "Eigen", noteCount: 1, importedCount: 0 },
  ]);
  assert.deepEqual(await listAccountTags(b.client), [{ tag: "Fremd", noteCount: 1, importedCount: 0 }]);

  const similar = await listSimilarNotes(a.client, seededA.notes[0].id);
  assert.deepEqual(similar.map((entry) => [entry.noteId, entry.cardId, entry.deckId]), [[seededA.notes[1].id, seededA.cards[1].id, seededA.deck.id]]);
  assert.ok(similar[0].similarity >= 0.5);
  assert.deepEqual(await listSimilarNotes(b.client, seededA.notes[0].id), [], "fremde Inhalte bleiben unsichtbar");

  const deckId = seededA.deck.id;
  const nextCards = async (client: SupabaseClient) => {
    const [notes, cards] = await listStudyCatalog(client, [deckId], 7);
    return { notes: notes.entities as NoteIndexEntry[], cards: cards.entities as CardCatalogEntry[], cursor: cards.cursor };
  };
  const next = await nextCards(a.client);
  assert.deepEqual(next.cards.map((entry) => entry.id), seededA.cards.map((card) => card.id).sort());
  assert.deepEqual(next.notes.map((note) => note.noteId), seededA.notes.map((note) => note.id).sort(), "jede Karte kommt mit ihrem Inhalt");
  assert.deepEqual([next.cards.find((entry) => entry.id === seededA.cards[0].id)?.ankiFlag, next.cursor], [3, 7]);
  assert.deepEqual(await nextCards(b.client), { notes: [], cards: [], cursor: 7 }, "ein fremder Stapel liefert nichts");

  const leeched = setCardLeech(seededA.cards[2], "2026-10-30T12:00:00.000Z", "2026-10-30T12:00:00.000Z");
  const event: ReviewEvent = {
    id: stableId(`manual_leech_${Date.now()}`), userId: a.userId, deckId, cardId: leeched.id, variantId: null, rating: "manual",
    answeredAt: "2026-10-30T12:00:00.000Z", responseTimeMs: null, schedulerBefore: null, schedulerAfter: null, flags: { kind: "manual_leech" }, createdAt: "2026-10-30T12:00:00.000Z",
  };
  const [persisted] = await recordAtomicReviews(a.client, [{ event, card: { id: leeched.id, study: leeched.study, updatedAt: leeched.updatedAt }, variant: null }], { deviceId: stableId("device_editor_a") });
  assert.equal(Date.parse(persisted.entities.card.study.leechedAt ?? ""), Date.parse("2026-10-30T12:00:00.000Z"));
  assert.deepEqual((await nextCards(a.client)).cards.filter((entry) => entry.leeched).map((entry) => entry.id), [leeched.id]);
  assert.deepEqual((await listCardReviewEvents(a.client, leeched.id)).map((entry) => entry.flags.kind), ["manual_leech"]);
  assert.deepEqual(await listCardReviewEvents(b.client, leeched.id), []);
});
