import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { addCardVariant, createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createCloudStateRows } from "./cloudRepository.ts";
import { createIndexedDbCoreRepository } from "#web/indexedDbCoreRepository.ts";
import type { AccountStatisticsSnapshot, CardCatalogEntry } from "#core/workspaceReplica.ts";
import { createWorkspaceHydrationService } from "./workspaceHydrationService.ts";
import { answerVariant } from "#core/reviewService.ts";

Object.assign(globalThis, { IDBKeyRange });

const CREATED_AT = "2026-08-17T07:00:00.000Z";

function graph(deckId: string, key: string, front: string, dueAt: string, { reverseDeckId = null as string | null } = {}) {
  const created = createBasicNote(deckId, front, `Antwort ${front}`, { reverse: reverseDeckId !== null, createdAt: CREATED_AT });
  const note: Note = { ...created.note, id: `note-${key}` };
  const cards: Card[] = created.cards.map((card) => ({
    ...card,
    id: card.promptKey === "forward" ? `card-${key}` : `card-${key}-reverse`,
    noteId: note.id,
    deckId: card.promptKey === "forward" ? deckId : reverseDeckId!,
    study: { ...card.study, dueAt },
  }));
  return { note, cards };
}

function workspace(userId: string, decks: WorkspaceState["decks"], notes: Note[]): WorkspaceState {
  return {
    version: 6,
    profile: { userId, email: "hydration@example.test", displayName: "Hydration", timezone: "UTC", onboardingComplete: true, schedulerPreferences: {}, uiPreferences: {} } as unknown as WorkspaceState["profile"],
    decks,
    notes,
    updatedAt: "2026-08-17T10:00:00.000Z",
  };
}

/** A row of `list_account_card_catalog`; tag keys stand in for the tags. */
function catalogRow(entry: CardCatalogEntry) {
  return {
    id: entry.id,
    deck_id: entry.deckId,
    note_id: entry.noteId,
    front_preview: entry.frontPreview,
    sort_text: entry.sortText,
    due_at: entry.dueAt,
    schedule_state: entry.scheduleState,
    maturity_band: entry.maturityBand,
    reviewable: entry.reviewable,
    marked: entry.marked,
    anki_flag: entry.ankiFlag,
    leeched: entry.leeched,
    tags: entry.tagKeys,
    has_active_variants: entry.hasActiveVariants,
    active_variant_count: entry.activeVariantCount,
    active_variant_id: entry.activeVariantId,
    body_revision: entry.bodyRevision,
    study_revision: entry.studyRevision,
    dependency_revision: entry.dependencyRevision,
    deleted_at: entry.deletedAt,
    created_at: entry.createdAt ?? CREATED_AT,
    edited_at: entry.editedAt ?? null,
    content_kind: entry.contentKind ?? "reveal",
    interval_days: entry.intervalDays ?? 0,
    difficulty: entry.difficulty ?? 5,
    reps: entry.reps ?? 0,
    lapses: entry.lapses ?? 0,
    durability_days: entry.durabilityDays ?? null,
    first_reviewed_at: entry.firstReviewedAt ?? null,
    last_again_at: entry.lastAgainAt ?? null,
    last_hard_at: entry.lastHardAt ?? null,
    last_good_at: entry.lastGoodAt ?? null,
    last_easy_at: entry.lastEasyAt ?? null,
    last_rescheduled_at: entry.lastRescheduledAt ?? null,
    note_type_id: entry.noteTypeId ?? null,
    has_outdated_variants: entry.hasOutdatedVariants ?? false,
    prompt_ordinal: entry.promptOrdinal ?? null,
    last_buried_at: entry.lastBuriedAt ?? null,
    last_unburied_at: entry.lastUnburiedAt ?? null,
    variant_refused: entry.variantRefused ?? false,
    note_revision: entry.noteRevision ?? 1,
    note_content_revision: entry.noteContentRevision ?? 1,
    variant_revision: entry.variantRevision ?? 0,
    variant_refusal_revision: entry.variantRefusalRevision ?? null,
  };
}

/** Answers `hydrate_account_cards` from full cloud rows: requested cards plus all cards of requested contents. */
function hydrateFrom(cloudRows: ReturnType<typeof createCloudStateRows>, payload: { p_card_ids: string[]; p_note_ids: string[] }) {
  const cardIds = new Set(payload.p_card_ids);
  const requestedNoteIds = new Set(payload.p_note_ids);
  const cards = cloudRows.cards.filter((row) => cardIds.has(row.id) || requestedNoteIds.has(row.note_id));
  const noteIds = new Set([...requestedNoteIds, ...cards.map((row) => row.note_id)]);
  return {
    cards,
    variants: cloudRows.card_variants.filter((row) => cards.some((card) => card.id === row.card_id)),
    notes: cloudRows.notes.filter((row) => noteIds.has(row.id)),
  };
}

async function withNavigator<T>(value: unknown, run: () => Promise<T>) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value });
  try {
    return await run();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
}

test("Katalogseiten zeigen Previews und hydrieren nur den geöffneten Inhalt samt Geschwistern", async () => {
  const userId = randomUUID();
  const alpha = graph("deck-hydration", "alpha", "Alpha", "2026-08-17T09:00:00.000Z");
  alpha.cards[0] = {
    ...alpha.cards[0],
    study: { ...alpha.cards[0].study, state: "review", extra: { ...alpha.cards[0].study.extra, maturityBand: "young" } },
  };
  const beta = graph("deck-hydration", "beta", "Beta", "2026-08-17T08:00:00.000Z", { reverseDeckId: "deck-other" });
  const extras = Array.from({ length: 5 }, (_value, index) => graph("deck-hydration", `extra-${index + 1}`, `Zusatz ${index + 1}`, `2026-08-17T08:0${index + 1}:00.000Z`));
  const graphs = [alpha, beta, ...extras];
  const deckCards = graphs.map((entry) => entry.cards[0]);
  const deck = createCoreDeck({ id: "deck-hydration", ownerId: userId, name: "Hydration", source: "manual", cards: deckCards });
  const otherDeck = createCoreDeck({ id: "deck-other", ownerId: userId, name: "Andere", source: "manual", cards: [beta.cards[1]] });
  const state = workspace(userId, [deck, otherDeck], graphs.map((entry) => entry.note));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  const catalogRows = (await repository.listCatalogPage(deck.id)).items.map((entry) => catalogRow(entry));
  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  const cloudRows = createCloudStateRows(state, userId);
  const hydratedRequests: Array<{ cards: string[]; notes: string[] }> = [];
  const client = {
    async rpc(name: string, payload: any) {
      if (name === "list_account_card_catalog") return { data: { items: catalogRows, totalCount: catalogRows.length, hasMore: false, nextCursor: null }, error: null };
      if (name === "hydrate_account_cards") {
        hydratedRequests.push({ cards: payload.p_card_ids, notes: payload.p_note_ids });
        return { data: hydrateFrom(cloudRows, payload), error: null };
      }
      throw new Error(`Unerwartete RPC ${name}`);
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });
  const page = await service.queryCardPage({
    deckId: deck.id,
    page: 0,
    pageSize: 50,
    query: "",
    sort: { field: "sortField", direction: "asc" },
    selectedCardId: "card-beta",
  });

  assert.deepEqual(hydratedRequests, [{ cards: ["card-beta"], notes: [] }, { cards: [], notes: ["note-beta"] }]);
  assert.equal(page.selected?.cardId, "card-beta");
  assert.equal(page.selected?.note.content.fields[1].html, "Antwort Beta");
  assert.deepEqual(page.selected?.cards.map((card) => `${card.id}@${card.deckId}`).sort(), ["card-beta-reverse@deck-other", "card-beta@deck-hydration"]);
  assert.equal(page.items.find((entry) => entry.id === "card-alpha")?.frontPreview, "Alpha");
  assert.deepEqual(await repository.missingCardBodyIds(["card-alpha"]), ["card-alpha"], "nicht geöffnete Karten bleiben Katalogeinträge");
  assert.deepEqual(await service.listLocalCardIds(["card-alpha", "card-beta"]), ["card-beta"], "offline zählen nur Karten mit Inhalt auf dem Gerät (E12)");
  assert.equal(page.totalCount, deckCards.length);

  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  hydratedRequests.length = 0;
  await withNavigator({ onLine: true, connection: { saveData: true } }, async () => {
    const study = await service.prepareStudyWindow([deck.id], { now: "2026-08-17T10:00:00.000Z", timeZone: "UTC" });
    assert.equal(repository.getReplicaStatus().catalogCompleteness, "complete", "die aktuelle Cloud-Katalogseite des Lernstarts lässt den vollständigen Katalog vollständig");
    assert.deepEqual(hydratedRequests, [{ cards: ["card-alpha"], notes: [] }], "der Lernstart wartet nur auf die erste jetzt lernbare Karte");
    assert.equal(study.cards.length, 1);
    assert.equal(study.cards[0]?.card.id, "card-alpha");
    assert.deepEqual(study.notes.map((note) => note.id), ["note-alpha"]);
    assert.equal(study.cursorByDeck[deck.id]?.queueRank, 0);
    assert.equal(study.bufferSize, 5);
    assert.equal(study.hasMore, true);

    const remainder = await service.prepareStudyWindow([deck.id], {
      now: "2026-08-17T10:00:00.000Z",
      timeZone: "UTC",
      cursorByDeck: study.cursorByDeck,
    });
    assert.equal(remainder.cards.length, 5, "der Datensparpuffer lädt höchstens fünf weitere Karten");
    assert.equal(remainder.cursorByDeck[deck.id]?.queueRank, 1);
    assert.equal(remainder.hasMore, true);

    const finalPage = await service.prepareStudyWindow([deck.id], {
      now: "2026-08-17T10:00:00.000Z",
      timeZone: "UTC",
      cursorByDeck: remainder.cursorByDeck,
    });
    assert.equal(finalPage.cards.length, 1);
    assert.equal(finalPage.hasMore, false);
    assert.deepEqual(
      [study, remainder, finalPage].flatMap((window) => window.cards.map(({ card }) => card.id)).sort(),
      deckCards.map((card) => card.id).sort(),
      "alle sieben Karten bleiben über den Fünferpuffer Teil derselben Sitzung",
    );
  });
  repository.close();
});

test("partielle Kataloge holen eine Cloudseite direkt per Versatz und danach per Keyset (KV3)", async () => {
  const userId = randomUUID();
  const graphs = ["Alpha", "Mitte", "Zulu"].map((front, index) => graph("deck-keyset", String(index), front, CREATED_AT));
  const deck = createCoreDeck({ id: "deck-keyset", ownerId: userId, name: "Keyset", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], graphs.map((entry) => entry.note)), indexedDb: new IDBFactory() });
  const all = await repository.listCatalogPage(deck.id, { limit: 50 });
  const alpha = all.items.find((entry) => entry.id === "card-0")!;
  const zulu = all.items.find((entry) => entry.id === "card-2")!;
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 1 }]);

  const calls: Array<[unknown, unknown]> = [];
  const service = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: {
      async rpc(name: string, payload: any) {
        assert.equal(name, "list_account_card_catalog");
        calls.push([payload.p_cursor, payload.p_offset]);
        const second = payload.p_cursor != null || payload.p_offset === 1;
        return second
          ? { data: { items: [catalogRow(zulu)], totalCount: 2, hasMore: false, nextCursor: null }, error: null }
          : { data: { items: [catalogRow(alpha)], totalCount: 2, hasMore: true, nextCursor: { sortValue: alpha.sortText, id: alpha.id } }, error: null };
      },
    },
  });
  const sort = { field: "sortField", direction: "asc" } as const;
  const jumped = await service.queryCardPage({ deckId: deck.id, page: 1, pageSize: 1, sort });
  assert.deepEqual(calls, [[null, 1]], "eine Anfrage statt aller Seiten davor");
  assert.deepEqual(jumped.items.map((entry) => entry.id), ["card-2"]);
  assert.equal(jumped.totalCount, 2);
  assert.equal(jumped.limitedToLocalCatalog, false);

  calls.length = 0;
  await service.queryCardPage({ deckId: deck.id, page: 0, pageSize: 1, sort });
  await service.queryCardPage({ deckId: deck.id, page: 1, pageSize: 1, sort });
  assert.deepEqual(calls, [[null, 0], [{ sortValue: alpha.sortText, id: alpha.id }, 0]], "nach einer geladenen Seite gilt ihr Cursor");
  repository.close();
});

test("eine Cloudseite zeigt Karten mit noch nicht synchronisierter lokaler Änderung im lokalen Stand (KV4)", async () => {
  const userId = randomUUID();
  const graphs = ["Alpha", "Beta"].map((front, index) => graph("deck-pending", String(index), front, CREATED_AT));
  const deck = createCoreDeck({ id: "deck-pending", ownerId: userId, name: "Ausstehend", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], graphs.map((entry) => entry.note)), indexedDb: new IDBFactory() });
  const cloudRows = (await repository.listCatalogPage(deck.id, { limit: 50 })).items.map((entry) => catalogRow(entry));
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 1 }]);
  repository.outbox.markFlushed(repository.outbox.listPending().map((mutation) => mutation.id));
  const [alpha, beta] = graphs;
  await repository.saveNoteGraphs([
    { previous: alpha, next: { note: alpha.note, cards: [{ ...alpha.cards[0], ankiFlag: 3, revision: alpha.cards[0].revision + 1 }] } },
    { previous: beta, next: { note: { ...beta.note, deletedAt: CREATED_AT }, cards: beta.cards.map((card) => ({ ...card, deletedAt: CREATED_AT })) } },
  ]);
  const service = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: { async rpc() { return { data: { items: cloudRows, totalCount: 2, hasMore: false, nextCursor: null }, error: null }; } },
  });
  const page = await service.queryCardPage({ deckId: deck.id, page: 0, pageSize: 50, sort: { field: "sortField", direction: "asc" } });
  assert.deepEqual(page.items.map((entry) => [entry.id, entry.ankiFlag]), [["card-0", 3]], "die geänderte Flagge statt des Serverstands, die gelöschte Karte fehlt");

  const created = graph("deck-pending", "9", "Neu angelegt", CREATED_AT);
  await repository.saveNoteGraphs([{ previous: null, next: created }]);
  const withCreated = await service.queryCardPage({ deckId: deck.id, page: 0, pageSize: 50, sort: { field: "sortField", direction: "asc" } });
  assert.deepEqual(withCreated.items.map((entry) => entry.id), ["card-0", "card-9"], "eine hier angelegte, noch nicht hochgeladene Karte steht auf der letzten Seite");
  assert.equal(withCreated.totalCount, 2);
  assert.deepEqual(await service.listCardIds({ deckIds: [deck.id], sort: { field: "sortField", direction: "asc" } }), ["card-0", "card-9"], "die Id-Liste (Treffer lernen, Alle Treffer) folgt denselben lokalen Änderungen");

  // The upload finishes while the cloud answer travels: the answer is older than the upload but the card still shows.
  const uploading = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: { async rpc() {
      repository.outbox.markFlushed(repository.outbox.listPending().map((mutation) => mutation.id));
      return { data: { items: cloudRows, totalCount: 2, hasMore: false, nextCursor: null }, error: null };
    } },
  });
  const duringUpload = await uploading.queryCardPage({ deckId: deck.id, page: 0, pageSize: 50, sort: { field: "sortField", direction: "asc" } });
  assert.ok(duringUpload.items.some((entry) => entry.id === "card-9"), "eine während der Anfrage hochgeladene neue Karte bleibt sichtbar");
  repository.close();
});

test("eine hier angelegte Karte steht auf der Cloudseite, in deren Bereich sie sortiert; geänderte Karten anderer Seiten nicht", async () => {
  const userId = randomUUID();
  const graphs = ["Alpha", "Gamma", "Zulu"].map((front, index) => graph("deck-pages", String(index), front, CREATED_AT));
  const deck = createCoreDeck({ id: "deck-pages", ownerId: userId, name: "Seiten", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], graphs.map((entry) => entry.note)), indexedDb: new IDBFactory() });
  const rows = (await repository.listCatalogPage(deck.id, { limit: 50 })).items.map((entry) => catalogRow(entry));
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 1 }]);
  repository.outbox.markFlushed(repository.outbox.listPending().map((mutation) => mutation.id));
  // Zulu sits on the second cloud page and only changes its flag here; Beta is new and sorts between Alpha and Gamma.
  const zulu = graphs[2];
  await repository.saveNoteGraphs([{ previous: zulu, next: { note: zulu.note, cards: [{ ...zulu.cards[0], ankiFlag: 2, revision: zulu.cards[0].revision + 1 }] } }]);
  await repository.saveNoteGraphs([{ previous: null, next: graph("deck-pages", "9", "Beta", CREATED_AT) }]);
  const firstPage = rows.filter((row) => row.id !== "card-2");
  const service = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: { async rpc() { return { data: { items: firstPage, totalCount: 3, hasMore: true, nextCursor: null }, error: null }; } },
  });
  const page = await service.queryCardPage({ deckId: deck.id, page: 0, pageSize: 2, sort: { field: "sortField", direction: "asc" } });
  assert.deepEqual(page.items.map((entry) => entry.id), ["card-0", "card-9", "card-1"], "die neue Karte an ihrem Platz, die geänderte nicht doppelt");
  assert.equal(page.totalCount, 4);
  repository.close();
});

test("ein abgebrochener Suchauftrag übernimmt keine Cloudseite und meldet keinen eingeschränkten Katalog", async () => {
  const userId = randomUUID();
  const local = graph("deck-search", "local", "Zulu lokal", CREATED_AT);
  const deck = createCoreDeck({ id: "deck-search", ownerId: userId, name: "Suche", source: "manual", cards: local.cards });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], [local.note]), indexedDb: new IDBFactory() });
  // Ein noch unvollständiger Katalog sucht in der Cloud.
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 0 }]);
  const [localEntry] = (await repository.listCatalogPage(deck.id)).items;
  const remoteOnly = catalogRow({ ...localEntry, id: "card-remote", noteId: "note-remote", frontPreview: "Zulu entfernt", sortText: "zulu entfernt" });
  const controller = new AbortController();
  const service = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: {
      rpc(name: string) {
        assert.equal(name, "list_account_card_catalog");
        return {
          abortSignal(signal: AbortSignal) {
            assert.equal(signal, controller.signal);
            controller.abort();
            return Promise.resolve({ data: { items: [remoteOnly], totalCount: 1, hasMore: false, nextCursor: null }, error: null });
          },
        };
      },
    },
  });

  await withNavigator({ onLine: true }, () => assert.rejects(service.queryCardPage({ deckId: deck.id, query: "zulu", page: 1, signal: controller.signal }), { name: "AbortError" }));

  assert.deepEqual((await repository.listCatalogPage(deck.id)).items.map((entry) => entry.id), ["card-local"]);
  repository.close();
});

test("ein nach Reload fortgesetzter Deck-Download zählt bereits geprüfte Karten nicht doppelt", async () => {
  const userId = randomUUID();
  const resumed = graph("deck-resume", "resume", "Fortsetzen", CREATED_AT);
  const missing = graph("deck-resume", "missing", "Nachladen", CREATED_AT);
  const card = resumed.cards[0];
  const missingCard = missing.cards[0];
  const deck = createCoreDeck({ id: "deck-resume", ownerId: userId, name: "Fortsetzen", source: "manual", cards: [card, missingCard] });
  const state = workspace(userId, [deck], [resumed.note, missing.note]);
  const repository = await createIndexedDbCoreRepository({ userId, indexedDb: new IDBFactory(), initialState: state });
  await new Promise((resolve) => setTimeout(resolve, 2));
  await repository.touchCardBodies([card.id]);
  await repository.evictCachedCardBodies(1);
  assert.deepEqual(await repository.missingCardBodyIds([card.id, missingCard.id]), [missingCard.id]);
  await repository.appendOfflineManifest(deck.id, [card, missingCard].map((entry) => ({
    id: entry.id,
    bodyRevision: 1,
    studyRevision: 0,
    dependencyRevision: 1,
    bodyBytes: 100,
    updatedAt: entry.updatedAt,
  })), [], { reset: true });
  await repository.saveOfflineDeck({
    id: deck.id,
    deckId: deck.id,
    state: "error",
    expectedCardCount: 2,
    verifiedCardCount: 1,
    expectedMediaCount: 0,
    verifiedMediaCount: 0,
    expectedBytes: 200,
    downloadedBytes: 100,
    manifestCursor: missingCard.id,
    failureMessage: "Verbindung unterbrochen",
    updatedAt: "2026-08-17T10:00:00.000Z",
  });
  const cloudRows = createCloudStateRows(state, userId);
  const manifestCursors: string[] = [];
  try {
    await withNavigator({
      onLine: true,
      storage: {
        async persisted() { return true; },
        async estimate() { return { usage: 1_000, quota: 1_000_000 }; },
      },
    }, async () => {
      const service = createWorkspaceHydrationService({
        repository,
        mediaStore: null,
        client: {
          async rpc(name: string, payload: any) {
            if (name === "get_deck_offline_manifest") {
              manifestCursors.push(payload.p_cursor);
              return { data: { cards: [], media: [], nextCursor: missingCard.id, hasMore: false, totalCount: 2 }, error: null };
            }
            if (name === "hydrate_account_cards") return { data: hydrateFrom(cloudRows, payload), error: null };
            throw new Error(`Unerwartete RPC ${name}`);
          },
        },
      });

      const result = await service.downloadDeck(deck.id);

      assert.deepEqual(manifestCursors, [missingCard.id], "der Download setzt am gespeicherten Manifest-Cursor fort");
      assert.equal(result.state, "available");
      assert.equal(result.verifiedCardCount, 2);
      await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
      assert.deepEqual(await repository.missingCardBodyIds([card.id, missingCard.id]), []);
    });
  } finally {
    repository.close();
  }
});

test("die Statistik nennt offline eine Auswahl ohne gespeicherten Kontostand", async () => {
  const userId = randomUUID();
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [], []), indexedDb: new IDBFactory() });
  const service = createWorkspaceHydrationService({ repository, mediaStore: null, client: { async rpc() { throw new Error("offline"); } } });
  await withNavigator({ onLine: false }, async () => {
    await assert.rejects(service.queryStatistics({ period: "30d", deckIds: "all", now: "2026-08-21T12:00:00.000Z", timeZone: "UTC" }), /keine vollständige Offline-Statistik/);
  });
  repository.close();
});

test("ein zwischengespeicherter Statistikstand im alten Format gilt offline als fehlend", async () => {
  const userId = randomUUID();
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [], []), indexedDb: new IDBFactory() });
  const service = createWorkspaceHydrationService({ repository, mediaStore: null, client: { async rpc() { throw new Error("offline"); } } });
  const snapshot: AccountStatisticsSnapshot = {
    cards: { total: 1, new: 0, learning: 0, mature: 1, suspended: 0 },
    reviewsByDay: {}, heatmapByDay: {}, addedCardsByDay: {}, forecastByDay: {},
    overdue: 0, dueTomorrow: 0, dailyWorkload: 0,
    status: { activeVariants: 1, deletedItems: 0 },
    intervals: { histogram: { "30": 1 }, averageDays: 30, medianDays: 30, percentile95Days: 30 },
    fsrs: { difficulty: { "50": 1 }, stability: { "40": 1 }, retrievability: { "91": 1 } },
    retention: [], hourly: [], ratings: [], deckReviews: {},
    generatedAt: "2026-08-21T12:00:00.000Z",
  };
  const key = (deckIds: string[]) => JSON.stringify([deckIds, null, null, "UTC", 0]);
  await repository.cacheStatisticsSnapshot(key(["current"]), snapshot);
  await repository.cacheStatisticsSnapshot(key(["legacy"]), { ...snapshot, intervals: { points: [], averageDays: 30, medianDays: 30, percentile95Days: 30 } } as unknown as AccountStatisticsSnapshot);
  await withNavigator({ onLine: false }, async () => {
    assert.deepEqual(await service.refreshStatistics(["current"]), snapshot);
    assert.equal(await service.refreshStatistics(["legacy"]), null);
  });
  repository.close();
});

test("Reimport-Ziele werden nur online und nur für vorhandene GUIDs geladen", async () => {
  const userId = randomUUID();
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [], []), indexedDb: new IDBFactory() });
  const requested: string[][] = [];
  const service = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: {
      async rpc(name: string, payload: any) {
        assert.equal(name, "load_reimport_targets");
        requested.push(payload.p_guids);
        return { data: { notes: [], cards: [{ id: "card", noteId: "note", deckId: "deck", promptKey: "forward", ankiCardId: "17" }], noteTypeSources: [] }, error: null };
      },
    },
  });

  assert.deepEqual(await service.prepareReimport([]), { notes: [], cards: [], noteTypeSources: [] });
  assert.deepEqual((await service.prepareReimport(["guid-1"])).cards.map((card) => card.ankiCardId), ["17"]);
  await withNavigator({ onLine: false }, async () => {
    assert.deepEqual(await service.prepareReimport(["guid-2"]), { notes: [], cards: [], noteTypeSources: [] });
  });
  assert.deepEqual(requested, [["guid-1"]]);
  repository.close();
});

test("vorgeladene Nachbarkarten öffnen ohne weitere Anfrage und verfallen nach einer Änderung", async () => {
  const userId = randomUUID();
  const graphs = ["eins", "zwei"].map((key) => graph("deck-prefetch", key, key, "2026-08-17T09:00:00.000Z"));
  const deck = createCoreDeck({ id: "deck-prefetch", ownerId: userId, name: "Vorladen", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const state = workspace(userId, [deck], graphs.map((entry) => entry.note));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  const cloudRows = createCloudStateRows(state, userId);
  let requests = 0;
  const client = {
    async rpc(name: string, payload: any) {
      if (name !== "hydrate_account_cards") throw new Error(`Unerwartete RPC ${name}`);
      requests += 1;
      return { data: hydrateFrom(cloudRows, payload), error: null };
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });

  // Waits until the background prefetch has made all its requests.
  const settled = async () => { for (let last = -1; last !== requests;) { last = requests; await new Promise((resolve) => setTimeout(resolve, 20)); } };

  await withNavigator({ onLine: true }, async () => {
    service.prefetchCardGraph("card-zwei");
    await settled();
    const prepared = requests;
    assert.equal((await service.querySelectedCard(deck.id, "card-zwei"))?.note.id, "note-zwei");
    assert.equal(requests, prepared, "die Auswahl übernimmt den vorgeladenen Inhalt");

    service.prefetchCardGraph("card-eins");
    await settled();
    service.forgetPreparedGraphs();
    const afterForget = requests;
    assert.equal((await service.querySelectedCard(deck.id, "card-eins"))?.cardId, "card-eins");
    assert.ok(requests > afterForget, "nach einer Änderung wird der Inhalt neu gelesen");
    assert.equal(await service.querySelectedCard("anderer-stapel", "card-eins"), null);
    assert.equal(await service.querySelectedCard(deck.id, "card-geloescht"), null, "eine Karte, die die Cloud nicht kennt, ist nicht gefunden statt ein Ladefehler");
  });
  repository.close();
});

test("ein lokal erstellter, noch nicht hochgeladener Inhalt öffnet sich aus der Replica", async () => {
  const userId = randomUUID();
  const local = graph("deck-local", "local", "Lokal", "2026-08-17T09:00:00.000Z");
  const deck = createCoreDeck({ id: "deck-local", ownerId: userId, name: "Lokal", source: "manual", cards: local.cards });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], [local.note]), indexedDb: new IDBFactory() });
  const client = {
    async rpc(name: string) {
      if (name === "hydrate_account_cards") return { data: { cards: [], variants: [], notes: [] }, error: null };
      throw new Error(`Unerwartete RPC ${name}`);
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });

  await withNavigator({ onLine: true }, async () => {
    const loaded = await service.loadNoteGraph("note-local");
    assert.equal(loaded.note.id, "note-local");
    assert.deepEqual(loaded.cards.map((card) => card.id), ["card-local"]);
    await assert.rejects(service.loadNoteGraph("note-unbekannt"), /in der Cloud nicht mehr verfügbar/);
  });
});

test("eine noch nicht synchronisierte Variante übersteht das Nachladen des Inhalts aus der Cloud", async () => {
  const userId = randomUUID();
  const basic = graph("deck-variant", "variant", "Variante", "2026-08-17T09:00:00.000Z");
  const deck = createCoreDeck({ id: "deck-variant", ownerId: userId, name: "Varianten", source: "manual", cards: basic.cards });
  const state = workspace(userId, [deck], [basic.note]);
  const cloudRows = createCloudStateRows(state, userId);
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  await repository.updateCard("card-variant", (card) => addCardVariant(card, { id: "variant-lokal", front: "Lokale Umformulierung", back: "Antwort" }));
  // The card row reaches the cloud first; its answer row carries no variants and must not drop the pending one.
  repository.outbox.markFlushed(repository.outbox.listPending().filter((mutation) => mutation.table !== "card_variants").map((mutation) => mutation.id));
  await repository.applyCloudPage({ table: "cards", entities: [{ ...basic.cards[0], variants: [] }], reset: false });
  assert.deepEqual((await repository.loadCardBody("card-variant"))?.card.variants.map((variant) => variant.id), ["variant-lokal"]);
  const client = {
    async rpc(name: string, payload: any) {
      if (name === "hydrate_account_cards") return { data: hydrateFrom(cloudRows, payload), error: null };
      throw new Error(`Unerwartete RPC ${name}`);
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });

  await withNavigator({ onLine: true }, async () => {
    const loaded = await service.loadNoteGraph("note-variant");
    assert.deepEqual(loaded.cards[0].variants.map((variant) => variant.id), ["variant-lokal"]);
  });
  assert.deepEqual((await repository.loadCardBody("card-variant"))?.card.variants.map((variant) => variant.id), ["variant-lokal"]);
  assert.equal((await repository.listCatalogPage("deck-variant")).items[0].hasActiveVariants, true);
});

test("Parallele Stapelsuchen gehen in einer Anfrage und blättern je Stapel mit eigenem Cursor", async () => {
  const userId = randomUUID();
  const first = graph("deck-search-a", "search-a", "Gesucht A", "2026-08-17T09:00:00.000Z");
  const second = graph("deck-search-b", "search-b", "Gesucht B", "2026-08-17T09:00:00.000Z");
  const deckA = createCoreDeck({ id: "deck-search-a", ownerId: userId, name: "A", source: "manual", cards: first.cards });
  const deckB = createCoreDeck({ id: "deck-search-b", ownerId: userId, name: "B", source: "manual", cards: second.cards });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deckA, deckB], [first.note, second.note]), indexedDb: new IDBFactory() });
  // Ein noch unvollständiger Katalog sucht in der Cloud.
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 0 }]);
  const rowA = catalogRow((await repository.listCatalogPage(deckA.id)).items[0]);
  const rowB = catalogRow((await repository.listCatalogPage(deckB.id)).items[0]);
  const calls: Array<{ name: string; payload: any }> = [];
  const client = {
    async rpc(name: string, payload: any) {
      calls.push({ name, payload });
      if (name === "search_account_card_catalog") return { data: { groups: {
        [deckA.id]: { items: [rowA], totalCount: 51, hasMore: true, nextCursor: { sortValue: "a", id: rowA.id } },
        [deckB.id]: { items: [rowB], totalCount: 1, hasMore: false, nextCursor: null },
      } }, error: null };
      if (name === "list_account_card_catalog") return { data: { items: [], totalCount: null, hasMore: false, nextCursor: null }, error: null };
      throw new Error(`Unerwartete RPC ${name}`);
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });
  const request = { page: 0, pageSize: 50, query: "gesucht", sort: { field: "sortField", direction: "asc" } as const };
  const [pageA, pageB] = await withNavigator({ onLine: true }, () => Promise.all([
    service.queryCardPage({ ...request, deckId: deckA.id }),
    service.queryCardPage({ ...request, deckId: deckB.id }),
  ]));

  assert.deepEqual(calls.map((call) => call.name), ["search_account_card_catalog"]);
  assert.deepEqual(calls[0].payload.p_deck_ids, [deckA.id, deckB.id]);
  assert.deepEqual([pageA.totalCount, pageB.totalCount], [51, 1]);

  await withNavigator({ onLine: true }, () => service.queryCardPage({ ...request, deckId: deckA.id, page: 1 }));
  assert.equal(calls[1].name, "list_account_card_catalog");
  assert.deepEqual(calls[1].payload.p_cursor, { sortValue: "a", id: rowA.id }, "Stapel A blättert mit seinem eigenen Cursor weiter");
  assert.equal(calls[1].payload.p_include_total, false, "die bekannte Gesamtzahl wird nicht erneut gezählt");
});

test("viele fehlende Kartenkörper laden in bis zu vier gleichzeitigen 50er-Anfragen", async () => {
  const userId = randomUUID();
  const graphs = Array.from({ length: 230 }, (_value, index) => graph("deck-many", `many-${index}`, `Frage ${index}`, "2026-08-17T09:00:00.000Z"));
  const deck = createCoreDeck({ id: "deck-many", ownerId: userId, name: "Viele", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const state = workspace(userId, [deck], graphs.map((entry) => entry.note));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  const cloudRows = createCloudStateRows(state, userId);
  let inFlight = 0, maxInFlight = 0, requests = 0;
  const client = {
    async rpc(name: string, payload: any) {
      assert.equal(name, "hydrate_account_cards");
      requests++;
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { data: hydrateFrom(cloudRows, payload), error: null };
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });

  const ids = graphs.map((entry) => entry.cards[0].id);
  const bodies = await withNavigator({ onLine: true }, () => service.openCards(ids));

  assert.equal(requests, 5);
  assert.equal(maxInFlight, 4);
  assert.deepEqual(bodies.map((body) => body?.card.id), ids, "die Reihenfolge der Anfrage bleibt erhalten");
});

test("eine Änderung öffnet gespeicherte Karten ohne Zugriffsstempel und hydriert nur fehlende", async () => {
  const userId = randomUUID();
  const graphs = Array.from({ length: 4 }, (_value, index) => graph("deck-change", `change-${index}`, `Frage ${index}`, "2026-08-17T09:00:00.000Z"));
  const deck = createCoreDeck({ id: "deck-change", ownerId: userId, name: "Änderung", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const state = workspace(userId, [deck], graphs.map((entry) => entry.note));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  const cloudRows = createCloudStateRows(state, userId);
  const requested: string[][] = [];
  const client = { async rpc(_name: string, payload: any) {
    requested.push(payload.p_card_ids);
    return { data: hydrateFrom(cloudRows, payload), error: null };
  } };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });
  const ids = graphs.map((entry) => entry.cards[0].id);
  await withNavigator({ onLine: true }, () => service.openCards(ids.slice(0, 2)));
  const touched: string[][] = [];
  const touch = repository.touchCardBodies;
  repository.touchCardBodies = (cardIds, protectedUntil) => (touched.push(cardIds), touch(cardIds, protectedUntil));
  requested.length = 0;

  const bodies = await withNavigator({ onLine: true }, () => service.openCardsForChange(ids));

  assert.deepEqual(bodies.map((body) => body?.card.id), ids);
  assert.deepEqual(requested, [ids.slice(2)]);
  assert.deepEqual(touched, [ids.slice(2)]);
});

test("summary material loads beyond the first catalog page and deduplicates note owners", async () => {
  const userId = randomUUID();
  const graphs = Array.from({ length: 55 }, (_, index) => graph("deck-summary", String(index), String(index).padStart(3, "0"), CREATED_AT, { reverseDeckId: "deck-summary" }));
  const cards = graphs.flatMap(entry => entry.cards);
  const deck = createCoreDeck({ id: "deck-summary", ownerId: userId, name: "Zusammenfassung", source: "manual", cards });
  const state = workspace(userId, [deck], graphs.map(entry => entry.note));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  const cloudRows = createCloudStateRows(state, userId);
  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  const service = createWorkspaceHydrationService({ repository, mediaStore: null, client: {
    async rpc(name: string, payload: any) {
      assert.equal(name, "hydrate_account_cards");
      return { data: hydrateFrom(cloudRows, payload), error: null };
    },
  } });
  try {
    const loaded = await service.prepareContentDecks([deck.id, deck.id]);
    assert.equal(loaded.decks.length, 1);
    assert.equal(loaded.decks[0].cards.length, 110);
    assert.equal(loaded.notes.length, 55);
    assert.deepEqual(new Set(loaded.decks[0].cards.map(card => card.id)), new Set(cards.map(card => card.id)));
    assert.ok(loaded.notes.every(note => note.content.fields.length > 0));
    await assert.rejects(service.prepareContentDecks(["missing"]), /nicht mehr verfügbar/);
    const counts: number[] = [];
    await assert.rejects(service.prepareContentDecks([deck.id], { budget: (count) => { counts.push(count); if (count > 20) throw new Error("zu umfangreich"); } }), /zu umfangreich/);
    assert.deepEqual(counts, [25]);
  } finally { repository.close(); }
});

test("Prüfungsplanung übernimmt noch nicht synchronisierte Antworten statt des Serverstands", async () => {
  const userId = randomUUID();
  const learned = graph("deck-exam", "learned", "Frage", CREATED_AT);
  const deck = createCoreDeck({ id: "deck-exam", ownerId: userId, name: "Prüfung", source: "manual", cards: learned.cards });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], [learned.note]), indexedDb: new IDBFactory() });
  repository.recordReview(answerVariant(deck, "card-learned", null, "good", { now: "2026-08-20T08:00:00.000Z" }));
  const serverRow = { card_id: "card-learned", deck_id: "deck-exam", note_id: "note-learned", status: "active", state: "new", due_at: CREATED_AT, stability: 0, difficulty: 0, reps: 0, lapses: 0,
    interval_days: 0, learning_step_index: 0, last_reviewed_at: null, last_rating: null, study_revision: 0, active_variant_count: 0, created_at: CREATED_AT, stability_fast: 0 };
  const service = createWorkspaceHydrationService({ repository, mediaStore: null, client: { async rpc(name: string) { assert.equal(name, "list_account_card_study_states"); return { data: [serverRow], error: null }; } } });

  const { cards } = await service.loadExamPlanningData(["deck-exam"]);

  assert.equal(cards.length, 1);
  assert.notEqual(cards[0].study.state, "new");
  assert.equal(cards[0].study.lastRating, "good");
  repository.close();
});

test("ein vollständiger Katalog sucht lokal im replizierten Volltext, ohne Cloudanfrage", async () => {
  const userId = randomUUID();
  const local = graph("deck-full", "full", "Kurz", CREATED_AT);
  const deck = createCoreDeck({ id: "deck-full", ownerId: userId, name: "Voll", source: "manual", cards: local.cards });
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, [deck], [local.note]), indexedDb: new IDBFactory() });
  const searchText = "kurz mit innervation durch den nervus accessorius";
  await repository.applyCloudCatalogPages([{ table: "notes", entities: [{
    noteId: local.note.id, revision: local.note.revision + 1, contentRevision: local.note.contentRevision, preview: "Kurz", tagKeys: [], contentKind: "reveal",
    marked: false, noteTypeId: null, editedAt: CREATED_AT, searchText, searchFields: [], deletedAt: null,
  }], reset: false, cursor: 2 }]);
  await repository.completeCatalogReconciliation(2);
  const service = createWorkspaceHydrationService({
    repository,
    mediaStore: null,
    client: { rpc(name: string) { throw new Error(`Unerwartete RPC ${name}`); } },
  });

  const page = await withNavigator({ onLine: true }, () => service.queryCardPage({ deckId: deck.id, query: "accessorius", page: 0, pageSize: 50 }));

  assert.deepEqual(page.items.map((entry) => entry.id), local.cards.map((card) => card.id));
  assert.equal(page.totalCount, local.cards.length);
  assert.equal(page.limitedToLocalCatalog, false);
  repository.close();
});

test("mit vollständigem Katalog startet das Lernen ohne Katalogabruf und hydriert nur die erste Karte", async () => {
  const userId = randomUUID();
  const graphs = ["alpha", "beta"].map((name, index) => graph("deck-complete", name, name, `2026-08-17T0${8 + index}:00:00.000Z`));
  const deck = createCoreDeck({ id: "deck-complete", ownerId: userId, name: "Vollständig", source: "manual", cards: graphs.map((entry) => entry.cards[0]) });
  const state = workspace(userId, [deck], graphs.map((entry) => entry.note));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: state, indexedDb: new IDBFactory() });
  await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER);
  const cloudRows = createCloudStateRows(state, userId);
  const calls: string[] = [];
  const client = {
    async rpc(name: string, payload: any) {
      calls.push(name);
      if (name === "hydrate_account_cards") return { data: hydrateFrom(cloudRows, payload), error: null };
      throw new Error(`Unerwartete RPC ${name}`);
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });
  assert.equal(repository.getReplicaStatus().catalogCompleteness, "complete");

  const study = await withNavigator({ onLine: true }, () => service.prepareStudyWindow([deck.id], { now: "2026-08-17T10:00:00.000Z", timeZone: "UTC" }));

  assert.deepEqual(calls, ["hydrate_account_cards"]);
  assert.equal(study.cards.length, 1);
  repository.close();
});

test("der Lernstart holt die ersten Katalogseiten eines Teilbaums vier gleichzeitig statt nacheinander", async () => {
  const userId = randomUUID();
  const decks = Array.from({ length: 6 }, (_value, index) => createCoreDeck({ id: `deck-${index}`, name: `Stapel ${index}`, parentDeckId: index ? "deck-0" : null }));
  const repository = await createIndexedDbCoreRepository({ userId, initialState: workspace(userId, decks, []), indexedDb: new IDBFactory() as unknown as IDBFactory });
  let inFlight = 0, maxInFlight = 0, requests = 0;
  const client = {
    async rpc(name: string) {
      if (name !== "list_account_card_catalog") throw new Error(`Unerwartete RPC ${name}`);
      requests++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { data: { items: [], totalCount: 0, hasMore: false, nextCursor: null }, error: null };
    },
  };
  const service = createWorkspaceHydrationService({ client, repository, mediaStore: null });
  await withNavigator({ onLine: true }, () => service.prepareStudyWindow(decks.map((deck) => deck.id), { now: "2026-08-17T10:00:00.000Z", timeZone: "UTC" }));
  assert.equal(requests, 6);
  assert.equal(maxInFlight, 4);
  repository.close();
});
