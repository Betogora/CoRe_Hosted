import type { Card, Note } from "#core/coreTypes.ts";
import type { SyncOutboxMutation } from "#data/syncEngine.ts";
import type { StoredOutboxRow } from "./indexedDbOutbox.ts";
import type { NoteTypeSource } from "./apkgImport.ts";
import {
  bodyResidencyForRevision,
  catalogEntryFromCard,
  catalogEntryWithNote,
  catalogFieldsOfNote,
  pickCatalogNoteFields,
  type BodyResidency,
  type CardBodyResidencyRecord,
  type NoteGraph,
  type OfflineCardManifestEntry,
  type OfflineDeckRecord,
  type OfflineMediaManifestEntry,
} from "#core/workspaceReplica.ts";
import {
  STORE,
  type StoredCard,
  type StoredVariant,
  type StoredCardCatalog,
  requestResult,
  transactionDone,
  iterateCursor,
  cardRecord,
  variantRecord,
  hydrateCard,
  catalogEntry,
  storedCatalogRecord,
  deckCatalogRange,
  residencyRecord,
  rewriteResidency,
  serializedBytes,
} from "./indexedDbStore.ts";

export async function readNotes(transaction: IDBTransaction, noteIds: string[]) {
  const store = transaction.objectStore(STORE.notes);
  const notes = await Promise.all([...new Set(noteIds)].map((id) => requestResult<Note | undefined>(store.get(id))));
  return new Map(notes.filter((note): note is Note => Boolean(note)).map((note) => [note.id, note]));
}

export async function readCardBodies(transaction: IDBTransaction, cardIds: string[]) {
  const cardStore = transaction.objectStore(STORE.cards);
  const [records, variants] = await Promise.all([
    Promise.all(cardIds.map((id) => requestResult<StoredCard | undefined>(cardStore.get(id)))),
    readVariants(transaction, cardIds),
  ]);
  return records.map((record, index) => record ? hydrateCard(record, variants[index]) : null);
}

function readVariants(transaction: IDBTransaction, cardIds: string[]) {
  const variantIndex = transaction.objectStore(STORE.variants).index("cardId");
  return Promise.all(cardIds.map((id) => requestResult<StoredVariant[]>(variantIndex.getAll(id))));
}

export function createCardBodies(database: IDBDatabase, {
  flushWrites,
  pendingEntityMutation,
  pendingEntityIdsForTable,
  markCatalogChanged,
  applyReplicaCatalogChange,
}: {
  flushWrites: () => Promise<void>;
  pendingEntityMutation: (table: string, entityId: string) => SyncOutboxMutation | undefined;
  pendingEntityIdsForTable: (table: string) => string[];
  markCatalogChanged: (id: string) => void;
  applyReplicaCatalogChange: (transaction: IDBTransaction, deckId: string, before: StoredCardCatalog | null, after: StoredCardCatalog | null) => Promise<void>;
}) {
  const missingCardBodyIds = async (cardIds: string[]) => {
    await flushWrites();
    const transaction = database.transaction([STORE.cardCatalog, STORE.cards, STORE.notes, STORE.bodyResidency], "readonly");
    const ids = [...new Set(cardIds.filter(Boolean))];
    const [catalogs, cards, residencies] = await Promise.all([
      Promise.all(ids.map((id) => requestResult<StoredCardCatalog | undefined>(transaction.objectStore(STORE.cardCatalog).get(id)))),
      Promise.all(ids.map((id) => requestResult<StoredCard | undefined>(transaction.objectStore(STORE.cards).get(id)))),
      Promise.all(ids.map((id) => requestResult<CardBodyResidencyRecord | undefined>(transaction.objectStore(STORE.bodyResidency).get(id)))),
    ]);
    const notes = await readNotes(transaction, cards.flatMap((card) => card ? [card.noteId] : []));
    await transactionDone(transaction);
    return ids.filter((_id, index) => {
      const catalog = catalogs[index];
      const card = cards[index];
      return !catalog || !card || !notes.has(card.noteId) || bodyResidencyForRevision(residencies[index], catalog) === "catalog-only";
    });
  };

  const markCardBodiesResident = async (cardIds: string[], state: Exclude<BodyResidency, "catalog-only">) => {
    await flushWrites();
    const transaction = database.transaction([STORE.cardCatalog, STORE.bodyResidency], "readwrite");
    const catalogs = await Promise.all([...new Set(cardIds.filter(Boolean))].map((id) => requestResult<StoredCardCatalog | undefined>(transaction.objectStore(STORE.cardCatalog).get(id))));
    for (const catalog of catalogs) if (catalog) transaction.objectStore(STORE.bodyResidency).put(residencyRecord(catalog, state));
    await transactionDone(transaction);
  };

  const touchCardBodies = async (cardIds: string[], protectedUntil: string | null = null) => {
    const transaction = database.transaction(STORE.bodyResidency, "readwrite");
    const store = transaction.objectStore(STORE.bodyResidency);
    const records = await Promise.all([...new Set(cardIds.filter(Boolean))].map((id) => requestResult<CardBodyResidencyRecord | undefined>(store.get(id))));
    const lastAccessedAt = new Date().toISOString();
    for (const record of records) if (record) store.put({ ...record, lastAccessedAt, protectedUntil: protectedUntil ?? record.protectedUntil ?? null });
    await transactionDone(transaction);
  };

  /** Resident cards with their contents in the given order; null where only the catalog entry is local. */
  const loadCardBodies = async (cardIds: string[]) => {
    await flushWrites();
    return readResidentBodies(cardIds);
  };

  /** Like `loadCardBodies`, without waiting for queued writes: for a write that reads first. */
  const readResidentBodies = async (cardIds: string[]): Promise<Array<{ card: Card; note: Note } | null>> => {
    const transaction = database.transaction([STORE.cards, STORE.variants, STORE.notes, STORE.cardCatalog, STORE.bodyResidency], "readonly");
    const [cards, catalogs, residencies] = await Promise.all([
      readCardBodies(transaction, cardIds),
      Promise.all(cardIds.map((id) => requestResult<StoredCardCatalog | undefined>(transaction.objectStore(STORE.cardCatalog).get(id)))),
      Promise.all(cardIds.map((id) => requestResult<CardBodyResidencyRecord | undefined>(transaction.objectStore(STORE.bodyResidency).get(id)))),
    ]);
    const notes = await readNotes(transaction, cards.flatMap((card) => card ? [card.noteId] : []));
    await transactionDone(transaction);
    return cards.map((card, index) => {
      const note = card ? notes.get(card.noteId) : undefined;
      const catalog = catalogs[index];
      if (!card || !note || (catalog && bodyResidencyForRevision(residencies[index], catalog) === "catalog-only")) return null;
      return { card, note };
    });
  };

  const loadCardBody = async (cardId: string) => (await loadCardBodies([cardId]))[0];

  const loadNotes = async (noteIds: string[]) => {
    await flushWrites();
    const transaction = database.transaction(STORE.notes, "readonly");
    const notes = await readNotes(transaction, noteIds.filter(Boolean));
    await transactionDone(transaction);
    return [...notes.values()];
  };

  // The renderer prepares each template object once, so an unchanged template is returned as the same object.
  const loadedNoteTypeSources = new Map<string, NoteTypeSource & { updatedAt: string }>();
  const loadNoteTypeSource = async (id: string): Promise<NoteTypeSource | null> => {
    await flushWrites();
    const transaction = database.transaction(STORE.noteTypeSources, "readonly");
    const source = await requestResult<(NoteTypeSource & { updatedAt: string }) | undefined>(transaction.objectStore(STORE.noteTypeSources).get(id));
    await transactionDone(transaction);
    if (!source) return null;
    const known = loadedNoteTypeSources.get(id);
    if (known?.updatedAt === source.updatedAt) return known;
    loadedNoteTypeSources.set(id, source);
    return source;
  };

  /** Contents with all their cards in the given order; null where a sibling the catalog knows is not resident. */
  const loadNoteGraphs = async (noteIds: string[]): Promise<Array<NoteGraph | null>> => {
    await flushWrites();
    const transaction = database.transaction([STORE.notes, STORE.cards, STORE.variants, STORE.cardCatalog], "readonly");
    const [notes, records, catalogRows] = await Promise.all([
      Promise.all(noteIds.map((id) => requestResult<Note | undefined>(transaction.objectStore(STORE.notes).get(id)))),
      Promise.all(noteIds.map((id) => requestResult<StoredCard[]>(transaction.objectStore(STORE.cards).index("noteId").getAll(id)))),
      Promise.all(noteIds.map((id) => requestResult<StoredCardCatalog[]>(transaction.objectStore(STORE.cardCatalog).index("noteId").getAll(id)))),
    ]);
    const variants = await readVariants(transaction, records.flat().map((record) => record.id));
    await transactionDone(transaction);
    let variantIndex = 0;
    const cards = records.map((noteRecords) => noteRecords.map((record) => hydrateCard(record, variants[variantIndex++])));
    return noteIds.map((_id, index) => {
      const note = notes[index];
      const cardIds = new Set(cards[index].map((card) => card.id));
      if (!note || catalogRows[index].some((row) => !row.deletedAt && !cardIds.has(row.id))) return null;
      return { note, cards: cards[index].filter((card) => !card.deletedAt) };
    });
  };

  const loadNoteGraph = async (noteId: string) => (await loadNoteGraphs([noteId]))[0];

  /**
   * Local changes still waiting for sync win, and so do acknowledged ones that a body fetched before them predates.
   * `resolved`: a conflict resolution, which wins even over local edits that raised the revision past it.
   */
  const applyHydratedBodies = async ({ cards, notes }: { cards: Card[]; notes: Note[] }, state: Exclude<BodyResidency, "catalog-only"> = "cached", { resolved = false } = {}) => {
    await flushWrites();
    const transaction = database.transaction([STORE.notes, STORE.cards, STORE.variants, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.syncMetadata], "readwrite");
    const noteStore = transaction.objectStore(STORE.notes), cardStore = transaction.objectStore(STORE.cards);
    const [storedNotes, storedCards] = await Promise.all([
      Promise.all(notes.map((note) => requestResult<Note | undefined>(noteStore.get(note.id)))),
      Promise.all(cards.map((card) => requestResult<StoredCard | undefined>(cardStore.get(card.id)))),
    ]);
    const freshNotes = notes.filter((note, index) => !pendingEntityMutation("notes", note.id) && (resolved || !((storedNotes[index]?.revision ?? 0) > note.revision)));
    for (const note of freshNotes) noteStore.put(note);
    const notesById = new Map(freshNotes.map((note) => [note.id, note]));
    const catalogStore = transaction.objectStore(STORE.cardCatalog);
    for (const [index, hydrated] of cards.entries()) {
      const stored = storedCards[index];
      if (pendingEntityMutation("cards", hydrated.id) || hydrated.deletedAt) continue;
      if (!resolved && stored && (stored.revision > hydrated.revision || stored.studyRevision > hydrated.studyRevision)) continue;
      // Variants still waiting for sync (e.g. a freshly generated AI variant) win over the cloud body.
      const variantStore = transaction.objectStore(STORE.variants);
      const storedVariants = await requestResult<StoredVariant[]>(variantStore.index("cardId").getAll(hydrated.id));
      const pendingVariants = storedVariants
        .filter((variant) => pendingEntityMutation("card_variants", variant.id))
        .map(({ deckId: _deckId, activeForSummary: _active, ...variant }) => variant);
      const card: Card = {
        ...hydrated,
        variants: [...hydrated.variants.filter((variant) => !pendingEntityMutation("card_variants", variant.id)), ...pendingVariants],
      };
      const note = notesById.get(card.noteId) ?? await requestResult<Note | undefined>(noteStore.get(card.noteId)) ?? null;
      const before = await requestResult<StoredCardCatalog | undefined>(catalogStore.get(card.id)) ?? null;
      const entry = catalogEntryFromCard(card, note, before);
      const catalog = storedCatalogRecord(!note && before ? catalogEntryWithNote(entry, pickCatalogNoteFields(catalogEntry(before))) : entry);
      await applyReplicaCatalogChange(transaction, card.deckId, before?.deckId === card.deckId ? before : null, catalog);
      if (before && before.deckId !== card.deckId) await applyReplicaCatalogChange(transaction, before.deckId, before, null);
      cardStore.put(cardRecord(card));
      catalogStore.put(catalog); markCatalogChanged(catalog.id);
      rewriteResidency(transaction, catalog, state);
      for (const variant of storedVariants) variantStore.delete(variant.id);
      for (const variant of card.variants) variantStore.put(variantRecord(variant, card.deckId));
    }
    // A conflict resolution does not stamp the content again, so no delta would bring its text to the other cards.
    if (resolved) {
      const residencyStore = transaction.objectStore(STORE.bodyResidency);
      const written = new Set(cards.map((card) => card.id));
      for (const note of freshNotes) {
        for (const before of await requestResult<StoredCardCatalog[]>(catalogStore.index("noteId").getAll(note.id))) {
          if (written.has(before.id)) continue;
          const catalog = storedCatalogRecord(catalogEntryWithNote(catalogEntry(before), catalogFieldsOfNote(note)));
          await applyReplicaCatalogChange(transaction, catalog.deckId, before, catalog);
          catalogStore.put(catalog); markCatalogChanged(catalog.id);
          const residency = await requestResult<CardBodyResidencyRecord | undefined>(residencyStore.get(catalog.id));
          if (residency?.dependencyRevision === before.dependencyRevision) residencyStore.put({ ...residency, dependencyRevision: catalog.dependencyRevision });
        }
      }
    }
    await transactionDone(transaction);
  };

  return {
    missingCardBodyIds,
    markCardBodiesResident,
    touchCardBodies,
    loadCardBody,
    loadCardBodies,
    readResidentBodies,
    loadNotes,
    loadNoteGraph,
    loadNoteGraphs,
    loadNoteTypeSource,
    applyHydratedBodies,
    async saveOfflineDeck(record: OfflineDeckRecord) {
      const transaction = database.transaction(STORE.offlineDecks, "readwrite");
      transaction.objectStore(STORE.offlineDecks).put({ ...record, id: record.deckId });
      await transactionDone(transaction);
    },
    async getOfflineDeck(deckId: string) {
      const transaction = database.transaction(STORE.offlineDecks, "readonly");
      const value = await requestResult<OfflineDeckRecord | undefined>(transaction.objectStore(STORE.offlineDecks).get(deckId));
      await transactionDone(transaction);
      return value ?? null;
    },
    async listOfflineDecks() {
      const transaction = database.transaction(STORE.offlineDecks, "readonly");
      const values = await requestResult<OfflineDeckRecord[]>(transaction.objectStore(STORE.offlineDecks).getAll());
      await transactionDone(transaction);
      return values;
    },
    async appendOfflineManifest(deckId: string, cards: OfflineCardManifestEntry[], media: OfflineMediaManifestEntry[], { reset = false }: { reset?: boolean } = {}) {
      const transaction = database.transaction(STORE.offlineManifests, "readwrite");
      const store = transaction.objectStore(STORE.offlineManifests);
      if (reset) for (const key of await requestResult<IDBValidKey[]>(store.index("deckId").getAllKeys(deckId))) store.delete(key);
      for (const card of cards) store.put({ id: `${deckId}\u0000card\u0000${card.id}`, deckId, kind: "card", value: card });
      for (const entry of media) store.put({ id: `${deckId}\u0000media\u0000${entry.sha1}`, deckId, kind: "media", value: entry });
      await transactionDone(transaction);
    },
    async readOfflineManifest(deckId: string) {
      const transaction = database.transaction(STORE.offlineManifests, "readonly");
      const rows = await requestResult<Array<{ kind: "card" | "media"; value: OfflineCardManifestEntry | OfflineMediaManifestEntry }>>(
        transaction.objectStore(STORE.offlineManifests).index("deckId").getAll(deckId),
      );
      await transactionDone(transaction);
      return {
        cards: rows.filter((row) => row.kind === "card").map((row) => row.value as OfflineCardManifestEntry),
        media: rows.filter((row) => row.kind === "media").map((row) => row.value as OfflineMediaManifestEntry),
      };
    },
    async clearOfflineManifest(deckId: string) {
      const transaction = database.transaction(STORE.offlineManifests, "readwrite");
      const store = transaction.objectStore(STORE.offlineManifests);
      for (const key of await requestResult<IDBValidKey[]>(store.index("deckId").getAllKeys(deckId))) store.delete(key);
      await transactionDone(transaction);
    },
    async removeOfflineDeck(deckId: string) {
      const transaction = database.transaction([STORE.offlineDecks, STORE.bodyResidency, STORE.offlineManifests], "readwrite");
      transaction.objectStore(STORE.offlineDecks).delete(deckId);
      const manifestStore = transaction.objectStore(STORE.offlineManifests);
      for (const key of await requestResult<IDBValidKey[]>(manifestStore.index("deckId").getAllKeys(deckId))) manifestStore.delete(key);
      const index = transaction.objectStore(STORE.bodyResidency).index("deckAccess");
      await iterateCursor<CardBodyResidencyRecord>(index.openCursor(IDBKeyRange.bound([deckId, "", ""], [deckId, "￿", "￿"])), (record) => {
        if (record.state === "downloaded") transaction.objectStore(STORE.bodyResidency).put({ ...record, state: "cached" });
      });
      await transactionDone(transaction);
    },
    async evictCachedCardBodies(bytesToFree: number, protectedCardIds: string[] = []) {
      await flushWrites();
      const protectedIds = new Set(protectedCardIds);
      const read = database.transaction([STORE.bodyResidency, STORE.outbox], "readonly");
      const [candidates, outboxRows] = await Promise.all([
        requestResult<CardBodyResidencyRecord[]>(read.objectStore(STORE.bodyResidency).index("stateAccess").getAll(IDBKeyRange.bound(["cached", "", ""], ["cached", "￿", "￿"]))),
        requestResult<StoredOutboxRow[]>(read.objectStore(STORE.outbox).getAll()),
      ]);
      await transactionDone(read);
      // An unsent change is sent from the replica's rows, so none of them may go. Other tabs share the replica but not their
      // outbox in memory; their stored changes count as well.
      const stored = outboxRows.flatMap((row) => "mutations" in row ? row.mutations : [row]).filter((mutation) => mutation.type === "entity-mutation");
      const pendingIds = (table: string) => new Set([...pendingEntityIdsForTable(table), ...stored.flatMap((mutation) => mutation.table === table && mutation.entityId ? [mutation.entityId] : [])]);
      const [pendingCards, pendingVariants, pendingNotes] = [pendingIds("cards"), pendingIds("card_variants"), pendingIds("notes")];
      let freedBytes = 0;
      let evictedCount = 0;
      for (const candidate of candidates) {
        if (freedBytes >= Math.max(0, bytesToFree)) break;
        if (protectedIds.has(candidate.id) || pendingCards.has(candidate.id) || (candidate.protectedUntil && Date.parse(candidate.protectedUntil) > Date.now())) continue;
        const transaction = database.transaction([STORE.cards, STORE.variants, STORE.notes, STORE.bodyResidency], "readwrite");
        const card = await requestResult<StoredCard | undefined>(transaction.objectStore(STORE.cards).get(candidate.id));
        const variants = await requestResult<StoredVariant[]>(transaction.objectStore(STORE.variants).index("cardId").getAll(candidate.id));
        if (card && !variants.some((variant) => pendingVariants.has(variant.id))) {
          freedBytes += serializedBytes(card) + serializedBytes(variants);
          transaction.objectStore(STORE.cards).delete(candidate.id);
          for (const variant of variants) transaction.objectStore(STORE.variants).delete(variant.id);
          transaction.objectStore(STORE.bodyResidency).put({ ...candidate, state: "catalog-only" });
          const siblings = await requestResult<IDBValidKey[]>(transaction.objectStore(STORE.cards).index("noteId").getAllKeys(card.noteId));
          if (!siblings.some((id) => id !== candidate.id) && !pendingNotes.has(card.noteId)) {
            const note = await requestResult<Note | undefined>(transaction.objectStore(STORE.notes).get(card.noteId));
            if (note) freedBytes += serializedBytes(note);
            transaction.objectStore(STORE.notes).delete(card.noteId);
          }
          evictedCount += 1;
        }
        await transactionDone(transaction);
        if (evictedCount % 25 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      return { freedBytes, evictedCount };
    },
    async getDeckBodyResidencySummary(deckId: string) {
      const transaction = database.transaction([STORE.cardCatalog, STORE.bodyResidency], "readonly");
      const total = await requestResult(transaction.objectStore(STORE.cardCatalog).index("deckSort").count(deckCatalogRange(deckId)));
      const residency = await requestResult<CardBodyResidencyRecord[]>(transaction.objectStore(STORE.bodyResidency).index("deckAccess").getAll(
        IDBKeyRange.bound([deckId, "", ""], [deckId, "￿", "￿"]),
      ));
      await transactionDone(transaction);
      return {
        total,
        cached: residency.filter((record) => record.state === "cached").length,
        downloaded: residency.filter((record) => record.state === "downloaded").length,
      };
    },
  };
}
