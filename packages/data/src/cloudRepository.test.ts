import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { addCardVariant, createBasicNote, createCoreDeck, noteTextIndex } from "#core/coreModel.ts";
import { answerVariant } from "#core/reviewService.ts";
import {
  createCloudStateRows,
  deckToCloudRow,
  hydrateAccountCards,
  listAccountCardStudyStates,
  listAccountTags,
  loadReimportTargets,
  recordAtomicReviews,
  reviewEventToCloudRow,
  streamAccountCatalogChanges,
} from "./cloudRepository.ts";
import { beforeCatalog } from "./catalogPriority.ts";
import type { CloudClient } from "./cloudRepository.ts";
import type { ReviewEvent } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import {
  cardFromRow,
  noteFromRow,
  reviewEventFromRow,
  validateAccountRows,
  validateOfflineManifestRows,
  validateRevisionAcknowledgements,
  validateSyncConflictRows,
} from "./cloudRepositoryValidation.ts";
import { noteToCloudRow, noteTypeSourceToCloudRow } from "./cloudRows.ts";
import { runAccountRetranslation } from "./importRetranslation.ts";
import { openTestRepository } from "../../../tests/support/localReplica.ts";
import { createAccountSyncEngine } from "./syncEngine.ts";
import type { NoteIndexEntry } from "#core/workspaceReplica.ts";

function fakeCloudClient(fake: object) {
  return fake as CloudClient;
}

const now = "2026-08-21T10:00:00.000Z";

function fixture() {
  const created = createBasicNote("deck", "Frage", "Antwort", { createdAt: now });
  const note = { ...created.note, id: "note" };
  const card = { ...created.cards[0], id: "card", noteId: note.id };
  const event: ReviewEvent = {
    id: "review",
    userId: "user",
    deckId: "deck",
    cardId: card.id,
    variantId: null,
    rating: "good",
    answeredAt: now,
    responseTimeMs: 500,
    schedulerBefore: { card: card.study },
    schedulerAfter: { card: card.study },
    flags: {},
    createdAt: now,
  };
  const deck = createCoreDeck({ id: "deck", ownerId: "user", cards: [card], reviewEvents: [event], createdAt: now, updatedAt: now });
  const rows = createCloudStateRows({ decks: [deck], notes: [note] }, "user");
  return { note, card, deck, event, rows };
}

test("Karten tragen nur Identität und Lernstand; der Inhalt liegt einmal in notes", () => {
  const { rows, note } = fixture();
  assert.deepEqual(Object.keys(rows).sort(), ["card_variants", "cards", "decks", "note_sources", "note_type_sources", "notes", "review_events"]);
  assert.equal(rows.cards[0].note_id, note.id);
  assert.equal(rows.cards[0].study_revision, 0);
  for (const field of ["content", "media", "original_front", "version_log"]) assert.equal(field in rows.cards[0], false, field);
  assert.deepEqual(rows.notes[0].content, note.content);
  assert.equal(rows.notes[0].sort_text, "Frage");
  assert.equal("version_log" in rows.decks[0], false);
});

test("manuelle Neuplanung wird als normales Review-Ereignis serialisiert", () => {
  const { deck, card } = fixture();
  const event: ReviewEvent = {
    id: "manual",
    userId: "user",
    deckId: deck.id,
    cardId: card.id,
    variantId: null,
    rating: "manual",
    answeredAt: now,
    responseTimeMs: null,
    schedulerBefore: { dueAt: "2026-08-20T04:00:00.000Z" },
    schedulerAfter: { dueAt: "2026-08-24T04:00:00.000Z" },
    flags: { kind: "manual_reschedule" },
    createdAt: now,
  };
  const row = reviewEventToCloudRow(event, "user");
  assert.equal(row.rating, "manual");
  assert.equal(row.card_id, card.id);
  assert.equal(row.deck_id, deck.id);
  assert.equal(row.before_due_at, "2026-08-20T04:00:00.000Z");
  assert.equal(row.after_due_at, "2026-08-24T04:00:00.000Z");
  assert.equal(row.before_state, null);
  const restored = reviewEventFromRow(validateAccountRows("review_events", [{ ...row, before_due_at: "2026-08-20T04:00:00+00:00" }])[0]);
  assert.deepEqual(restored.schedulerBefore, { card: { dueAt: "2026-08-20T04:00:00.000Z" } });
  assert.deepEqual(restored.schedulerAfter, { card: { dueAt: "2026-08-24T04:00:00.000Z" } });
});

test("Lernstände vor und nach einer Bewertung überstehen die typisierten Spalten", () => {
  const { deck, card } = fixture();
  const { event } = answerVariant(deck, card.id, null, "good", { now });
  const roundTrip = (snapshots: Pick<ReviewEvent, "schedulerBefore" | "schedulerAfter">) => {
    const restored = reviewEventFromRow(validateAccountRows("review_events", [reviewEventToCloudRow({ ...event, ...snapshots }, "user")])[0]);
    return { schedulerBefore: restored.schedulerBefore, schedulerAfter: restored.schedulerAfter };
  };
  const setFields = (snapshot: unknown) => ({ card: Object.fromEntries(Object.entries((snapshot as { card: object }).card).filter(([, value]) => value != null)) });

  assert.ok(Object.keys(setFields(event.schedulerBefore).card).length >= 8);
  assert.deepEqual(roundTrip(event), { schedulerBefore: setFields(event.schedulerBefore), schedulerAfter: setFields(event.schedulerAfter) });
  assert.deepEqual(roundTrip({
    schedulerBefore: { card: { state: "review", intervalDays: 1, intervalMinutes: null } },
    schedulerAfter: { card: { state: "learning", intervalDays: 0, intervalMinutes: 10 } },
  }), {
    schedulerBefore: { card: { state: "review", intervalDays: 1 } },
    schedulerAfter: { card: { state: "learning", intervalDays: 0, intervalMinutes: 10 } },
  });
  assert.deepEqual(roundTrip({ schedulerBefore: null, schedulerAfter: null }), { schedulerBefore: null, schedulerAfter: null });
  assert.throws(() => validateAccountRows("review_events", [{ ...reviewEventToCloudRow(event, "user"), before_state: "suspended" }]), { cause: /ungültiges Format/ });
});

test("atomare Reviews senden nur den Lernstand und übernehmen studyRevision statt revision", async () => {
  const { rows, deck, card } = fixture();
  const result = answerVariant(deck, card.id, null, "good", { now });
  let parameters: Record<string, any> | null = null;
  const client = fakeCloudClient({
    auth: { getUser: async () => ({ data: { user: { id: "user" } }, error: null }) },
    from: () => ({}),
    rpc: async (name: string, input: Record<string, any>) => {
      assert.equal(name, "record_reviews_atomic");
      parameters = input;
      return { data: input.p_reviews.map((review: Record<string, any>) => ({
        card: { ...rows.cards[0], ...review.study, study_revision: rows.cards[0].study_revision + 1 },
        variant: null,
        event: { ...review.event },
      })), error: null };
    },
  });

  const [acknowledgement] = await recordAtomicReviews(client, [{ card: result.updatedCard, variant: null, event: result.event }], { deviceId: "device" });

  const sent = (parameters as Record<string, any> | null)?.p_reviews[0];
  assert.ok(sent);
  assert.equal(sent.card_id, card.id);
  assert.equal(sent.study.state, result.updatedCard.study.state);
  assert.equal(sent.study.due_at, result.updatedCard.study.dueAt);
  assert.equal("revision" in sent.study, false);
  assert.equal("study_revision" in sent.study, false);
  assert.equal(sent.event.card_id, card.id);
  assert.equal(acknowledgement.entities.card.studyRevision, card.studyRevision + 1);
  assert.equal(acknowledgement.entities.card.revision, card.revision);
  assert.equal(acknowledgement.entities.card.study.dueAt, result.updatedCard.study.dueAt);
});

test("Deckserialisierung bleibt eine schlanke Statuszeile", () => {
  const { deck } = fixture();
  const row = deckToCloudRow(deck, "user");
  assert.equal(row.id, deck.id);
  assert.equal("cards" in row, false);
  assert.equal("reviewEvents" in row, false);
  assert.equal("version_log" in row, false);
});

test("Cloudzeilen weisen ungültige Revisionen und JSONB-Strukturen vor der Übernahme zurück", () => {
  const { rows } = fixture();
  const card = rows.cards[0];
  const note = rows.notes[0];
  assert.equal(validateAccountRows("cards", [card]).length, 1);
  assert.equal(validateAccountRows("notes", [note]).length, 1);
  assert.throws(() => validateAccountRows("cards", { card }), { cause: /ungültiges Format/ });
  for (const change of [
    { revision: 0 }, { revision: 1.5 }, { study_revision: -1 }, { study_revision: 1.5 },
    { maturity_band: "mastered" }, { variant_stage: -1 }, { status: "deleted" }, { anki_flag: 8 }, { note_id: null },
  ]) assert.throws(() => validateAccountRows("cards", [{ ...card, ...change }]), { cause: /ungültiges Format/ }, JSON.stringify(change));
  for (const change of [
    { content_revision: 0 }, { imported_content_revision: 1.5 }, { content: [] }, { media: { "bild.png": "kein-hash" } }, { marked: "ja" },
  ]) assert.throws(() => validateAccountRows("notes", [{ ...note, ...change }]), { cause: /ungültiges Format/ }, JSON.stringify(change));
  assert.throws(() => noteFromRow({ ...note, content: { schemaVersion: 1, fields: [] } }), { cause: /ungültig/ });
});

test("Lernstand-Zeitstempel aus Postgres erscheinen im lokalen ISO-Format", () => {
  const { rows } = fixture();
  const row = { ...rows.cards[0], due_at: "2026-12-06T00:00:00+00:00", last_reviewed_at: "2026-12-04T09:30:00.5+01:00", leeched_at: "2026-12-04T09:30:00+00:00" };
  const { study } = cardFromRow(validateAccountRows("cards", [row])[0]);
  assert.equal(study.dueAt, "2026-12-06T00:00:00.000Z");
  assert.equal(study.lastReviewedAt, "2026-12-04T08:30:00.500Z");
  assert.equal(study.leechedAt, "2026-12-04T09:30:00.000Z");
  assert.equal(cardFromRow(validateAccountRows("cards", [{ ...row, last_reviewed_at: null, leeched_at: null }])[0]).study.lastReviewedAt, null);
});

test("der Lernstand einer bewerteten Karte übersteht die typisierten Spalten", () => {
  const { deck, card } = fixture();
  const learning = answerVariant(deck, card.id, null, "good", { now }).deck;
  const { updatedCard } = answerVariant(learning, card.id, null, "good", { now: "2026-08-21T10:15:00.000Z" });
  const [row] = createCloudStateRows({ decks: [{ ...learning, cards: [updatedCard] }] }, "user").cards;
  assert.ok(updatedCard.study.extra.isGraduated);
  assert.equal("study_extra" in row, false);
  assert.deepEqual(cardFromRow(validateAccountRows("cards", [row])[0]).study, updatedCard.study);
  const restored = cardFromRow(validateAccountRows("cards", [{ ...row, graduated_at: "2026-08-21T12:15:00+02:00" }])[0]);
  assert.equal(restored.study.extra.graduatedAt, "2026-08-21T10:15:00.000Z");
});

test("die Variantensperre einer Karte geht als JSONB-Spalte hin und zurück; fremde Formen werden abgewiesen", () => {
  const { note, card } = fixture();
  const variantRefusal = { state: "failing" as const, failures: 3, promptVersion: "card-variant-v5", contentRevision: 1, updatedAt: now };
  const deck = createCoreDeck({ id: "deck", ownerId: "user", cards: [{ ...card, variantRefusal }], createdAt: now, updatedAt: now });
  const [row] = createCloudStateRows({ decks: [deck], notes: [note] }, "user").cards;
  assert.deepEqual(row.variant_refusal, variantRefusal);
  assert.deepEqual(cardFromRow(validateAccountRows("cards", [row])[0]).variantRefusal, variantRefusal);
  assert.equal(Object.hasOwn(cardFromRow(validateAccountRows("cards", [{ ...row, variant_refusal: null }])[0]), "variantRefusal"), false);
  for (const variant_refusal of [{ ...variantRefusal, state: "später" }, { ...variantRefusal, failures: -1 }, { ...variantRefusal, contentRevision: 0 }, { state: null }]) {
    assert.throws(() => validateAccountRows("cards", [{ ...row, variant_refusal }]), { cause: /ungültiges Format/ }, JSON.stringify(variant_refusal));
  }
});

test("Konfliktzeilen werden geprüft; eine Zeile ohne Stelle, Text oder Zeitpunkt fällt durch", () => {
  const row = {
    id: "konflikt", user_id: "user", entity_table: "notes", entity_id: "note", field_key: "field:front", text: "Meine Frage", postponed: false, created_at: now,
  };
  assert.deepEqual(validateSyncConflictRows([row]), [row]);
  const { entity_id: _missing, ...withoutEntity } = row;
  for (const invalid of [withoutEntity, { ...row, entity_table: "cards" }, { ...row, field_key: null }, { ...row, text: null }, { ...row, created_at: null }]) {
    assert.throws(() => validateSyncConflictRows([invalid]), { cause: /Synchronisierungskonflikte aus der Cloud hatten ein ungültiges Format/ }, JSON.stringify(invalid));
  }
});

test("Quittierungen prüfen Revision, Zeitpunkte und Gerät und lassen die übrige Zeile durch", () => {
  const acknowledgement = { id: "deck", revision: 2, updated_at: now, deleted_at: null, updated_by_device_id: null, name: "Stapel" };
  assert.deepEqual(validateRevisionAcknowledgements([acknowledgement]), [acknowledgement]);
  assert.deepEqual(validateRevisionAcknowledgements([{ ...acknowledgement, deleted_at: now, updated_by_device_id: "device" }])[0].deleted_at, now);
  const { revision: _missing, ...withoutRevision } = acknowledgement;
  for (const invalid of [withoutRevision, { ...acknowledgement, revision: "2" }, { ...acknowledgement, revision: 0 }, { ...acknowledgement, updated_at: null }, { ...acknowledgement, deleted_at: 5 }]) {
    assert.throws(() => validateRevisionAcknowledgements([invalid]), { cause: /Die Cloud-Bestätigung einer Änderung hatte ein ungültiges Format/ }, JSON.stringify(invalid));
  }
});

/** Answers every table query from `answer`; the operation is the write the query started with, else `select`. */
function fakeTableClient(userId: string, answer: (table: string, operation: "select" | "insert" | "update" | "upsert") => unknown[]) {
  return fakeCloudClient({
    auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    from(table: string) {
      let operation: "select" | "insert" | "update" | "upsert" = "select";
      const query = {
        select: () => query, eq: () => query, in: () => query, gt: () => query, order: () => query, limit: () => query,
        insert: () => { operation = "insert"; return query; },
        update: () => { operation = "update"; return query; },
        upsert: () => { operation = "upsert"; return query; },
        maybeSingle: async () => ({ data: answer(table, operation)[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve({ data: answer(table, operation), error: null }).then(resolve, reject),
      };
      return query;
    },
  });
}

test("die Neuübersetzung nach einem Update holt Notiztypen nach, von denen eine frühere Fassung die Dateien verwarf", async () => {
  const userId = randomUUID();
  const repository = await openTestRepository({ userId, initialState: { version: 6, profile: { userId, uiPreferences: {} }, decks: [], notes: [], updatedAt: now } as unknown as WorkspaceState });
  const source = {
    id: "typ", ankiNotetypeId: "anki-typ", name: "Vorlage", translator: { id: "generic", version: 3 }, kind: 0, originalStockKind: 0, css: "",
    fields: [{ name: "Name", ordinal: 0 }], templates: [{ name: "Karte 1", ordinal: 0, front: "{{Name}}", back: "{{Name}}", targetDeckId: null }], config: {}, media: { "_a.woff2": "a1" },
  };
  const { media: _dropped, ...known } = source;
  await repository.applyCloudCatalogPages([{ table: "note_type_sources", entities: [{ ...known, revision: 1, updatedAt: now, deletedAt: null }], cursor: 7 }]);
  const row = { ...noteTypeSourceToCloudRow(source, userId), revision: 1, updated_at: now, deleted_at: null };
  let asked = 0;
  const client = fakeCloudClient({
    ...fakeTableClient(userId, (table) => { asked += 1; return table === "note_type_sources" ? [row] : []; }),
    rpc: async () => ({ data: { notes: [], noteSources: [], noteTypeSources: [], cards: [], nextCursor: "", hasMore: false }, error: null }),
  });
  await runAccountRetranslation(client, repository);
  assert.deepEqual((await repository.loadNoteTypeSource("typ"))?.media, source.media);
  assert.equal(repository.getReplicaStatus().catalogCursor, 7);
  await runAccountRetranslation(client, repository);
  assert.equal(asked, 1, "nur einmal je Fassung der Übersetzer");
  repository.close();
});

test("eine ungültige Cloud-Bestätigung lässt lokale Revision und Outbox unverändert", async () => {
  const userId = randomUUID();
  const deck = createCoreDeck({ id: "deck-quittung", ownerId: userId, name: "Quittung", createdAt: now, updatedAt: now });
  const initialState = { version: 6, profile: { userId, uiPreferences: {} }, decks: [deck], notes: [], updatedAt: now } as unknown as WorkspaceState;
  const open = () => openTestRepository({ userId, initialState });
  const localRevision = async () => {
    const reopened = await open();
    const revision = reopened.getShellState().decks.find((candidate) => candidate.id === deck.id)?.revision;
    reopened.close();
    return revision;
  };
  const repository = await open();
  repository.updateDeckSettings(deck.id, {});
  await repository.flush();
  let acknowledgedRevision: unknown = "zwei";
  const client = fakeCloudClient({
    ...fakeTableClient(userId, () => []),
    rpc: async (name: string, input: Record<string, any>) => {
      assert.equal(name, "apply_entity_mutations");
      return { data: input.p_rows.map((entry: { row: { id: string } }) => ({ id: entry.row.id, status: "applied", row: {
        id: entry.row.id, revision: acknowledgedRevision, updated_at: now, deleted_at: null, updated_by_device_id: "device-quittung",
      } })), error: null };
    },
  });
  const engine = createAccountSyncEngine(client, {
    userId, device: { id: "device-quittung", label: "Test", userAgent: "Test" }, outbox: repository.outbox,
    persistMutationAcknowledgements: repository.persistMutationAcknowledgements, documentTarget: null,
  });
  const before = await localRevision();

  await assert.rejects(engine.flush({ force: true }), { cause: /Die Cloud-Bestätigung einer Änderung hatte ein ungültiges Format/ });
  await repository.flush();
  assert.equal(await localRevision(), before, "die ungültige Quittierung wird nicht übernommen");
  assert.equal(repository.outbox.count(), 1, "die Änderung wartet weiter auf eine gültige Bestätigung");

  acknowledgedRevision = 2;
  await engine.flush({ force: true });
  await repository.flush();
  assert.equal(await localRevision(), 2, "eine gültige Quittierung übernimmt die Revision");
  assert.equal(repository.outbox.count(), 0);
  repository.close();
});

test("eine zurückgenommene Bewertung geht erst nach ihrer Bewertung an den Server", async () => {
  const { note, card, rows } = fixture();
  const deck = createCoreDeck({ id: "deck", ownerId: "user", cards: [card], createdAt: now, updatedAt: now });
  const initialState = { version: 6, profile: { userId: "user", uiPreferences: {} }, decks: [deck], notes: [note], updatedAt: now } as unknown as WorkspaceState;
  const repository = await openTestRepository({ userId: "user", initialState });
  const result = answerVariant(deck, card.id, null, "easy", { now });
  repository.recordReview(result);
  repository.undoReview(result, card);
  await repository.flush();
  const calls: string[] = [];
  let reviewReaches = false;
  let userLookups = 0;
  const client = fakeCloudClient({
    ...fakeTableClient("user", () => []),
    auth: { getUser: async () => { userLookups++; return { data: { user: { id: "user" } }, error: null }; } },
    rpc: async (name: string, input: Record<string, any>) => {
      calls.push(name);
      if (name === "record_reviews_atomic" && !reviewReaches) return { data: null, error: { message: "Netzwerk unterbrochen" } };
      if (name === "record_reviews_atomic") return { data: input.p_reviews.map((review: Record<string, any>) => ({ card: { ...rows.cards[0], ...review.study, study_revision: calls.length }, variant: null, event: { ...review.event } })), error: null };
      return { data: { card: { ...rows.cards[0], ...input.p_study, study_revision: calls.length }, variant: null, idempotent: false }, error: null };
    },
  });
  const engine = createAccountSyncEngine(client, {
    userId: "user", device: { id: "device-rueck", label: "Test", userAgent: "Test" }, outbox: repository.outbox,
    persistMutationAcknowledgements: repository.persistMutationAcknowledgements, documentTarget: null,
  });

  await engine.flush({ force: true }).catch(() => undefined);
  assert.deepEqual(calls, ["record_reviews_atomic"], "ohne angekommene Bewertung bleibt die Rücknahme vorgemerkt");
  assert.equal(repository.outbox.count(), 2);

  reviewReaches = true;
  await engine.flush({ force: true });
  assert.deepEqual(calls, ["record_reviews_atomic", "record_reviews_atomic", "undo_review_atomic"]);
  assert.equal(userLookups, 0, "die Sync-Engine kennt das Konto und fragt den Auth-Server nicht je Bewertung");
  assert.equal(repository.outbox.count(), 0);
  repository.close();
});

test("Offline-Manifeste akzeptieren leere Medien, aber keine beschädigten Revisionen oder Hashes", () => {
  const card = { id: "card", bodyRevision: 1, studyRevision: 0, dependencyRevision: 1, bodyBytes: 0, updatedAt: now };
  const media = { sha1: "a".repeat(40), size: 0, mimeType: "image/png", originalName: "bild.png", storagePath: "user/bild.png", createdAt: now };
  assert.deepEqual(validateOfflineManifestRows({ cards: [card], media: [media] }), { cards: [card], media: [media] });
  assert.deepEqual(validateOfflineManifestRows({ cards: [], media: [] }), { cards: [], media: [] });
  for (const change of [{ bodyRevision: 0 }, { studyRevision: -1 }, { dependencyRevision: 1.5 }, { bodyBytes: -1 }]) {
    assert.throws(() => validateOfflineManifestRows({ cards: [{ ...card, ...change }], media: [] }), { cause: /ungültiges Format/ });
  }
  for (const change of [{ sha1: "kein-hash" }, { size: -1 }]) {
    assert.throws(() => validateOfflineManifestRows({ cards: [], media: [{ ...media, ...change }] }), { cause: /ungültiges Format/ });
  }
});

test("Kartenkörper kommen mit Inhalten und Varianten; Inhalt-IDs laden alle Geschwister", async () => {
  const { note, card, deck } = fixture();
  const withVariant = addCardVariant(card, { front: "Umformuliert", back: "Antwort" }, now);
  const sibling = { ...card, id: "card-sibling", promptKey: "reverse", deckId: "deck-other" };
  const rows = createCloudStateRows({ decks: [{ ...deck, cards: [withVariant] }, createCoreDeck({ id: "deck-other", cards: [sibling] })], notes: [note] }, "user");
  const requests: unknown[] = [];
  const client = fakeCloudClient({
    async rpc(name: string, input: { p_card_ids: string[]; p_note_ids: string[] }) {
      assert.equal(name, "hydrate_account_cards");
      requests.push(input);
      return { data: { cards: rows.cards, variants: rows.card_variants, notes: rows.notes }, error: null };
    },
  });

  const result = await hydrateAccountCards(client, [card.id, card.id], [note.id]);

  assert.deepEqual(requests, [{ p_card_ids: [card.id], p_note_ids: [note.id] }]);
  assert.deepEqual(result.cards.map((entry) => [entry.id, entry.deckId, entry.variants.length]), [[card.id, deck.id, 1], ["card-sibling", "deck-other", 0]]);
  assert.deepEqual(result.notes.map((entry) => entry.id), [note.id]);
  await assert.rejects(() => hydrateAccountCards(client, Array.from({ length: 51 }, (_, index) => `card-${index}`)), /Höchstens 50/);
});

test("Lernstände ganzer Stapel kommen ohne Kartenkörper und seitenweise nach Karten-ID", async () => {
  const row = (index: number) => ({
    card_id: `card-${String(index).padStart(5, "0")}`, deck_id: "deck-a", note_id: `note-${index}`, status: "active", state: "review",
    due_at: "2026-10-20T08:00:00+00:00", stability: 12.5, difficulty: 4.2, reps: 3, lapses: 1, interval_days: 9, learning_step_index: 0,
    last_reviewed_at: "2026-10-11T08:00:00+00:00", last_rating: "good", study_revision: 4, active_variant_count: 2,
    created_at: "2026-10-01T08:00:00+00:00", stability_fast: 9.5,
  });
  const requests: Array<Record<string, unknown>> = [];
  const client = fakeCloudClient({
    async rpc(name: string, input: Record<string, unknown>) {
      assert.equal(name, "list_account_card_study_states");
      requests.push(input);
      const start = input.p_after_card_id ? 2000 : 0;
      return { data: Array.from({ length: start ? 3 : 2000 }, (_, index) => row(start + index)), error: null };
    },
  });

  const snapshots = await listAccountCardStudyStates(client, ["deck-a", "deck-a", ""]);

  assert.equal(snapshots.length, 2003);
  assert.deepEqual(requests, [
    { p_deck_ids: ["deck-a"], p_after_card_id: null, p_limit: 2000 },
    { p_deck_ids: ["deck-a"], p_after_card_id: "card-01999", p_limit: 2000 },
  ]);
  assert.deepEqual(snapshots[0], {
    cardId: "card-00000", deckId: "deck-a", noteId: "note-0", status: "active",
    study: { state: "review", dueAt: "2026-10-20T08:00:00.000Z", stability: 12.5, difficulty: 4.2, reps: 3, lapses: 1, intervalDays: 9, learningStepIndex: 0, lastReviewedAt: "2026-10-11T08:00:00.000Z", lastRating: "good" },
    studyRevision: 4,
    activeVariantCount: 2,
    createdAt: "2026-10-01T08:00:00+00:00",
    stabilityFast: 9.5,
  });
  assert.deepEqual(await listAccountCardStudyStates(client, []), []);
  assert.equal(requests.length, 2, "ohne Stapel entsteht keine Anfrage");
  const invalid = fakeCloudClient({ async rpc() { return { data: [{ ...row(0), stability: -1 }], error: null }; } });
  await assert.rejects(() => listAccountCardStudyStates(invalid, ["deck-a"]), { cause: /Lernstände/ });
});

test("das Tag-Verzeichnis lädt über die Zeilengrenze der Data API hinaus", async () => {
  const directory = (count: number) => {
    const ranges: number[][] = [];
    const client = fakeCloudClient({
      rpc(name: string) {
        assert.equal(name, "list_account_tags");
        return { range: async (from: number, to: number) => {
          ranges.push([from, to]);
          const rows = Array.from({ length: count }, (_, index) => ({ tag: `Tag ${index}`, note_count: 1, imported_count: 0 }));
          return { data: rows.slice(from, Math.min(to + 1, from + 1_000)), error: null };
        } };
      },
    });
    return { client, ranges };
  };

  const large = directory(1_852);
  const tags = await listAccountTags(large.client);
  assert.equal(tags.length, 1_852);
  assert.deepEqual(tags.at(-1), { tag: "Tag 1851", noteCount: 1, importedCount: 0 });
  assert.deepEqual(large.ranges, [[0, 999], [1_000, 1_999]]);
  assert.equal((await listAccountTags(directory(1_000).client)).length, 1_000);
  assert.deepEqual(await listAccountTags(directory(0).client), []);
});

test("Reimport-Ziele liefern Inhalte, Karten mit Anki-Karten-ID und Vorlagen", async () => {
  const { rows } = fixture();
  const importedNote = { ...rows.notes[0], source: "anki-apkg", anki_guid: "guid-1", imported_content_revision: 1 };
  const guidsRequested: string[][] = [];
  const client = fakeCloudClient({
    async rpc(name: string, input: { p_guids: string[] }) {
      assert.equal(name, "load_reimport_targets");
      guidsRequested.push(input.p_guids);
      return { data: {
        notes: [importedNote],
        cards: [
          { id: "card", noteId: "note", deckId: "deck", promptKey: "forward", ankiCardId: "1700000000001" },
          { id: "card-2", noteId: "note", deckId: "deck", promptKey: "reverse", ankiCardId: null },
        ],
        noteTypeSources: [{ id: "source", ankiNotetypeId: "1600000000000" }],
      }, error: null };
    },
  });

  const targets = await loadReimportTargets(client, ["guid-1", "guid-1", ""]);

  assert.deepEqual(guidsRequested, [["guid-1"]]);
  assert.equal(targets.notes[0].ankiGuid, "guid-1");
  assert.equal(targets.notes[0].importedContentRevision, 1);
  assert.deepEqual(targets.cards.map((card) => card.ankiCardId), ["1700000000001", null]);
  assert.deepEqual(targets.noteTypeSources, [{ id: "source", ankiNotetypeId: "1600000000000" }]);
  const invalid = fakeCloudClient({ async rpc() { return { data: { notes: [], cards: [{ id: "card" }], noteTypeSources: [] }, error: null }; } });
  await assert.rejects(() => loadReimportTargets(invalid, ["guid-1"]), { cause: /ungültige Karte/ });
});

/** A delta table as `pull_account_catalog_delta` sends it: the columns once, then positional rows. */
function deltaTable(rows: Array<Record<string, unknown>>) {
  const columns = Object.keys(rows[0]);
  return { columns, rows: rows.map((row) => columns.map((column) => row[column])) };
}

const NOTE_ROW = {
  id: "note-1", revision: 3, content_revision: 2, preview: "Herz", tags: ["Anatomie::Herz"], content_kind: "reveal", marked: true,
  note_type_source_id: null, search_text: "Herz MUSKEL", search_fields: [{ n: "vorderseite", t: "Herz" }],
  updated_at: "2026-11-02T08:00:00+00:00", deleted_at: null,
};

test("jede Delta-Seite kommt mit allen Tabellen in einem Aufruf, Inhalte vor Karten", async () => {
  const delta = (tables: Record<string, unknown>) => fakeCloudClient({
    async rpc() {
      return { data: { tables, nextCursor: 9, hasMore: false }, error: null };
    },
  });
  const calls: Array<Array<{ table: string; entities: unknown[] }>> = [];
  const cursor = await streamAccountCatalogChanges(delta({ notes: deltaTable([NOTE_ROW]) }), 0, async (pages) => {
    calls.push(pages);
  });

  assert.equal(cursor, 9);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map((page) => page.table), ["decks", "note_type_sources", "notes", "cards", "deck_study_summaries"]);
  assert.deepEqual(calls[0][2], { table: "notes", entities: [{
    noteId: "note-1", revision: 3, contentRevision: 2, preview: "Herz", tagKeys: ["anatomie", "anatomie::herz"], contentKind: "reveal", marked: true,
    noteTypeId: null, editedAt: "2026-11-02T08:00:00+00:00", searchText: "herz muskel", searchFields: [{ name: "vorderseite", text: "herz" }], deletedAt: null,
  }], cursor: 9 });
  await assert.rejects(streamAccountCatalogChanges(delta({ notes: deltaTable([{ id: "note-1" }]) }), 0, async () => undefined), { cause: /Inhalte des Katalogs/ });
  await assert.rejects(streamAccountCatalogChanges(delta({ notes: { columns: ["id"], rows: [["note-1", 2]] } }), 0, async () => undefined), { cause: /Delta-Tabelle/ });
  await assert.rejects(streamAccountCatalogChanges(delta({ card_catalog: deltaTable([NOTE_ROW]) }), 0, async () => undefined), { cause: /Delta-Tabelle/ });
});

test("Feldtexte gehen als Stelle im Suchtext in die Cloud und kommen als dieselben Texte zurück", async () => {
  const { note } = createBasicNote("deck", "🫀 Herz", "Muskel 🫀 Pumpe", { tags: ["Kardio"] });
  const row = noteToCloudRow(note, "user");
  assert.deepEqual(row.search_fields, [{ n: "vorderseite", s: 0, l: 6 }, { n: "rückseite", s: 7, l: 14 }], "Stellen zählen Zeichen wie Postgres");
  const fallback = { n: "extra", t: "Nicht im Suchtext" };
  const delta = fakeCloudClient({
    async rpc() {
      const notes = deltaTable([{ ...NOTE_ROW, search_text: row.search_text, search_fields: [...row.search_fields, fallback] }]);
      return { data: { tables: { notes }, nextCursor: 1, hasMore: false }, error: null };
    },
  });
  let searchFields: unknown;
  await streamAccountCatalogChanges(delta, 0, async (pages) => {
    searchFields = (pages.find((page) => page.table === "notes")!.entities[0] as NoteIndexEntry).searchFields;
  });
  assert.deepEqual(searchFields, [...noteTextIndex(note.content).searchFields, { name: "extra", text: "nicht im suchtext" }]);
});

/** An account with `total` changes, of which a page brings at most `largestPage`. */
function catalogServer(total: number, largestPage = 5_000) {
  const server = { total, requested: [] as Array<[cursor: number, limit: number]>, client: fakeCloudClient({
    async rpc(name: string, { p_cursor, p_limit }: { p_cursor: number; p_limit: number }) {
      if (name === "list_catalog_steps") {
        const count = Math.ceil((server.total - p_cursor) / 1_000);
        return { data: Array.from({ length: count }, (_, index) => Math.min(server.total, p_cursor + (index + 1) * 1_000)), error: null };
      }
      server.requested.push([p_cursor, p_limit]);
      const nextCursor = Math.min(server.total, p_cursor + Math.min(p_limit, largestPage));
      return { data: { tables: {}, nextCursor, hasMore: nextCursor < server.total }, error: null };
    },
  }) };
  return server;
}

test("Katalogseiten laden nebeneinander und kommen in der Reihenfolge des Cursors an; ein Schreibfehler beendet den Abgleich", async () => {
  const { client, requested } = catalogServer(9_500);
  const applied: number[] = [];
  const cursor = await streamAccountCatalogChanges(client, 0, async ([{ cursor: end }]) => {
    if (end > 1_000 && end < 9_500) assert.ok(requested.some(([from]) => from >= end), "die Folgeseite ist schon angefragt");
    applied.push(end);
  });
  assert.equal(cursor, 9_500);
  assert.deepEqual(applied, [...applied].sort((left, right) => left - right));
  assert.equal(applied.at(-1), 9_500);
  assert.deepEqual(requested.map(([from]) => from), [0, ...applied.slice(0, -1)], "jede Änderung kommt genau einmal");
  assert.ok(requested.some(([, limit]) => limit > 1_000), "schnelle Antworten vergrößern die Seiten");

  applied.length = 0;
  await assert.rejects(streamAccountCatalogChanges(client, 0, async (pages) => {
    applied.push(pages[0].cursor);
    throw new Error("Schreiben fehlgeschlagen");
  }), /Schreiben fehlgeschlagen/);
  assert.deepEqual(applied, [1_000], "nach dem Fehler wird keine vorgeladene Seite mehr geschrieben");
});

test("solange eine Lernrunde vorbereitet wird, fordert und schreibt der Katalog keine weitere Seite", async () => {
  const { client, requested } = catalogServer(3_000);
  const applied: number[] = [];
  let startStudy = () => {};
  void beforeCatalog(new Promise<void>((resolve) => { startStudy = resolve; }));
  const streaming = streamAccountCatalogChanges(client, 0, async ([{ cursor }]) => { applied.push(cursor); });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([requested.length, applied], [1, []]);
  startStudy();
  assert.equal(await streaming, 3_000);
  assert.deepEqual(applied, [1_000, 2_000, 3_000]);
});

test("gekürzte Katalogseiten und Änderungen während des Ladens fehlen am Ende nicht", async () => {
  const server = catalogServer(4_200, 700);
  const applied: number[] = [];
  const cursor = await streamAccountCatalogChanges(server.client, 0, async ([{ cursor: end }]) => {
    applied.push(end);
    if (end === 700) server.total = 4_300;
  });
  assert.equal(cursor, 4_300);
  let covered = 0;
  for (const end of applied) {
    assert.ok(end - covered <= 700, `zwischen ${covered} und ${end} fehlt nichts`);
    covered = Math.max(covered, end);
  }
});

test("eine vorgeladene Katalogseite überschreibt keinen neueren Stand, den eine spätere Anfrage schon brachte", async () => {
  const revisions: number[] = [];
  let answered = false;
  const summary = (revision: number) => ({ columns: ["deck_id", "total_count", "new_count", "learning_count", "mature_count", "suspended_count", "active_variant_count", "sync_change_id", "updated_at"], rows: [["deck", revision, 0, 0, 0, 0, 0, 1, "2026-07-04T10:00:00.000Z"]] });
  const client = fakeCloudClient({
    async rpc(name: string, { p_cursor }: { p_cursor: number }) {
      if (name === "list_catalog_steps") return { data: [2_000, 2_500], error: null };
      if (p_cursor === 0) return { data: { tables: {}, nextCursor: 1_000, hasMore: true }, error: null };
      // Too long contents cut this page off; meanwhile another device changes a deck of the page after it.
      if (p_cursor === 1_000) return { data: { tables: {}, nextCursor: 1_600, hasMore: true }, error: null };
      if (p_cursor === 2_000) {
        answered = true;
        return { data: { tables: { deck_study_summaries: summary(1) }, nextCursor: 2_500, hasMore: false }, error: null };
      }
      assert.ok(answered, "die Folgeseite kam zuerst");
      return { data: { tables: { deck_study_summaries: summary(2) }, nextCursor: 2_501, hasMore: false }, error: null };
    },
  });
  const cursor = await streamAccountCatalogChanges(client, 0, async (pages) => {
    for (const page of pages) if (page.table === "deck_study_summaries") revisions.push(...(page.entities as Array<{ totalCount: number }>).map(({ totalCount }) => totalCount));
  });
  assert.deepEqual([cursor, revisions], [2_501, [2]]);
});

test("Kartenzeilen des Deltas bringen Lernverlauf und Revisionen, aber keine Felder ihres Inhalts", async () => {
  const row = {
    id: "card-1", deck_id: "deck-1", note_id: "note-1", prompt_key: "reverse", status: "suspended", state: "review", maturity_band: "young",
    due_at: null, anki_flag: 0, leeched: false, interval_days: 12, difficulty: 6.5, reps: 4, lapses: 1, durability_days: null,
    active_variant_count: 1, active_variant_id: "variant-1", variant_revision: 3, has_outdated_variants: true, variant_refusal_revision: "2",
    revision: 1, study_revision: 2, first_reviewed_at: "2026-11-01T09:00:00+00:00", last_again_at: "2026-11-03T09:00:00+00:00",
    last_hard_at: null, last_good_at: "2026-11-04T09:00:00+00:00", last_easy_at: null, last_rescheduled_at: null,
    last_buried_at: "2026-11-05T07:00:00+00:00", last_unburied_at: null, created_at: "2026-11-01T08:00:00+00:00", deleted_at: null,
  };
  const delta = fakeCloudClient({ async rpc() { return { data: { tables: { cards: deltaTable([row]) }, nextCursor: 4, hasMore: false }, error: null }; } });
  const pages: Array<{ table: string; entities: any[] }> = [];
  await streamAccountCatalogChanges(delta, 0, async (delivered) => { pages.push(...delivered); });

  const [card] = pages.find((page) => page.table === "cards")!.entities;
  assert.deepEqual(
    [card.scheduleState, card.reviewable, card.promptOrdinal, card.hasActiveVariants, card.dependencyRevision, card.variantRevision, card.variantRefusalRevision, card.lastAgainAt, card.lastBuriedAt],
    ["review", false, 2, true, 4, 3, "2", "2026-11-03T09:00:00+00:00", "2026-11-05T07:00:00+00:00"],
  );
  assert.deepEqual([card.frontPreview, card.normalizedSearchText, card.tagKeys, card.variantRefused], ["", "", [], false], "der Client verbindet die Karte mit ihrem Inhalt");
});
