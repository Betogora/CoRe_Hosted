import { deriveNotePromptKeys, normalizeCoreDeck, outdateVariantsOfChangedSource, planImportedNoteUpdate, type NoteTextIndex } from "#core/coreModel.ts";
import type { ImportDeck, ImportReviewEvent, NoteSource, NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { Card, Deck, DeckSettings, ImportVerificationRepairScope, ImportVerificationScope, Note, ReviewEvent } from "#core/coreTypes.ts";
import { packagedScriptFiles, withEarlierScriptFiles } from "#core/originalLayout.ts";
import { insertEntityMutation, planEntityMutations } from "../syncMutationPlanner.ts";
import type { ImportSource, InterruptedImport, NoteGraphChange, ReimportTargets, WorkspaceDeckSummary } from "../workspaceRepository.ts";
import { putDecks, putNoteTypeSources, readDecks, touchShell, type ReplicaWrite } from "./replicaCatalog.ts";
import { writeNoteGraphs } from "./replicaNotes.ts";
import { stageMutations } from "./replicaOutbox.ts";
import { noteText, putMeta, readCards, readMeta, readNotes } from "./replicaRows.ts";
import { putReviewEvents } from "./replicaReviews.ts";
import { deckRecord } from "./replicaSnapshot.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

/** A translated package in the order it is stored; `texts` holds the search text of each content. */
export type ImportGraphChunk =
  | { kind: "decks"; decks: ImportDeck[] }
  | { kind: "note-type-sources"; values: NoteTypeSource[] }
  | { kind: "notes"; notes: Note[]; noteSources: NoteSource[]; cards: Card[]; texts?: NoteTextIndex[] }
  | { kind: "reviews"; values: ImportReviewEvent[] };

export interface ImportCommitSettings {
  cardCount: number;
  deckSettings: Partial<DeckSettings>;
  /** Cloud targets, loaded before the commit; local records go first. */
  reimportTargets?: ReimportTargets;
  /** Anki GUIDs of more than one note of the package, which Anki keeps apart. */
  sharedGuids: string[];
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

const INTERRUPTED_IMPORT_KEY = "interruptedImport";

const clearInterruptedImport = async (session: SqlSession) => { await session.all("DELETE FROM meta WHERE key = ?", [INTERRUPTED_IMPORT_KEY]); };

/** Null once none of the import's decks is left; there is nothing to complete then. */
export async function readInterruptedImport(session: SqlSession): Promise<InterruptedImport | null> {
  const record = await readMeta<InterruptedImport>(session, INTERRUPTED_IMPORT_KEY);
  if (!record) return null;
  const [[left]] = await session.all("SELECT count(*) FROM decks WHERE id IN (SELECT value FROM json_each(?))", [idList(record.deckIds)]);
  return left ? record : null;
}

const grouped = <T>(items: readonly T[], keyOf: (item: T) => string | null | undefined) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

/** Chunks of one transaction. Each transaction waits for the disk, and so does everything that waits for its end. */
const TRANSACTION_CHUNKS = 4;

/**
 * Stores a package chunk by chunk, each together with its outbox mutations. The first contents are stored at once so that
 * learning can begin; later chunks share a transaction until another call waits for the database or the next chunk is not
 * there yet, as the end of the package waits for its media.
 */
export async function runImportCommit(
  { write: transact, isAwaited }: { write<T>(work: (write: ReplicaWrite) => Promise<T>): Promise<T>; isAwaited(): Promise<boolean> },
  chunks: AsyncIterable<ImportGraphChunk>,
  { cardCount, deckSettings, reimportTargets, sharedGuids, source, resume }: ImportCommitSettings,
  onCommittedCards: (count: number) => void = () => {},
): Promise<ImportCommitResult> {
  const now = new Date().toISOString();
  const scope: ImportVerificationScope = { deckIds: [], noteTypeSourceIds: [], noteIds: [], cardIds: [], reviewEventIds: [] };
  const persistedDeckIds = new Map<string, string>();
  const persistedNoteTypeSourceIds = new Map<string, string>();
  const persistedCardIds = new Map<string, string>();
  const shared = new Set(sharedGuids);
  /** Stored notes stand for only one note of the package each. */
  const claimedNoteIds = new Set<string>();
  const counts = { keptLocalEdits: 0, olderInPackage: 0, missingInPackage: 0 };
  const targetSourceByAnkiId = new Map(reimportTargets?.noteTypeSources.map((target) => [target.ankiNotetypeId, target.id]));
  const targetNotesByGuid = grouped(reimportTargets?.notes ?? [], (note) => note.ankiGuid);
  const targetCardsByNote = grouped(reimportTargets?.cards ?? [], (card) => card.noteId);

  const record: InterruptedImport | null = source ? { ...source, deckIds: [], cardCount, committedCards: 0 } : null;
  const writeRecord = async (session: SqlSession) => { if (record) await putMeta(session, { [INTERRUPTED_IMPORT_KEY]: record }); };
  if (record) await transact(writeRecord);

  const commitDecks = async (write: ReplicaWrite, incomingDecks: readonly ImportDeck[]) => {
    const stored = await readDecks(write);
    const known = new Map(stored.map((deck) => [deck.id, deck]));
    const created: WorkspaceDeckSummary[] = [];
    for (const incoming of incomingDecks) {
      const parentDeckId = incoming.parentDeckId ? persistedDeckIds.get(incoming.parentDeckId) ?? incoming.parentDeckId : null;
      const existing = stored.find((deck) => deck.source === "anki-apkg" && (
        (incoming.ankiDeckId && deck.ankiDeckId === incoming.ankiDeckId)
        || (!incoming.ankiDeckId && !deck.ankiDeckId && (deck.parentDeckId ?? null) === parentDeckId && deck.name === incoming.name)
      ));
      // Reimport keeps the local name, parent, path and settings of an existing deck; a new deck continues the path of its
      // persisted parent, which may have been moved or renamed locally.
      const deck = existing ?? deckRecord(normalizeCoreDeck({
        id: incoming.id,
        ownerId: write.userId,
        name: incoming.name,
        source: "anki-apkg",
        ankiDeckId: incoming.ankiDeckId,
        parentDeckId,
        hierarchyPath: [...(parentDeckId ? known.get(parentDeckId)?.hierarchyPath ?? [] : []), incoming.name],
        deckSettings: incoming.appearance ? { ...deckSettings, appearance: incoming.appearance } : deckSettings,
        createdAt: now,
      }));
      persistedDeckIds.set(incoming.id, deck.id);
      known.set(deck.id, deck);
      scope.deckIds.push(deck.id);
      if (!existing) created.push(deck);
    }
    if (record) record.deckIds = [...new Set(scope.deckIds)];
    await putDecks(write, created);
    await touchShell(write, now);
    await writeRecord(write);
    await stageMutations(write, write.userId, planEntityMutations({}, { decks: created.map((deck) => ({ ...deck, cards: [], reviewEvents: [] } as Deck)) }), write.changes);
  };

  const commitNoteTypeSources = async (write: ReplicaWrite, values: readonly NoteTypeSource[]) => {
    const stored = new Map((await write.all("SELECT anki_id, id, json_extract(body, '$.config'), json_extract(body, '$.media') FROM note_type_sources WHERE anki_id IN (SELECT value FROM json_each(?))", [idList(values.map((incoming) => incoming.ankiNotetypeId))]))
      .map(([ankiId, id, config, media]) => [ankiId, { id: id as string, files: packagedScriptFiles({ config: JSON.parse(config as string | null ?? "null") }), media: JSON.parse(media as string | null ?? "null") as NoteTypeSource["media"] | null }]));
    const sources = values.map((incoming) => {
      const local = stored.get(incoming.ankiNotetypeId);
      const id = local?.id ?? targetSourceByAnkiId.get(incoming.ankiNotetypeId) ?? incoming.id;
      persistedNoteTypeSourceIds.set(incoming.id, id);
      const config = id === incoming.id ? incoming.config : withEarlierScriptFiles(incoming.config, local?.files ?? null);
      // Notes that the package lacks may still need a file of the earlier one.
      const media = local?.media ? { media: { ...local.media, ...incoming.media } } : {};
      return { ...incoming, ...media, id, config, revision: 1, createdAt: now, updatedAt: now };
    });
    scope.noteTypeSourceIds.push(...sources.map((entry) => entry.id));
    await putNoteTypeSources(write, sources);
    await stageMutations(write, write.userId, sources.map((entry) => insertEntityMutation("note_type_sources", entry.id)), write.changes);
  };

  const commitNotes = async (write: ReplicaWrite, chunk: Extract<ImportGraphChunk, { kind: "notes" }>) => {
    const guids = chunk.notes.flatMap((note) => note.ankiGuid ? [note.ankiGuid] : []);
    const localNoteIds = (await write.all("SELECT id FROM notes WHERE deleted = 0 AND body IS NOT NULL AND anki_guid IN (SELECT value FROM json_each(?))", [idList(guids)])).map(([id]) => id as string);
    const localByGuid = grouped([...(await readNotes(write, localNoteIds)).values()], (note) => note.ankiGuid);
    const localCardRows = (await write.all("SELECT id, note_id FROM cards WHERE note_id IN (SELECT value FROM json_each(?))", [idList(localNoteIds)])).map(([id, noteId]) => ({ id: id as string, noteId: noteId as string }));
    const localCardsByNote = grouped([...(await readCards(write, localCardRows.map((row) => row.id))).values()], (card) => card.noteId);
    const localCardRowsByNote = grouped(localCardRows, (row) => row.noteId);
    const incomingCardsByNote = grouped(chunk.cards, (card) => card.noteId);
    const planned: NoteGraphChange[] = [];
    const persistedNoteIds = new Map<string, string>();
    const olderNoteIds = new Set<string>();
    const texts = new Map(chunk.texts?.map((text, index) => [chunk.notes[index].content, text]));
    for (const incoming of chunk.notes) {
      const noteTypeSourceId = incoming.noteTypeSourceId ? persistedNoteTypeSourceIds.get(incoming.noteTypeSourceId) ?? incoming.noteTypeSourceId : null;
      const incomingCards = (incomingCardsByNote.get(incoming.id) ?? []).map((card) => ({ ...card, deckId: persistedDeckIds.get(card.deckId) ?? card.deckId }));
      const candidates = incoming.ankiGuid ? [...(localByGuid.get(incoming.ankiGuid) ?? []), ...(targetNotesByGuid.get(incoming.ankiGuid) ?? [])].filter((note) => !claimedNoteIds.has(note.id)) : [];
      let existing = candidates.at(0);
      if (candidates.length > 1 || shared.has(incoming.ankiGuid ?? "")) {
        const ankiCardIds = new Set(incomingCards.map((card) => card.ankiCardId));
        const fields = JSON.stringify(incoming.content.fields);
        // The stored note of a shared GUID may belong to a later one of the package.
        existing = candidates.find((note) => [...(localCardsByNote.get(note.id) ?? []), ...(targetCardsByNote.get(note.id) ?? [])].some((card) => card.ankiCardId && ankiCardIds.has(card.ankiCardId)))
          ?? candidates.find((note) => JSON.stringify(note.content.fields) === fields) ?? (shared.has(incoming.ankiGuid ?? "") ? undefined : existing);
      }
      claimedNoteIds.add(existing?.id ?? incoming.id);
      if (!existing) {
        persistedNoteIds.set(incoming.id, incoming.id);
        planned.push({ previous: null, next: { note: { ...incoming, userId: write.userId, noteTypeSourceId }, cards: incomingCards } });
        for (const card of incomingCards) persistedCardIds.set(card.id, card.id);
        continue;
      }
      persistedNoteIds.set(incoming.id, existing.id);
      const localCards = localCardsByNote.get(existing.id) ?? [];
      const knownCards = [...localCards, ...(targetCardsByNote.get(existing.id) ?? [])];
      const existingIds = new Map<string, string>();
      for (const card of knownCards) {
        if (card.ankiCardId) existingIds.set(`anki:${card.ankiCardId}`, card.id);
        existingIds.set(`key:${card.promptKey}`, card.id);
      }
      const matchOf = (card: Card) => (card.ankiCardId ? existingIds.get(`anki:${card.ankiCardId}`) : undefined) ?? existingIds.get(`key:${card.promptKey}`);
      // A card goes with its prompt. One that the package names differently takes the new name; if another would lose its
      // prompt, the stored content stays.
      const asked = new Set(deriveNotePromptKeys(incoming.content));
      const strayIds = new Set(knownCards.flatMap((card) => asked.has(card.promptKey) ? [] : [card.id]));
      const newKeys = new Map<string, string>();
      if (strayIds.size) {
        const localIds = new Set(localCards.map((card) => card.id));
        for (const card of incomingCards) {
          const matched = matchOf(card);
          if (matched && strayIds.has(matched) && localIds.has(matched) && asked.has(card.promptKey) && !existingIds.has(`key:${card.promptKey}`)) newKeys.set(matched, card.promptKey);
        }
      }
      const knownIds = new Set(knownCards.map((card) => card.id));
      const keepContent = [...strayIds].some((id) => !newKeys.has(id))
        // Offline, a card listed here without its body may ask anything.
        || (localCardRowsByNote.get(existing.id) ?? []).some((row) => !knownIds.has(row.id));
      const update = planImportedNoteUpdate(existing, incoming, noteTypeSourceId, now, keepContent);
      if (update.status === "older") {
        counts.olderInPackage += 1;
        olderNoteIds.add(incoming.id);
        continue;
      }
      const { note, locallyEdited } = update;
      if (locallyEdited) counts.keptLocalEdits += 1;
      const newCards: Card[] = [];
      const matchedIds = new Set<string>();
      for (const card of incomingCards) {
        const matched = matchOf(card);
        if (matched) {
          if (resume) persistedCardIds.set(card.id, matched);
          matchedIds.add(matched);
        } else if (!locallyEdited && !keepContent) {
          newCards.push({ ...card, noteId: existing.id });
          persistedCardIds.set(card.id, card.id);
        }
      }
      counts.missingInPackage += [...knownIds].filter((id) => !matchedIds.has(id)).length;
      // A replaced unedited content outdates the rephrasings of kept cards whose prompt changed, as an edit does; a choice
      // variant would otherwise show old option texts graded by the new correctness.
      const changedCards = (note.contentRevision > existing.contentRevision ? localCards.filter((card) => matchedIds.has(card.id)) : [])
        .map((previous) => {
          const next = outdateVariantsOfChangedSource(existing.content, incoming.content, previous, now);
          const promptKey = newKeys.get(previous.id);
          return { previous, next: promptKey ? { ...next, promptKey, revision: previous.revision + 1, updatedAt: now } : next };
        })
        .filter(({ previous, next }) => next !== previous);
      if (note !== existing || newCards.length || changedCards.length) {
        planned.push({ previous: { note: existing, cards: changedCards.map((card) => card.previous) }, next: { note, cards: [...newCards, ...changedCards.map((card) => card.next)] } });
      }
    }
    // Raw field values are kept for every imported content; re-translation only touches unedited ones.
    const noteSources = chunk.noteSources.filter((entry) => !olderNoteIds.has(entry.noteId)).map((entry) => ({
      noteId: persistedNoteIds.get(entry.noteId) ?? entry.noteId,
      noteTypeSourceId: persistedNoteTypeSourceIds.get(entry.noteTypeSourceId) ?? entry.noteTypeSourceId,
      fields: entry.fields,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    }));
    if (record) record.committedCards += chunk.cards.length;
    await writeNoteGraphs(write, planned, (note) => texts.get(note.content) ?? noteText(note));
    await write.run("INSERT INTO note_sources(note_id, body) VALUES(?, ?) ON CONFLICT(note_id) DO UPDATE SET body = excluded.body", noteSources.map((entry) => [entry.noteId, JSON.stringify(entry)]));
    await stageMutations(write, write.userId, noteSources.map((entry) => insertEntityMutation("note_sources", entry.noteId)), write.changes);
    await writeRecord(write);
    for (const { previous, next } of planned) {
      scope.noteIds.push(next.note.id);
      // Changed cards may sit in a deck outside the import; only new cards are verified.
      const kept = new Set(previous?.cards.map((card) => card.id));
      for (const card of next.cards) if (!kept.has(card.id)) scope.cardIds.push(card.id);
    }
  };

  const commitReviews = async (write: ReplicaWrite, values: readonly ImportReviewEvent[]) => {
    const matched = values.flatMap((incoming) => persistedCardIds.has(incoming.cardId) ? [{ ...incoming, cardId: persistedCardIds.get(incoming.cardId)! }] : []);
    const deckIds = new Map((await write.all("SELECT id, deck_id FROM cards WHERE id IN (SELECT value FROM json_each(?))", [idList(matched.map((event) => event.cardId))])).map(([id, deckId]) => [id, deckId as string]));
    const known = new Set((await write.all("SELECT id FROM review_events WHERE id IN (SELECT value FROM json_each(?))", [idList(matched.map((event) => event.id))])).map(([id]) => id));
    const events = matched.filter((event) => deckIds.has(event.cardId) && !known.has(event.id)).map((event): ReviewEvent => ({
      id: event.id,
      userId: write.userId,
      deckId: deckIds.get(event.cardId)!,
      cardId: event.cardId,
      variantId: null,
      rating: event.rating,
      answeredAt: event.answeredAt,
      responseTimeMs: event.responseTimeMs,
      schedulerBefore: event.schedulerBefore as ReviewEvent["schedulerBefore"],
      schedulerAfter: event.schedulerAfter as ReviewEvent["schedulerAfter"],
      flags: event.flags,
      createdAt: event.answeredAt,
    }));
    await putReviewEvents(write, events);
    await stageMutations(write, write.userId, events.map((event) => insertEntityMutation("review_events", event.id)), write.changes);
    scope.reviewEventIds.push(...events.map((event) => event.id));
  };

  const queue = chunks[Symbol.asyncIterator]();
  let upcoming = queue.next();
  let started = false;
  try {
    for (let next = await upcoming; !next.done; next = await upcoming) {
      let storedCards = 0;
      await transact(async (write) => {
        for (let count = 1; ; count += 1) {
          const chunk = next.value as ImportGraphChunk;
          if (chunk.kind === "decks") await commitDecks(write, chunk.decks);
          else if (chunk.kind === "note-type-sources") await commitNoteTypeSources(write, chunk.values);
          else if (chunk.kind === "notes") await commitNotes(write, chunk);
          else await commitReviews(write, chunk.values);
          if (chunk.kind === "notes") storedCards += chunk.cards.length;
          let arrived: typeof next | null = null;
          upcoming = queue.next();
          upcoming.then((result) => { arrived = result; }, () => undefined);
          if (await isAwaited() || !started && storedCards || count === TRANSACTION_CHUNKS || !arrived || (arrived as typeof next).done) return;
          next = arrived;
        }
      });
      if (!storedCards) continue;
      started = true;
      onCommittedCards(storedCards);
    }
  } finally {
    // Not awaited: the request already sent may stay unanswered.
    void queue.return?.();
  }
  if (record) await transact(clearInterruptedImport);
  const unique = (ids: readonly string[]) => [...new Set(ids)].sort();
  return {
    scope: {
      deckIds: unique(scope.deckIds),
      noteTypeSourceIds: unique(scope.noteTypeSourceIds),
      noteIds: unique(scope.noteIds),
      cardIds: unique(scope.cardIds),
      reviewEventIds: unique(scope.reviewEventIds),
    },
    ...counts,
  };
}

/** Queues an import's rows again; safe, as the cloud matches existing rows idempotently. */
export async function requeueImport(write: ReplicaWrite, scope: ImportVerificationScope, repairScope: ImportVerificationRepairScope | null) {
  const target = (key: keyof ImportVerificationScope) => [...new Set(repairScope ? repairScope[key] ?? [] : scope[key])];
  const existing = async (table: string, key: string, ids: readonly string[], condition = "") => new Set((await write.all(`SELECT ${key} FROM ${table} WHERE ${key} IN (SELECT value FROM json_each(?))${condition}`, [idList(ids)])).map(([id]) => id as string));
  const required = [
    ["note_type_sources", "note_type_sources", target("noteTypeSourceIds"), ""],
    ["decks", "decks", target("deckIds"), ""],
    ["notes", "notes", target("noteIds"), " AND body IS NOT NULL"],
    ["cards", "cards", target("cardIds"), " AND body IS NOT NULL"],
    ["review_events", "review_events", target("reviewEventIds"), ""],
  ] as const;
  for (const [table, , ids, condition] of required) {
    if ((await existing(table, "id", ids, condition)).size !== ids.length) throw new Error("Der unvollständige Import kann lokal nicht mehr vollständig rekonstruiert werden.");
  }
  const noteSources = await existing("note_sources", "note_id", target("noteIds"));
  const variants = (await write.all("SELECT id FROM variants WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY id", [idList(target("cardIds"))])).map(([id]) => id as string);
  const inputs = [
    ...target("noteTypeSourceIds").map((id) => insertEntityMutation("note_type_sources", id)),
    ...target("deckIds").map((id) => insertEntityMutation("decks", id)),
    ...target("noteIds").map((id) => insertEntityMutation("notes", id)),
    ...target("noteIds").filter((id) => noteSources.has(id)).map((id) => insertEntityMutation("note_sources", id)),
    ...target("cardIds").map((id) => insertEntityMutation("cards", id)),
    ...variants.map((id) => insertEntityMutation("card_variants", id)),
    ...target("reviewEventIds").map((id) => insertEntityMutation("review_events", id)),
  ];
  await stageMutations(write, write.userId, inputs, write.changes);
  return inputs.length;
}
