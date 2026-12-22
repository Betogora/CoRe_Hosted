import { type NoteTextIndex } from "./coreModel.ts";
import { stableId } from "./ids.ts";
import type { Card, CardVariant, Deck, Note, ReviewEvent } from "./coreTypes.ts";
import type { WorkspaceState } from "./coreWorkspace.ts";
import type { InterruptedImport } from "./creationWorkflow.ts";
import { normalizeUiPreferences } from "./uiPreferences.ts";
import {
  catalogEntryFromCard,
  type CatalogReviewHistory,
  withStudyEvents,
  type BodyResidency,
  type CardBodyResidencyRecord,
  type CardCatalogEntry,
  type DeckStudySummary,
  type NoteGraph,
  type ReplicaStatus,
} from "./workspaceReplica.ts";

const DATABASE_VERSION = 8;

const DATABASE_PREFIX = "core.workspace.entities.v5.";

export const STORE = Object.freeze({
  meta: "meta",
  decks: "decks",
  notes: "notes",
  cards: "cards",
  variants: "variants",
  reviewEvents: "reviewEvents",
  noteTypeSources: "noteTypeSources",
  noteSources: "noteSources",
  outbox: "outbox",
  syncMetadata: "syncMetadata",
  deckStudySummaries: "deckStudySummaries",
  cardCatalog: "cardCatalog",
  noteIndex: "noteIndex",
  bodyResidency: "bodyResidency",
  offlineDecks: "offlineDecks",
  offlineManifests: "offlineManifests",
  statisticsSnapshots: "statisticsSnapshots",
});

/** The replica store holding the current values of a cloud table; `note_sources` are keyed by their note. */
export const ENTITY_STORES: Readonly<Record<string, string>> = Object.freeze({
  decks: STORE.decks,
  notes: STORE.notes,
  cards: STORE.cards,
  card_variants: STORE.variants,
  note_type_sources: STORE.noteTypeSources,
  note_sources: STORE.noteSources,
  review_events: STORE.reviewEvents,
});

export const LOCAL_WRITE_CHUNK_SIZE = 250;

export const CATALOG_PAGE_LIMIT = 50;

export const NO_DUE_DATE = "9999-12-31T23:59:59.999Z";

export type StoredCard = Omit<Card, "variants">;

export type StoredVariant = CardVariant & { deckId: string; activeForSummary: 0 | 1 };

export interface StoredCardCatalog extends Omit<CardCatalogEntry, "reviewable" | "hasActiveVariants"> {
  reviewable: 0 | 1;
  hasActiveVariants: 0 | 1;
  dueSort: string;
}

export interface StoredReviewDayCounts {
  contextKey: string;
  timeZone?: string;
  dayStartHour: number;
  counts: Record<string, number>;
}

export type WorkspaceDeckSummary = Omit<Deck, "cards" | "reviewEvents">;

export interface WorkspaceShell {
  version?: number;
  profile: WorkspaceState["profile"];
  decks: WorkspaceDeckSummary[];
  updatedAt: string;
}

export interface NoteGraphChange {
  previous: NoteGraph | null;
  next: NoteGraph;
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB-Anfrage ist fehlgeschlagen."));
  });
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB-Transaktion ist fehlgeschlagen."));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB-Transaktion wurde abgebrochen."));
  });
}

export function iterateCursor<T>(request: IDBRequest<IDBCursorWithValue | null>, visit: (value: T) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error("IndexedDB-Cursor ist fehlgeschlagen."));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      visit(cursor.value as T);
      cursor.continue();
    };
  });
}

/** Deletes every row the cursor visits; `alsoDelete` receives each primary key before. */
export function deleteCursor(request: IDBRequest<IDBCursorWithValue | null>, alsoDelete?: (primaryKey: IDBValidKey) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error("Lokale Stapeldaten konnten nicht entfernt werden."));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      alsoDelete?.(cursor.primaryKey);
      cursor.delete();
      cursor.continue();
    };
  });
}

const PREFIXED_ID = /(?:deck|note|card|variant|review|note_type_source|summary|quiz|device)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const NAMED_ID = /^(review_(?:undo_)?)?(review_anki_[0-9a-f]{8}|review_world_capitals_[a-z0-9]+_\d{2}|manual_mutation_[0-9a-z]+_[0-9a-z]+|(?:deck|note|card)_world_capitals(?:_[a-z0-9_]+)?)$/;

function withUuids(value: unknown): unknown {
  if (typeof value === "string") {
    const named = NAMED_ID.exec(value);
    return named ? `${named[1] ?? ""}${stableId(named[2])}` : value.replace(PREFIXED_ID, (id) => stableId(id));
  }
  if (Array.isArray(value)) return value.map(withUuids);
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withUuids(entry)]));
  }
  return value;
}

/** Local learning documents of version 1 may still wait for their upload; they follow the outbox's mapping to UUIDs. */
export function rewriteIdsAsUuids(store: IDBObjectStore) {
  const request = store.getAll();
  request.onsuccess = () => {
    store.clear();
    for (const record of request.result) store.put(withUuids(record));
  };
}

type LegacyEntityMutation = { type: string; table: string | null; payload?: { entity?: any; tombstone?: boolean; deletedAt?: string } };

/**
 * Up to version 7 an entity mutation carried a copy of its entity. The rebuilt replica takes these copies as its rows, so
 * the mutation keeps only its reference and still sends the unsent change. Before version 7 the account's IDs were texts;
 * they became UUIDs derived from these texts (migration `20261213120000_ids_als_uuid.sql`), and unsent changes, keys
 * such as `review_<event>` included, follow the same mapping. All rows are read before any write, because a rewritten key
 * like `review_<uuid>` matches the pattern again.
 */
function keepOutboxReferences(transaction: IDBTransaction, oldVersion: number) {
  const outbox = transaction.objectStore(STORE.outbox);
  const request = outbox.getAll();
  request.onsuccess = () => {
    const rows = (request.result as Array<{ id: string; mutations?: LegacyEntityMutation[] }>).map((before) => ({ before, row: (oldVersion < 7 ? withUuids(before) : before) as typeof before }));
    const mutationsOf = (row: { mutations?: LegacyEntityMutation[] }) => row.mutations ?? [row as unknown as LegacyEntityMutation];
    const cardDecks = new Map<string, string>();
    for (const { row } of rows) for (const mutation of mutationsOf(row)) if (mutation.table === "cards" && mutation.payload?.entity) cardDecks.set(mutation.payload.entity.id, mutation.payload.entity.deckId);
    const reference = (mutation: LegacyEntityMutation) => {
      const entity = mutation.payload?.entity;
      if (mutation.type !== "entity-mutation" || !mutation.payload) return mutation;
      if (mutation.payload.tombstone || entity?.deletedAt) return { ...mutation, payload: { tombstone: true, deletedAt: mutation.payload.deletedAt ?? entity.deletedAt } };
      const store = ENTITY_STORES[mutation.table ?? ""];
      if (entity && store) transaction.objectStore(store).put(mutation.table === "card_variants" ? variantRecord(entity, cardDecks.get(entity.cardId) ?? "") : entity);
      return { ...mutation, payload: {} };
    };
    for (const { before, row } of rows) {
      const next = row.mutations ? { ...row, mutations: row.mutations.map(reference) } : reference(row as unknown as LegacyEntityMutation);
      if (row.id !== before.id) outbox.delete(before.id);
      outbox.put(next);
    }
  };
}

export function openDatabase(indexedDb: IDBFactory, userId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDb.open(`${DATABASE_PREFIX}${userId}`, DATABASE_VERSION);
    request.onupgradeneeded = (event) => {
      const database = request.result;
      // Older replicas start over from cursor 0 like a new device; only the outbox with the unsent changes stays.
      for (const name of [...database.objectStoreNames]) {
        if (name !== STORE.outbox) database.deleteObjectStore(name);
      }
      if (!database.objectStoreNames.contains(STORE.outbox)) {
        database.createObjectStore(STORE.outbox, { keyPath: "id" }).createIndex("createdAt", ["createdAt", "id"], { unique: false });
      } else {
        keepOutboxReferences(request.transaction!, event.oldVersion);
      }
      database.createObjectStore(STORE.noteIndex, { keyPath: "noteId" });
      database.createObjectStore(STORE.meta, { keyPath: "key" });
      database.createObjectStore(STORE.decks, { keyPath: "id" }).createIndex("parentDeckId", "parentDeckId", { unique: false });
      database.createObjectStore(STORE.notes, { keyPath: "id" }).createIndex("ankiGuid", "ankiGuid", { unique: false });
      const cards = database.createObjectStore(STORE.cards, { keyPath: "id" });
      cards.createIndex("noteId", "noteId", { unique: false });
      const variants = database.createObjectStore(STORE.variants, { keyPath: "id" });
      variants.createIndex("cardId", "cardId", { unique: false });
      variants.createIndex("deckId", "deckId", { unique: false });
      const events = database.createObjectStore(STORE.reviewEvents, { keyPath: "id" });
      events.createIndex("deckId", "deckId", { unique: false });
      events.createIndex("cardAnswered", ["cardId", "answeredAt", "id"], { unique: false });
      events.createIndex("deckAnswered", ["deckId", "answeredAt", "id"], { unique: false });
      database.createObjectStore(STORE.noteTypeSources, { keyPath: "id" }).createIndex("ankiNotetypeId", "ankiNotetypeId", { unique: false });
      database.createObjectStore(STORE.noteSources, { keyPath: "noteId" });
      database.createObjectStore(STORE.syncMetadata, { keyPath: "key" });
      const catalog = database.createObjectStore(STORE.cardCatalog, { keyPath: "id" });
      catalog.createIndex("noteId", "noteId", { unique: false });
      catalog.createIndex("deckSort", ["deckId", "sortText", "id"]);
      catalog.createIndex("deckDue", ["deckId", "dueSort", "id"]);
      catalog.createIndex("deckReviewDue", ["deckId", "reviewable", "scheduleState", "dueSort", "id"]);
      const residency = database.createObjectStore(STORE.bodyResidency, { keyPath: "id" });
      residency.createIndex("deckAccess", ["deckId", "lastAccessedAt", "id"], { unique: true });
      residency.createIndex("stateAccess", ["state", "lastAccessedAt", "id"], { unique: true });
      database.createObjectStore(STORE.offlineDecks, { keyPath: "id" });
      database.createObjectStore(STORE.offlineManifests, { keyPath: "id" }).createIndex("deckId", "deckId", { unique: false });
      database.createObjectStore(STORE.statisticsSnapshots, { keyPath: "id" });
      database.createObjectStore(STORE.deckStudySummaries, { keyPath: "deckId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Lokale Account-Datenbank konnte nicht geöffnet werden."));
    request.onblocked = () => reject(new Error("Die lokale Datenbank ist in einem anderen CoRe-Tab noch offen. Schließe die anderen Tabs und lade die Seite neu."));
  });
}

/** Every row of a deck in the catalog index `deckSort`: `[deckId]` sorts before them and `[deckId, []]` after them. */
export function deckCatalogRange(deckId: string) {
  return IDBKeyRange.bound([deckId], [deckId, []]);
}

export function cardRecord(card: Card): StoredCard {
  const { variants: _variants, ...record } = card;
  return record;
}

export function variantRecord(variant: CardVariant, deckId: string): StoredVariant {
  return { ...variant, deckId, activeForSummary: variant.isActive !== false && variant.qualityStatus === "active" && !variant.deletedAt ? 1 : 0 };
}

export function hydrateCard(record: StoredCard, variants: StoredVariant[] = []): Card {
  return { ...record, variants: variants.map(({ deckId: _deckId, activeForSummary: _active, ...variant }) => variant) };
}

export function storedCatalogRecord(entry: CardCatalogEntry): StoredCardCatalog {
  return {
    ...entry,
    normalizedSearchText: entry.normalizedSearchText.slice(0, 4_000),
    sortText: entry.sortText.slice(0, 128),
    dueSort: entry.dueAt ?? NO_DUE_DATE,
    reviewable: entry.reviewable ? 1 : 0,
    hasActiveVariants: entry.hasActiveVariants ? 1 : 0,
  };
}

export function catalogEntry(record: StoredCardCatalog): CardCatalogEntry {
  const { dueSort: _dueSort, ...entry } = record;
  return { ...entry, reviewable: record.reviewable === 1, hasActiveVariants: record.hasActiveVariants === 1 };
}

export function catalogRecordFor(card: Card, note: Note | null, history?: CatalogReviewHistory | null, text?: NoteTextIndex): StoredCardCatalog {
  return storedCatalogRecord(catalogEntryFromCard(card, note, history, text));
}

const later = (left: string, right: string) => Date.parse(right) > Date.parse(left) ? right : left;

/** Same input object, same result: an unchanged part keeps its identity on both sides of a change. */
function memoized<T extends object>(map: (value: T) => T) {
  const results = new Map<T, T>();
  return (value: T) => {
    if (!results.has(value)) results.set(value, map(value));
    return results.get(value)!;
  };
}

/**
 * The caller planned its changes on loaded cards, which another tab or the running session may have answered since.
 * Both sides of such a change take over the newer study state, so what the change itself edits stays the same.
 */
export async function withStoredStudies(transaction: IDBTransaction, changes: NoteGraphChange[]): Promise<NoteGraphChange[]> {
  const loaded = changes.flatMap(({ previous }) => previous?.cards ?? []);
  const rows = await Promise.all(loaded.map((card) => requestResult<StoredCard | undefined>(transaction.objectStore(STORE.cards).get(card.id))));
  const answered = new Map(rows.flatMap((row, index) => row && row.studyRevision > loaded[index].studyRevision ? [[row.id, row] as const] : []));
  if (!answered.size) return changes;
  const variantRows = await Promise.all([...answered.keys()].map((id) => requestResult<StoredVariant[]>(transaction.objectStore(STORE.variants).index("cardId").getAll(id))));
  const storedVariants = new Map(variantRows.flat().map((variant) => [variant.id, variant]));
  const currentVariants = memoized((variants: CardVariant[]) => variants.map((variant) => {
    const stored = storedVariants.get(variant.id);
    return stored ? { ...variant, performance: stored.performance, updatedAt: later(variant.updatedAt, stored.updatedAt) } : variant;
  }));
  const currentCard = memoized((card: Card) => {
    const stored = answered.get(card.id);
    return stored ? { ...card, study: stored.study, studyRevision: stored.studyRevision, updatedAt: later(card.updatedAt, stored.updatedAt), variants: currentVariants(card.variants) } : card;
  });
  const current = (graph: NoteGraph): NoteGraph => ({ note: graph.note, cards: graph.cards.map(currentCard) });
  return changes.map(({ previous, next }) => ({ previous: previous && current(previous), next: current(next) }));
}

export interface NoteGraphCardWrite {
  note: Note;
  card: Card;
  previous: Card | undefined;
  before: StoredCardCatalog | null;
  storedVariantKeys: IDBValidKey[];
  /** Null when the card or its content is deleted. */
  catalog: StoredCardCatalog | null;
}

// A deleted card's variants left the store, so a restored one writes them again.
const keepsVariants = (previous: Card | undefined, card: Card) => !card.deletedAt && !previous?.deletedAt && previous?.variants === card.variants && previous.deckId === card.deckId;

/**
 * Reads what writing the changes needs. A card handed back unchanged (same object, same content) is not written again;
 * a changed content rewrites the catalog rows of all its cards. All reads go out at once, so a mass action waits for one
 * round trip. Without `noteText` the catalog takes the search text from the DOM.
 */
export async function readNoteGraphWrites(transaction: IDBTransaction, changes: NoteGraphChange[], noteText?: (note: Note) => NoteTextIndex): Promise<NoteGraphCardWrite[]> {
  const catalogStore = transaction.objectStore(STORE.cardCatalog);
  const variantIndex = transaction.objectStore(STORE.variants).index("cardId");
  const entries = changes.flatMap(({ previous, next }) => {
    const noteChanged = previous?.note !== next.note;
    const unchanged = new Set(noteChanged ? [] : previous?.cards ?? []);
    return next.cards.filter((card) => !unchanged.has(card)).map((card) => ({ note: next.note, card, previous: previous?.cards.find((candidate) => candidate.id === card.id) }));
  });
  const [befores, variantKeys] = await Promise.all([
    Promise.all(entries.map(({ card }) => requestResult<StoredCardCatalog | undefined>(catalogStore.get(card.id)))),
    // Unchanged variants are the stored ones, also on a move to another deck, so they need no key lookup.
    Promise.all(entries.map(({ note, card, previous }) => !note.deletedAt && !card.deletedAt && previous?.variants === card.variants ? null : requestResult<IDBValidKey[]>(variantIndex.getAllKeys(card.id)))),
  ]);
  return entries.map((entry, index) => {
    const before = befores[index] ?? null;
    const deleted = Boolean(entry.card.deletedAt || entry.note.deletedAt);
    return { ...entry, before, storedVariantKeys: variantKeys[index] ?? [], catalog: deleted ? null : catalogRecordFor(entry.card, entry.note, before, noteText?.(entry.note)) };
  });
}

export function noteGraphCatalogChanges(writes: NoteGraphCardWrite[]) {
  return writes.flatMap(({ card, before, catalog }): Array<{ deckId: string; before: StoredCardCatalog | null; after: StoredCardCatalog | null }> => {
    if (!catalog) return before ? [{ deckId: before.deckId, before, after: null }] : [];
    return before && before.deckId !== card.deckId
      ? [{ deckId: before.deckId, before, after: null }, { deckId: card.deckId, before: null, after: catalog }]
      : [{ deckId: card.deckId, before, after: catalog }];
  });
}

/** Deleted contents and cards leave the replica; their soft-delete travels through the outbox. */
export function putNoteGraphs(transaction: IDBTransaction, changes: NoteGraphChange[], writes: NoteGraphCardWrite[], markCatalogChanged: (cardId: string) => void) {
  const catalogStore = transaction.objectStore(STORE.cardCatalog);
  const variantStore = transaction.objectStore(STORE.variants);
  for (const { previous, next } of changes) {
    if (next.note.deletedAt) transaction.objectStore(STORE.notes).delete(next.note.id);
    else if (previous?.note !== next.note) transaction.objectStore(STORE.notes).put(next.note);
  }
  for (const { card, previous, storedVariantKeys, catalog } of writes) {
    if (!catalog) {
      transaction.objectStore(STORE.cards).delete(card.id);
      catalogStore.delete(card.id); markCatalogChanged(card.id);
      transaction.objectStore(STORE.bodyResidency).delete(card.id);
      for (const key of storedVariantKeys) variantStore.delete(key);
      continue;
    }
    // A card handed back unchanged under a changed content keeps its stored record.
    if (previous !== card) transaction.objectStore(STORE.cards).put(cardRecord(card));
    catalogStore.put(catalog); markCatalogChanged(catalog.id);
    rewriteResidency(transaction, catalog);
    if (keepsVariants(previous, card)) continue;
    const nextVariantIds = new Set(card.variants.map((variant) => variant.id));
    for (const key of storedVariantKeys) if (!nextVariantIds.has(String(key))) variantStore.delete(key);
    for (const variant of card.variants) variantStore.put(variantRecord(variant, card.deckId));
  }
}

export function residencyRecord(
  catalog: Pick<StoredCardCatalog, "id" | "deckId" | "bodyRevision" | "studyRevision" | "dependencyRevision">,
  state: BodyResidency,
  now = new Date().toISOString(),
): CardBodyResidencyRecord {
  return {
    id: catalog.id,
    deckId: catalog.deckId,
    state,
    bodyRevision: catalog.bodyRevision,
    studyRevision: catalog.studyRevision,
    dependencyRevision: catalog.dependencyRevision,
    lastAccessedAt: now,
    protectedUntil: null,
  };
}

/**
 * Marks a written card body as resident for its new catalog row. A download within its deck and a study protection stay,
 * as the eviction relies on both; removing a deck download only finds the cards still in that deck. The read is not
 * awaited, so the write costs no extra round trip.
 */
export function rewriteResidency(transaction: IDBTransaction, catalog: StoredCardCatalog, state: Exclude<BodyResidency, "catalog-only"> = "cached") {
  const store = transaction.objectStore(STORE.bodyResidency);
  const read = store.get(catalog.id);
  read.onsuccess = () => {
    const previous = read.result as CardBodyResidencyRecord | undefined;
    const downloaded = previous?.state === "downloaded" && previous.deckId === catalog.deckId;
    store.put({ ...residencyRecord(catalog, downloaded ? "downloaded" : state), protectedUntil: previous?.protectedUntil ?? null });
  };
}

export function deckRecord(deck: Deck | WorkspaceDeckSummary): WorkspaceDeckSummary {
  const { cards: _cards, reviewEvents: _reviewEvents, ...record } = deck as Deck;
  return record;
}

export function serializedBytes(value: unknown): number {
  const serialized = JSON.stringify(value);
  return typeof TextEncoder === "undefined" ? serialized.length : new TextEncoder().encode(serialized).byteLength;
}

export function reviewHourKey(value: unknown) {
  const timestamp = new Date(String(value ?? ""));
  return Number.isNaN(timestamp.getTime()) ? null : timestamp.toISOString().slice(0, 13);
}

export function mutationId() {
  return `mutation_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function loadShell(database: IDBDatabase): Promise<WorkspaceShell | null> {
  const transaction = database.transaction([STORE.meta, STORE.decks], "readonly");
  const [metaRows, deckRows] = await Promise.all([
    requestResult<any[]>(transaction.objectStore(STORE.meta).getAll()),
    requestResult<WorkspaceDeckSummary[]>(transaction.objectStore(STORE.decks).getAll()),
  ]);
  await transactionDone(transaction);
  if (!metaRows.some((row) => row.key === "initialized")) return null;
  const meta = new Map(metaRows.map((row) => [row.key, row.value]));
  const profile = meta.get("profile");
  // A profile stored before a UI preference existed lacks it until the next cloud profile replaces it.
  return { version: 6, profile: { ...profile, uiPreferences: normalizeUiPreferences(profile?.uiPreferences) }, updatedAt: meta.get("updatedAt"), decks: deckRows };
}

export const INTERRUPTED_IMPORT_KEY = "interruptedImport";

export async function readInterruptedImport(database: IDBDatabase): Promise<InterruptedImport | null> {
  const transaction = database.transaction([STORE.meta, STORE.decks], "readonly");
  const entry = await requestResult<{ value: InterruptedImport } | undefined>(transaction.objectStore(STORE.meta).get(INTERRUPTED_IMPORT_KEY));
  const decks = await Promise.all((entry?.value.deckIds ?? []).map((id) => requestResult<WorkspaceDeckSummary | undefined>(transaction.objectStore(STORE.decks).get(id))));
  await transactionDone(transaction);
  if (!entry) return null;
  if (decks.some((deck) => deck && !deck.deletedAt)) return entry.value;
  await clearInterruptedImport(database);
  return null;
}

export async function clearInterruptedImport(database: IDBDatabase) {
  const transaction = database.transaction(STORE.meta, "readwrite");
  transaction.objectStore(STORE.meta).delete(INTERRUPTED_IMPORT_KEY);
  await transactionDone(transaction);
}

/** Only for a replica that was never initialized; rows an upgrade kept for unsent changes stay. */
export function writeState(database: IDBDatabase, state: WorkspaceState): Promise<void> {
  const storeNames = Object.values(STORE).filter((name) => name !== STORE.outbox);
  const transaction = database.transaction(storeNames, "readwrite");
  const meta = transaction.objectStore(STORE.meta);
  meta.put({ key: "initialized", value: true });
  meta.put({ key: "profile", value: state.profile });
  meta.put({ key: "updatedAt", value: state.updatedAt });
  const notesById = new Map(state.notes.map((note) => [note.id, note]));
  for (const note of state.notes) transaction.objectStore(STORE.notes).put(note);
  const summaries = new Map<string, DeckStudySummary>();
  const reviewHourCounts: Record<string, number> = {};
  const eventsByCardId = new Map<string, ReviewEvent[]>();
  for (const event of state.decks.flatMap((deck) => deck.reviewEvents)) {
    const events = eventsByCardId.get(event.cardId);
    if (events) events.push(event);
    else eventsByCardId.set(event.cardId, [event]);
  }
  for (const deck of state.decks) {
    transaction.objectStore(STORE.decks).put(deckRecord(deck));
    const summary = summaries.get(deck.id) ?? emptyDeckStudySummary(deck.id);
    for (const card of deck.cards) {
      const catalog = catalogRecordFor(card, notesById.get(card.noteId) ?? null, withStudyEvents(null, eventsByCardId.get(card.id) ?? []));
      const counts = catalogSummaryContribution(catalog);
      summary.totalCount += counts.totalCount;
      summary.newCount += counts.newCount;
      summary.learningCount += counts.learningCount;
      summary.matureCount += counts.matureCount;
      summary.suspendedCount += counts.suspendedCount;
      summary.activeVariantCount += counts.activeVariantCount;
      transaction.objectStore(STORE.cards).put(cardRecord(card));
      transaction.objectStore(STORE.cardCatalog).put(catalog);
      transaction.objectStore(STORE.bodyResidency).put(residencyRecord(catalog, "cached"));
      for (const variant of card.variants) transaction.objectStore(STORE.variants).put(variantRecord(variant, card.deckId));
    }
    summaries.set(deck.id, { ...summary, updatedAt: deck.updatedAt });
    for (const event of deck.reviewEvents) {
      transaction.objectStore(STORE.reviewEvents).put(event);
      const key = event.rating === "manual" ? null : reviewHourKey(event.answeredAt);
      if (key) reviewHourCounts[key] = (reviewHourCounts[key] ?? 0) + 1;
    }
  }
  for (const summary of summaries.values()) transaction.objectStore(STORE.deckStudySummaries).put(summary);
  transaction.objectStore(STORE.syncMetadata).put({ key: "reviewHourCounts", value: reviewHourCounts });
  transaction.objectStore(STORE.syncMetadata).put({
    key: "replicaStatus",
    value: {
      accountBaselineState: state.decks.length > 0 ? "nonempty" : "uninitialized",
      catalogCompleteness: state.decks.some((deck) => deck.cards.length > 0) ? "complete" : "empty",
      catalogCursor: 0,
      catalogServerCursor: 0,
    } satisfies ReplicaStatus,
  });
  return transactionDone(transaction);
}

export function emptyDeckStudySummary(deckId: string): DeckStudySummary {
  return { deckId, totalCount: 0, newCount: 0, learningCount: 0, matureCount: 0, suspendedCount: 0, activeVariantCount: 0, updatedAt: null };
}

export function catalogSummaryContribution(card: StoredCardCatalog | null) {
  const active = Boolean(card && !card.deletedAt);
  return {
    totalCount: active ? 1 : 0,
    newCount: active && card!.reviewable === 1 && card!.scheduleState === "new" ? 1 : 0,
    learningCount: active && card!.reviewable === 1 && ["learning", "relearning"].includes(card!.scheduleState) ? 1 : 0,
    matureCount: active && card!.reviewable === 1 && card!.maturityBand === "mature" ? 1 : 0,
    suspendedCount: active && card!.reviewable !== 1 ? 1 : 0,
    activeVariantCount: active ? card!.activeVariantCount : 0,
  };
}
