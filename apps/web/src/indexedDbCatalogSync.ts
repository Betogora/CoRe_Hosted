import type { Deck } from "#core/coreTypes.ts";
import type { CloudCatalogPage } from "#data/cloudRepository.ts";
import type { ReplicatedNoteTypeSource } from "#data/cloudRepositoryValidation.ts";
import { createMainThreadBudget } from "#core/mainThreadBudget.ts";
import type { SyncOutboxMutation } from "#data/syncEngine.ts";
import {
  bodyResidencyForRevision,
  catalogEntryWithNote,
  catalogNoteFields,
  pickCatalogNoteFields,
  type CardBodyResidencyRecord,
  type CardCatalogEntry,
  type CatalogNoteFields,
  type DeckStudySummary,
  type NoteIndexEntry,
  type OfflineDeckRecord,
} from "#core/workspaceReplica.ts";
import {
  STORE,
  type StoredCardCatalog,
  catalogEntry,
  requestResult,
  transactionDone,
  storedCatalogRecord,
  deckRecord,
} from "./indexedDbStore.ts";
import type { WorkspaceDeckSummary } from "#data/workspaceRepository.ts";

const CATALOG_ENTRY_STORES = [STORE.cardCatalog, STORE.noteIndex, STORE.cards, STORE.variants, STORE.bodyResidency, STORE.deckStudySummaries, STORE.offlineDecks, STORE.syncMetadata];

/** Object stores each catalog table writes; one call opens the union of the tables it applies. */
const CATALOG_PAGE_STORES: Record<CloudCatalogPage["table"], string[]> = {
  decks: [STORE.decks],
  note_type_sources: [STORE.noteTypeSources],
  deck_study_summaries: [STORE.deckStudySummaries],
  notes: CATALOG_ENTRY_STORES,
  cards: CATALOG_ENTRY_STORES,
  card_catalog: CATALOG_ENTRY_STORES,
};

const isEmpty = async (store: IDBObjectStore) => (await requestResult(store.getAllKeys(null, 1))).length === 0;

/**
 * Applies the tables of one catalog delta page in one transaction, in the given order. A card takes the fields of its
 * content from the same call, the replicated contents or its previous entry, whichever is newest; a changed content
 * rewrites the entries of its cards.
 */
export async function writeCloudCatalogPages(database: IDBDatabase, pages: CloudCatalogPage[], {
  pendingEntityMutation,
  pendingEntityIdsForTable,
  markCatalogChanged,
  markCatalogReset,
  applyReplicaCatalogChanges,
}: {
  pendingEntityMutation: (table: string, entityId: string) => SyncOutboxMutation | undefined;
  pendingEntityIdsForTable: (table: string) => string[];
  markCatalogChanged: (id: string) => void;
  markCatalogReset: () => void;
  applyReplicaCatalogChanges: (
    transaction: IDBTransaction,
    changes: ReadonlyArray<{ deckId: string; before: StoredCardCatalog | null; after: StoredCardCatalog | null }>,
    referenceAt?: string,
    updateOverview?: boolean,
  ) => Promise<void>;
}) {
  const tables = new Set(pages.map((page) => page.table));
  const transaction = database.transaction([...new Set(pages.flatMap((page) => CATALOG_PAGE_STORES[page.table]))], "readwrite");
  const done = transactionDone(transaction);
  const budget = createMainThreadBudget();
  // A request of an aborted transaction only reports "AbortError"; the transaction's error names the cause, e.g. a full quota.
  const settled = (pending: Promise<unknown>) => pending.catch(async (error: unknown) => {
    await done;
    throw error;
  });
  const write = (request: IDBRequest) => budget(() => settled(requestResult(request)));
  const readEach = async <T>(keys: readonly string[], read: (key: string) => IDBRequest<T>) => {
    const results: Array<Promise<T>> = [];
    for (const key of keys) {
      const result = requestResult(read(key));
      // Past a failed read the loop stops before Promise.all would handle the remaining reads.
      result.catch(() => undefined);
      results.push(result);
      await budget(() => settled(result));
    }
    return Promise.all(results);
  };
  // A pending local edit keeps its own, newer rows and text until its upload comes back.
  const withCards = tables.has("cards") || tables.has("card_catalog");
  const pendingCardIds = new Set(withCards ? pendingEntityIdsForTable("cards") : []);
  const pendingNoteIds = new Set(withCards || tables.has("notes") ? pendingEntityIdsForTable("notes") : []);
  const incomingNotes = new Map<string, NoteIndexEntry>();
  for (const page of pages) {
    if (page.table !== "notes") continue;
    for (const entry of page.entities as NoteIndexEntry[]) {
      if (!entry.deletedAt && !pendingNoteIds.has(entry.noteId)) incomingNotes.set(entry.noteId, entry);
    }
  }
  const incomingCardIds = new Set(pages.flatMap((page) => page.table === "cards" || page.table === "card_catalog" ? (page.entities as CardCatalogEntry[]).map((entity) => entity.id) : []));
  for (const page of pages) {
    if (page.table === "decks") {
      const entities = (page.entities as Deck[]).filter((entity) => !pendingEntityMutation("decks", entity.id));
      const store = transaction.objectStore(STORE.decks);
      if (page.reset) {
        const protectedRows = (await Promise.all(pendingEntityIdsForTable("decks").map((id) => requestResult<WorkspaceDeckSummary | undefined>(store.get(id))))).filter(Boolean);
        store.clear();
        for (const row of protectedRows) store.put(row);
      }
      for (const entity of entities) {
        if (entity.deletedAt) store.delete(entity.id);
        else store.put(deckRecord(entity));
      }
    } else if (page.table === "note_type_sources") {
      const store = transaction.objectStore(STORE.noteTypeSources);
      for (const source of page.entities as ReplicatedNoteTypeSource[]) {
        if (pendingEntityMutation("note_type_sources", source.id)) continue;
        if (source.deletedAt) store.delete(source.id);
        else store.put(source);
      }
    } else if (page.table === "deck_study_summaries") {
      const store = transaction.objectStore(STORE.deckStudySummaries);
      if (page.reset) store.clear();
      for (const entity of page.entities as DeckStudySummary[]) store.put(entity);
    } else if (page.table === "notes") {
      const noteStore = transaction.objectStore(STORE.noteIndex);
      const catalogStore = transaction.objectStore(STORE.cardCatalog);
      for (const entry of page.entities as NoteIndexEntry[]) {
        await write(entry.deletedAt ? noteStore.delete(entry.noteId) : noteStore.put(entry));
      }
      const notes = [...incomingNotes.values()];
      const rowsByNote = await isEmpty(catalogStore) ? [] : await readEach(notes.map((note) => note.noteId), (noteId) => catalogStore.index("noteId").getAll(noteId) as IDBRequest<StoredCardCatalog[]>);
      // Cards of the same call join the content themselves; a newer local edit keeps its own fields.
      const rewritten = rowsByNote.flatMap((rows, index) => rows
        .filter((row) => !incomingCardIds.has(row.id) && (row.noteRevision ?? 0) <= notes[index].revision)
        .map((row) => catalogEntryWithNote(catalogEntry(row), catalogNoteFields(notes[index]))));
      await applyCatalogEntries(rewritten, false);
    } else {
      // A content upload does not stamp its cards again, so a card row skipped here would not return; a pending content keeps only its own fields.
      const entities = (page.entities as CardCatalogEntry[]).filter((entity) => !pendingCardIds.has(entity.id) && (page.table === "cards" || !pendingNoteIds.has(entity.noteId)));
      const noteIds = [...new Set(entities.filter((entity) => !entity.deletedAt && !incomingNotes.has(entity.noteId)).map((entity) => entity.noteId))];
      const noteStore = transaction.objectStore(STORE.noteIndex);
      const storedNotes = await isEmpty(noteStore) ? [] : await readEach(noteIds, (noteId) => noteStore.get(noteId) as IDBRequest<NoteIndexEntry | undefined>);
      const notes = new Map(noteIds.map((noteId, index) => [noteId, storedNotes[index]]));
      await applyCatalogEntries(entities, page.reset, page.table === "cards"
        ? (entity, previous) => {
          const note = incomingNotes.get(entity.noteId) ?? notes.get(entity.noteId);
          const kept = previous?.noteId === entity.noteId ? pickCatalogNoteFields(catalogEntry(previous)) : null;
          const fields: CatalogNoteFields | null = note && (!kept || (!pendingNoteIds.has(entity.noteId) && (kept.noteRevision ?? 0) <= note.revision)) ? catalogNoteFields(note) : kept;
          return fields ? catalogEntryWithNote(entity, fields) : entity;
        }
        // A list page carries the preview only; the full text of the same content revision replaces it.
        : (entity, previous) => {
          const note = incomingNotes.get(entity.noteId) ?? notes.get(entity.noteId);
          if (previous?.noteId === entity.noteId && previous.noteRevision === entity.noteRevision) {
            return { ...entity, normalizedSearchText: previous.normalizedSearchText, searchFields: previous.searchFields };
          }
          return note && note.revision === entity.noteRevision ? { ...entity, normalizedSearchText: note.searchText, searchFields: note.searchFields } : entity;
        });
    }
  }
  await done;

  async function applyCatalogEntries(
    input: CardCatalogEntry[],
    reset: boolean,
    joinNote: (entity: CardCatalogEntry, previous: StoredCardCatalog | null) => CardCatalogEntry = (entity) => entity,
  ) {
    const catalogStore = transaction.objectStore(STORE.cardCatalog);
    const variantStore = transaction.objectStore(STORE.variants);
    const residencyStore = transaction.objectStore(STORE.bodyResidency);
    const offlineStore = transaction.objectStore(STORE.offlineDecks);
    if (reset) {
      const protectedRows = (await Promise.all(pendingEntityIdsForTable("cards").map((id) => requestResult<StoredCardCatalog | undefined>(catalogStore.get(id))))).filter(Boolean);
      catalogStore.clear(); markCatalogReset();
      for (const row of protectedRows) catalogStore.put(row);
    }
    // All reads of the page go out at once; the maps then follow the page's own writes.
    const ids = [...new Set(input.map((entity) => entity.id))];
    const deletedIds = [...new Set(input.filter((entity) => entity.deletedAt).map((entity) => entity.id))];
    // A first pull writes into empty stores; one key read each then replaces a read per row that would find nothing.
    const [catalogEmpty, residencyEmpty] = await Promise.all([isEmpty(catalogStore), isEmpty(residencyStore)]);
    const storedCatalogs = catalogEmpty ? [] : await readEach(ids, (id) => catalogStore.get(id) as IDBRequest<StoredCardCatalog | undefined>);
    const storedResidencies = residencyEmpty ? [] : await readEach(ids, (id) => residencyStore.get(id) as IDBRequest<CardBodyResidencyRecord | undefined>);
    const deletedVariantKeys = await readEach(deletedIds, (id) => variantStore.index("cardId").getAllKeys(id));
    const catalogs = new Map(ids.map((id, index) => [id, storedCatalogs[index] ?? null]));
    const residencies = new Map(ids.map((id, index) => [id, storedResidencies[index]]));
    const variantKeys = new Map(deletedIds.map((id, index) => [id, deletedVariantKeys[index]]));
    const referenceAt = new Date().toISOString();
    const catalogChanges: Array<{ deckId: string; before: StoredCardCatalog | null; after: StoredCardCatalog | null }> = [];
    const changedDeckIds = new Set<string>();
    let latest: IDBRequest | null = null;
    for (const incoming of input) {
      if (latest) await write(latest);
      const previousCatalog = catalogs.get(incoming.id)!;
      const entity = incoming.deletedAt ? incoming : joinNote(incoming, previousCatalog);
      if (!previousCatalog || previousCatalog.bodyRevision !== entity.bodyRevision || previousCatalog.studyRevision !== entity.studyRevision
        || previousCatalog.dependencyRevision !== entity.dependencyRevision || previousCatalog.deletedAt !== entity.deletedAt) {
        changedDeckIds.add(entity.deckId);
      }
      if (entity.deletedAt) {
        catalogChanges.push({ deckId: entity.deckId, before: previousCatalog, after: null });
        latest = catalogStore.delete(entity.id); markCatalogChanged(entity.id);
        transaction.objectStore(STORE.cards).delete(entity.id);
        residencyStore.delete(entity.id);
        for (const key of variantKeys.get(entity.id)!) variantStore.delete(key);
        catalogs.set(entity.id, null);
        residencies.set(entity.id, undefined);
        continue;
      }
      const catalog = storedCatalogRecord(entity);
      if (previousCatalog && previousCatalog.deckId !== catalog.deckId) catalogChanges.push({ deckId: previousCatalog.deckId, before: previousCatalog, after: null });
      catalogChanges.push({ deckId: catalog.deckId, before: previousCatalog?.deckId === catalog.deckId ? previousCatalog : null, after: catalog });
      latest = catalogStore.put(catalog); markCatalogChanged(catalog.id);
      catalogs.set(catalog.id, catalog);
      const residency = residencies.get(entity.id);
      if (residency && bodyResidencyForRevision(residency, entity) === "catalog-only") {
        const next: CardBodyResidencyRecord = { ...residency, state: "catalog-only", bodyRevision: entity.bodyRevision, studyRevision: entity.studyRevision, dependencyRevision: entity.dependencyRevision };
        residencyStore.put(next);
        residencies.set(entity.id, next);
      }
    }
    await applyReplicaCatalogChanges(transaction, catalogChanges, referenceAt, !reset);
    const deckIds = [...changedDeckIds];
    const downloads = await Promise.all(deckIds.map((deckId) => requestResult<OfflineDeckRecord | undefined>(offlineStore.get(deckId))));
    for (const download of downloads) {
      if (download?.state === "available") offlineStore.put({ ...download, state: "outdated", updatedAt: new Date().toISOString() });
    }
  }
}
