import { noteTextIndex, normalizeCoreDeck, outdateVariantsOfChangedSource, planImportedNoteUpdate, type NoteTextIndex } from "./coreModel.ts";
import type { Card, Deck, DeckSettings, ImportVerificationScope, Note, ReviewEvent } from "./coreTypes.ts";
import { outboxMutation, stagedOutboxRows, writeOutboxRows, type OutboxMutationInput, type OutboxRowWrite } from "./indexedDbOutbox.ts";
import type { ImportGraphChunk, ImportMediaFile, NoteTypeSource } from "./apkgImport.ts";
import type { ImportSource, InterruptedImport } from "./creationWorkflow.ts";
import { sanitizedHtmlText } from "./htmlText.ts";
import { applyCatalogSummaryChanges, type OverviewCard } from "./indexedDbStudyCounts.ts";
import { insertEntityMutation, planEntityMutations } from "./syncMutationPlanner.ts";
import type { AccountStudyOverview } from "./workspaceReplica.ts";
import {
  STORE,
  INTERRUPTED_IMPORT_KEY,
  type NoteGraphChange,
  type StoredCard,
  type StoredCardCatalog,
  type StoredVariant,
  type WorkspaceDeckSummary,
  clearInterruptedImport,
  hydrateCard,
  requestResult,
  transactionDone,
  deckRecord,
  emptyDeckStudySummary,
  mutationId,
  noteGraphCatalogChanges,
  putNoteGraphs,
  readNoteGraphWrites,
} from "./indexedDbStore.ts";

export interface ReimportTargets {
  notes: Note[];
  cards: Array<{ id: string; noteId: string; deckId: string; promptKey: string; ankiCardId: string | null }>;
  noteTypeSources: Array<{ id: string; ankiNotetypeId: string }>;
}

export type ReimportMatches = Pick<ReimportTargets, "notes" | "cards">;

export interface StagedImportWrite {
  replacedRows: readonly OutboxRowWrite[];
  groupId: string | null;
  keptInsertIds: readonly string[];
  /** Null while the overview stays as it is. */
  studyOverview: AccountStudyOverview | null;
}

export interface ImportWriteResult {
  /** Decks the write created; with them the shell takes `updatedAt`. */
  decks?: WorkspaceDeckSummary[];
  catalogIds: string[];
  /** Absent when the shell keeps its time. */
  updatedAt?: string;
}

/** One write of the commit holds the replica's write queue, as a write of the replica itself does. */
export interface ImportWriteLease {
  /** The replica's decks when the queue was taken. */
  shellDecks: WorkspaceDeckSummary[];
  /** Puts the mutations into the in-memory outbox and moves the study overview; the transaction then writes the result. */
  stage(inputs: OutboxMutationInput[], overviewChanges: Array<{ before: OverviewCard | null; after: OverviewCard | null }>, referenceAt: string): Promise<StagedImportWrite>;
  /** `null` after a failed write; the staged mutations then stay pending in memory, as after any failed replica write. */
  release(written: ImportWriteResult | null): Promise<void>;
}

/** What the commit needs from the main thread: directly in this thread, through the worker protocol from a worker. */
export interface ImportCommitHost {
  lockWrites(): Promise<ImportWriteLease>;
  /** Cloud targets with one of the Anki GUIDs, and cloud cards of these notes and of the local notes `noteIds`. */
  reimportMatches(ankiGuids: string[], noteIds: string[]): Promise<ReimportMatches>;
  saveMedia(file: ImportMediaFile): Promise<void>;
  committedCards(count: number): Promise<void>;
}

export interface ImportCommitOptions {
  deckSettings: Partial<DeckSettings>;
  reimportTargets?: ReimportTargets;
  onMedia?: (file: ImportMediaFile) => Promise<void>;
  source?: ImportSource;
  resume?: boolean;
}

export interface ImportCommitSettings {
  userId: string;
  deckSettings: Partial<DeckSettings>;
  noteTypeSourceTargets: ReimportTargets["noteTypeSources"];
  source?: ImportSource;
  /**
   * Continues an interrupted import of the same package: cards it already took over still get their history. Otherwise,
   * as in Anki, only cards new to CoRe take over the package's review history.
   */
  resume: boolean;
}

export interface ImportCommitResult {
  scope: ImportVerificationScope;
  keptLocalEdits: number;
  /** Contents whose note in the package is older than the stored one; they stay as they are. */
  olderInPackage: number;
  missingInPackage: number;
}

const overviewCard = (row: StoredCardCatalog | null): OverviewCard | null => row && {
  deckId: row.deckId, deletedAt: row.deletedAt, reviewable: row.reviewable, dueAt: row.dueAt, scheduleState: row.scheduleState,
};

/** Writes the streamed graph into the replica; `database` is a connection of the thread that runs the commit. */
export async function runImportCommit(
  database: IDBDatabase,
  host: ImportCommitHost,
  graph: { cardCount: number; chunks: AsyncIterable<ImportGraphChunk> | Iterable<ImportGraphChunk> },
  { userId, deckSettings, noteTypeSourceTargets, source, resume }: ImportCommitSettings,
): Promise<ImportCommitResult> {
  const now = new Date().toISOString();
  const scope: ImportVerificationScope = { deckIds: [], noteTypeSourceIds: [], noteIds: [], cardIds: [], reviewEventIds: [] };
  const persistedDeckIds = new Map<string, string>();
  const persistedNoteTypeSourceIds = new Map<string, string>();
  const persistedCardIds = new Map<string, string>();
  let keptLocalEdits = 0;
  let olderInPackage = 0;
  let missingInPackage = 0;
  const targetSourceByAnkiId = new Map(noteTypeSourceTargets.map((target) => [target.ankiNotetypeId, target.id]));

  const record: InterruptedImport | null = source ? { ...source, deckIds: [], cardCount: graph.cardCount, committedCards: 0 } : null;
  const writeRecord = (transaction: IDBTransaction) => { if (record) transaction.objectStore(STORE.meta).put({ key: INTERRUPTED_IMPORT_KEY, value: { ...record } }); };
  if (record) {
    const transaction = database.transaction(STORE.meta, "readwrite");
    writeRecord(transaction);
    await transactionDone(transaction);
  }

  /** Entities and their outbox mutations change in one transaction while the replica's write queue waits. */
  const commitWrite = async (
    stores: string[],
    plan: (lease: ImportWriteLease) => Promise<{
      inputs: OutboxMutationInput[];
      overviewChanges?: Array<{ before: OverviewCard | null; after: OverviewCard | null }>;
      write: (transaction: IDBTransaction, catalogIds: string[], updatedAt: string) => Promise<void> | void;
      result: (updatedAt: string) => Omit<ImportWriteResult, "catalogIds">;
    }>,
  ) => {
    const lease = await host.lockWrites();
    try {
      const planned = await plan(lease);
      const updatedAt = new Date().toISOString();
      const inputs = planned.inputs.map((input) => ({ ...input, id: mutationId(), createdAt: updatedAt }));
      const staged = await lease.stage(inputs, planned.overviewChanges ?? [], updatedAt);
      const transaction = database.transaction([...new Set([...stores, STORE.outbox, STORE.syncMetadata])], "readwrite");
      const done = transactionDone(transaction);
      const catalogIds: string[] = [];
      await planned.write(transaction, catalogIds, updatedAt);
      if (staged.studyOverview) transaction.objectStore(STORE.syncMetadata).put({ key: "accountStudyOverview", value: staged.studyOverview });
      const outbox = transaction.objectStore(STORE.outbox);
      const keptInserts = new Set(staged.keptInsertIds);
      const mutations = inputs.map((input) => outboxMutation(userId, input, keptInserts.has(input.id)));
      writeOutboxRows(outbox, [...staged.replacedRows, ...stagedOutboxRows(staged.groupId, mutations)]);
      await done;
      await lease.release({ ...planned.result(updatedAt), catalogIds });
    } catch (error) {
      await lease.release(null);
      throw error;
    }
  };

  for await (const chunk of graph.chunks) {
    if (chunk.kind === "media") {
      await host.saveMedia(chunk.file);
      continue;
    }
    if (chunk.kind === "decks") {
      await commitWrite([STORE.decks, STORE.deckStudySummaries, STORE.meta], async ({ shellDecks }) => {
        const decks: WorkspaceDeckSummary[] = [];
        const inputs: OutboxMutationInput[] = [];
        const knownDecks = new Map(shellDecks.map((deck) => [deck.id, deck]));
        for (const incoming of chunk.decks) {
          const parentDeckId = incoming.parentDeckId ? persistedDeckIds.get(incoming.parentDeckId) ?? incoming.parentDeckId : null;
          const existing = shellDecks.find((deck) => deck.source === "anki-apkg" && (
            (incoming.ankiDeckId && deck.ankiDeckId === incoming.ankiDeckId)
            || (!incoming.ankiDeckId && !deck.ankiDeckId && (deck.parentDeckId ?? null) === parentDeckId && deck.name === incoming.name)
          ));
          // Reimport keeps the local name, parent, path and settings of an existing deck; a new deck continues the path
          // of its persisted parent, which may have been moved or renamed locally.
          const deck: WorkspaceDeckSummary = existing ?? {
            ...deckRecord(normalizeCoreDeck({
              id: incoming.id,
              ownerId: userId,
              name: incoming.name,
              source: "anki-apkg",
              ankiDeckId: incoming.ankiDeckId,
              parentDeckId,
              hierarchyPath: [...(parentDeckId ? knownDecks.get(parentDeckId)?.hierarchyPath ?? [] : []), incoming.name],
              deckSettings: incoming.appearance ? { ...deckSettings, appearance: incoming.appearance } : deckSettings,
              createdAt: now,
            })),
          };
          persistedDeckIds.set(incoming.id, deck.id);
          knownDecks.set(deck.id, deck);
          scope.deckIds.push(deck.id);
          if (!existing) {
            decks.push(deck);
            inputs.push(...planEntityMutations({}, { decks: [{ ...deck, cards: [], reviewEvents: [] } as Deck] }));
          }
        }
        if (record) record.deckIds = [...new Set(scope.deckIds)];
        return {
          inputs,
          write(transaction) {
            for (const deck of decks) {
              transaction.objectStore(STORE.decks).put(deck);
              transaction.objectStore(STORE.deckStudySummaries).put(emptyDeckStudySummary(deck.id));
            }
            writeRecord(transaction);
          },
          result: () => ({ decks, updatedAt: now }),
        };
      });
      continue;
    }
    if (chunk.kind === "note-type-sources") {
      const sources: Array<NoteTypeSource & { revision: number; createdAt: string; updatedAt: string }> = [];
      const read = database.transaction(STORE.noteTypeSources, "readonly");
      for (const incoming of chunk.values) {
        const local = await requestResult<Array<{ id: string }>>(read.objectStore(STORE.noteTypeSources).index("ankiNotetypeId").getAll(incoming.ankiNotetypeId));
        const id = local[0]?.id ?? targetSourceByAnkiId.get(incoming.ankiNotetypeId) ?? incoming.id;
        persistedNoteTypeSourceIds.set(incoming.id, id);
        sources.push({ ...incoming, id, revision: 1, createdAt: now, updatedAt: now });
        scope.noteTypeSourceIds.push(id);
      }
      await transactionDone(read);
      await commitWrite([STORE.noteTypeSources], async () => ({
        inputs: sources.map((source) => insertEntityMutation("note_type_sources", source)),
        write(transaction) { for (const source of sources) transaction.objectStore(STORE.noteTypeSources).put(source); },
        result: () => ({}),
      }));
      continue;
    }
    if (chunk.kind === "notes") {
      const ankiGuids = [...new Set(chunk.notes.flatMap((note) => note.ankiGuid ? [note.ankiGuid] : []))];
      const readGuids = database.transaction(STORE.notes, "readonly");
      const localByGuid = new Map(await Promise.all(ankiGuids.map(async (guid) => [guid, await requestResult<Note[]>(readGuids.objectStore(STORE.notes).index("ankiGuid").getAll(guid))] as const)));
      await transactionDone(readGuids);
      // Existing imports: local records first, cloud targets (loaded before the commit) for everything else.
      const targets = await host.reimportMatches(ankiGuids, [...localByGuid.values()].flat().map((note) => note.id));
      const targetNotesByGuid = new Map(targets.notes.flatMap((note) => note.ankiGuid ? [[note.ankiGuid, note] as const] : []));
      const targetCardsByNote = new Map<string, ReimportTargets["cards"]>();
      for (const card of targets.cards) targetCardsByNote.set(card.noteId, [...(targetCardsByNote.get(card.noteId) ?? []), card]);

      const read = database.transaction([STORE.cards, STORE.variants], "readonly");
      const changes: NoteGraphChange[] = [];
      const persistedNoteIds = new Map<string, string>();
      const olderNoteIds = new Set<string>();
      const incomingCardsByNote = new Map<string, Card[]>();
      for (const card of chunk.cards) incomingCardsByNote.set(card.noteId, [...(incomingCardsByNote.get(card.noteId) ?? []), card]);
      for (const incoming of chunk.notes) {
        const noteTypeSourceId = incoming.noteTypeSourceId ? persistedNoteTypeSourceIds.get(incoming.noteTypeSourceId) ?? incoming.noteTypeSourceId : null;
        const localMatches = incoming.ankiGuid ? localByGuid.get(incoming.ankiGuid) ?? [] : [];
        const existing = localMatches.find((note) => !note.deletedAt) ?? (incoming.ankiGuid ? targetNotesByGuid.get(incoming.ankiGuid) : undefined);
        const incomingCards = (incomingCardsByNote.get(incoming.id) ?? []).map((card) => ({ ...card, deckId: persistedDeckIds.get(card.deckId) ?? card.deckId }));
        if (!existing) {
          const note: Note = { ...incoming, userId, noteTypeSourceId };
          persistedNoteIds.set(incoming.id, note.id);
          changes.push({ previous: null, next: { note, cards: incomingCards } });
          for (const card of incomingCards) persistedCardIds.set(card.id, card.id);
          continue;
        }
        persistedNoteIds.set(incoming.id, existing.id);
        const update = planImportedNoteUpdate(existing, incoming, noteTypeSourceId, now);
        if (update.status === "older") {
          olderInPackage += 1;
          olderNoteIds.add(incoming.id);
          continue;
        }
        const { note, locallyEdited } = update;
        if (locallyEdited) keptLocalEdits += 1;
        const contentChanged = note.contentRevision > existing.contentRevision;
        const localCards = (await Promise.all((await requestResult<IDBValidKey[]>(read.objectStore(STORE.cards).index("noteId").getAllKeys(existing.id)))
          .map((id) => requestResult<StoredCard | undefined>(read.objectStore(STORE.cards).get(id)))))
          .filter((card): card is StoredCard => Boolean(card && !card.deletedAt));
        const knownCards = [...localCards, ...(targetCardsByNote.get(existing.id) ?? [])];
        const existingIds = new Map<string, string>();
        for (const card of knownCards) {
          if (card.ankiCardId) existingIds.set(`anki:${card.ankiCardId}`, card.id);
          existingIds.set(`key:${card.promptKey}`, card.id);
        }
        const newCards: Card[] = [];
        const matchedIds = new Set<string>();
        for (const card of incomingCards) {
          const matched = (card.ankiCardId ? existingIds.get(`anki:${card.ankiCardId}`) : undefined) ?? existingIds.get(`key:${card.promptKey}`);
          if (matched) {
            if (resume) persistedCardIds.set(card.id, matched);
            matchedIds.add(matched);
          } else if (!locallyEdited) {
            newCards.push({ ...card, noteId: existing.id });
            persistedCardIds.set(card.id, card.id);
          }
        }
        missingInPackage += new Set(knownCards.map((card) => card.id).filter((id) => !matchedIds.has(id))).size;
        // A replaced unedited content outdates the rephrasings of kept cards whose prompt changed, as an edit does;
        // a choice variant would otherwise show old option texts graded by the new correctness.
        const outdated: Array<{ previous: Card; next: Card }> = [];
        for (const stored of contentChanged ? localCards.filter((card) => matchedIds.has(card.id)) : []) {
          const previous = hydrateCard(stored, await requestResult<StoredVariant[]>(read.objectStore(STORE.variants).index("cardId").getAll(stored.id)));
          const next = outdateVariantsOfChangedSource(existing.content, incoming.content, previous, now);
          if (next !== previous) outdated.push({ previous, next });
        }
        if (note !== existing || newCards.length || outdated.length) {
          changes.push({ previous: { note: existing, cards: outdated.map((card) => card.previous) }, next: { note, cards: [...newCards, ...outdated.map((card) => card.next)] } });
        }
      }
      await transactionDone(read);
      // Raw field values are kept for every imported content; re-translation only touches unedited ones.
      const noteSources = chunk.noteSources.filter((source) => !olderNoteIds.has(source.noteId)).map((source) => ({
        noteId: persistedNoteIds.get(source.noteId) ?? source.noteId,
        noteTypeSourceId: persistedNoteTypeSourceIds.get(source.noteTypeSourceId) ?? source.noteTypeSourceId,
        fields: source.fields,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      }));
      // The search texts are taken before the write queue: they are the bulk of the work.
      const texts = new Map<Note, NoteTextIndex>();
      for (const { next } of changes) if (!next.note.deletedAt && !texts.has(next.note)) texts.set(next.note, noteTextIndex(next.note.content, sanitizedHtmlText));
      if (record) record.committedCards += chunk.cards.length;
      await commitWrite([
        STORE.notes, STORE.cards, STORE.variants, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.meta, STORE.noteSources,
      ], async () => {
        const rows = database.transaction([STORE.cardCatalog, STORE.variants], "readonly");
        const noteText = (note: Note) => texts.get(note) ?? noteTextIndex(note.content, sanitizedHtmlText);
        const overviewChanges = noteGraphCatalogChanges(await readNoteGraphWrites(rows, changes, noteText));
        await transactionDone(rows);
        return {
          inputs: [
            ...changes.length ? planEntityMutations(
              { notes: changes.flatMap((change) => change.previous ? [change.previous.note] : []), cards: changes.flatMap((change) => change.previous?.cards ?? []) },
              { notes: changes.map((change) => change.next.note), cards: changes.flatMap((change) => change.next.cards) },
            ) : [],
            ...noteSources.map((source) => insertEntityMutation("note_sources", source, source.noteId)),
          ],
          overviewChanges: overviewChanges.map(({ before, after }) => ({ before: overviewCard(before), after: overviewCard(after) })),
          async write(transaction, catalogIds, updatedAt) {
            // Read again: a cloud catalog page does not wait for this write queue and may have landed since.
            const writes = await readNoteGraphWrites(transaction, changes, noteText);
            putNoteGraphs(transaction, changes, writes, (id) => catalogIds.push(id));
            await applyCatalogSummaryChanges(transaction, noteGraphCatalogChanges(writes));
            if (changes.length) transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: updatedAt });
            for (const source of noteSources) transaction.objectStore(STORE.noteSources).put(source);
            writeRecord(transaction);
          },
          result: (updatedAt) => changes.length ? { updatedAt } : {},
        };
      });
      for (const change of changes) {
        scope.noteIds.push(change.next.note.id);
        // Kept cards with outdated variants may sit in a deck outside the import; only new cards are verified.
        const kept = new Set(change.previous?.cards.map((card) => card.id));
        for (const card of change.next.cards) if (!kept.has(card.id)) scope.cardIds.push(card.id);
      }
      await host.committedCards(chunk.cards.length);
      continue;
    }
    const events: ReviewEvent[] = chunk.values.flatMap((incoming) => {
      const cardId = persistedCardIds.get(incoming.cardId);
      if (!cardId) return [];
      return [{
        id: incoming.id,
        userId,
        deckId: "",
        cardId,
        variantId: null,
        rating: incoming.rating,
        answeredAt: incoming.answeredAt,
        responseTimeMs: incoming.responseTimeMs,
        schedulerBefore: incoming.schedulerBefore,
        schedulerAfter: incoming.schedulerAfter,
        flags: incoming.flags,
        createdAt: incoming.answeredAt,
      }];
    });
    const read = database.transaction([STORE.cards, STORE.reviewEvents], "readonly");
    const cards = await Promise.all(events.map((event) => requestResult<StoredCard | undefined>(read.objectStore(STORE.cards).get(event.cardId))));
    const existing = await Promise.all(events.map((event) => requestResult<IDBValidKey | undefined>(read.objectStore(STORE.reviewEvents).getKey(event.id))));
    await transactionDone(read);
    const newEvents = events
      .map((event, index) => ({ ...event, deckId: cards[index]?.deckId ?? "" }))
      .filter((event, index) => event.deckId && existing[index] == null);
    await commitWrite([STORE.reviewEvents], async () => ({
      inputs: newEvents.map((event) => insertEntityMutation("review_events", event)),
      write(transaction) { for (const event of newEvents) transaction.objectStore(STORE.reviewEvents).put(event); },
      result: () => ({}),
    }));
    scope.reviewEventIds.push(...newEvents.map((event) => event.id));
  }
  if (record) await clearInterruptedImport(database);

  return {
    scope: {
      deckIds: [...new Set(scope.deckIds)].sort(),
      noteTypeSourceIds: [...new Set(scope.noteTypeSourceIds)].sort(),
      noteIds: [...new Set(scope.noteIds)].sort(),
      cardIds: [...new Set(scope.cardIds)].sort(),
      reviewEventIds: [...new Set(scope.reviewEventIds)].sort(),
    },
    keptLocalEdits,
    olderInPackage,
    missingInPackage,
  };
}
