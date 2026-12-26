import { TRANSLATOR_VERSIONS, retranslateNoteContent, type NoteSource, type NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import { cardHasStudy, planNoteContentChange, planNoteDeletion } from "#core/coreModel.ts";
import type { CloudClient } from "./cloudRepository.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import type { NoteGraphChange, WorkspaceRepository } from "./workspaceRepository.ts";
import { createMainThreadBudget } from "#core/mainThreadBudget.ts";

type RetranslationPlan =
  | { status: "unchanged" | "kept" }
  | { status: "updated"; change: NoteGraphChange };

export function planRetranslation(note: Note, cards: Card[], source: NoteTypeSource, noteSource: NoteSource, updatedAt = new Date().toISOString()): RetranslationPlan {
  const translated = retranslateNoteContent(source, noteSource.fields, note.content.tags);
  if (!translated) return { status: "kept" };
  let plan: ReturnType<typeof planNoteContentChange>;
  try {
    plan = planNoteContentChange({ note, cards }, translated.content, updatedAt, translated.translator.id);
  } catch {
    return { status: "kept" };
  }
  if (!plan.changed) return { status: "unchanged" };
  // Generic and field-list cards are keyed by their Anki template ordinal, cloze cards by the number above it; when the
  // better translator names that prompt, the card keeps its identity and study state under the new key.
  const renamedByKey = new Map(plan.removedCards.flatMap((card) => {
    const [, kind, number] = /^(anki-|cloze:)(\d+)$/.exec(card.promptKey) ?? [];
    return kind ? [[translated.promptKey(Number(number) - (kind === "cloze:" ? 1 : 0)), card] as const] : [];
  }));
  const renamed: Card[] = [];
  const newCards = plan.newCards.filter((card) => {
    const previous = renamedByKey.get(card.promptKey);
    if (!previous) return true;
    renamed.push({ ...previous, promptKey: card.promptKey, revision: previous.revision + 1, updatedAt });
    return false;
  });
  const renamedIds = new Set(renamed.map((card) => card.id));
  const removedCards = plan.removedCards.filter((card) => !renamedIds.has(card.id));
  if (removedCards.some(cardHasStudy)) return { status: "kept" };
  const next: Note = { ...plan.note, translator: translated.translator, importedContentRevision: plan.note.contentRevision };
  return {
    status: "updated",
    change: {
      previous: { note, cards },
      next: { note: next, cards: [...plan.keptCards, ...renamed, ...newCards, ...planNoteDeletion(next, removedCards, updatedAt).cards] },
    },
  };
}

const MARKER_KEY = "retranslatedTranslatorVersions";

export async function runAccountRetranslation(client: CloudClient, repository: Pick<WorkspaceRepository, "readSyncMetadata" | "writeSyncMetadata" | "saveNoteGraphs" | "loadNotes" | "loadNoteTypeSource" | "applyCloudCatalogPages">): Promise<number> {
  const marker = JSON.stringify(TRANSLATOR_VERSIONS);
  if (await repository.readSyncMetadata(MARKER_KEY) === marker) return 0;
  const [{ listRetranslationCandidates }, { getAuthenticatedUser, selectKeysetRows }, { noteSourceForTranslation, noteTypeSourceForTranslation, replicatedNoteTypeSourceFromRow, validateAccountRows }] = await Promise.all([
    import("./cloudRepository.ts"),
    import("./cloudQueries.ts"),
    import("./cloudRepositoryValidation.ts"),
  ]);
  // An earlier release dropped the files of a note type, and its cursor has moved past them. A stored one that names files is as new.
  const { id: userId } = await getAuthenticatedUser(client);
  const noteTypeRows = await selectKeysetRows(client, "note_type_sources", userId, (rows) => validateAccountRows("note_type_sources", rows).map((row) => ({ ...row, id: String(row.id) })));
  const withFiles = noteTypeRows.flatMap((row) => replicatedNoteTypeSourceFromRow(row) ?? []).filter((source) => source.media && !source.deletedAt);
  const stored = await Promise.all(withFiles.map((source) => repository.loadNoteTypeSource(source.id)));
  await repository.applyCloudCatalogPages([{ table: "note_type_sources", entities: withFiles.filter((_, index) => stored[index] && !stored[index].media), cursor: 0 }], { keepComplete: true });
  let cursor = "";
  let updated = 0;
  for (;;) {
    const page = await listRetranslationCandidates(client, TRANSLATOR_VERSIONS, cursor);
    const sources = new Map(page.noteTypeSources.flatMap((stored) => {
      const source = noteTypeSourceForTranslation(stored);
      return source ? [[source.id, source] as const] : [];
    }));
    const noteSources = new Map(page.noteSources.flatMap((stored) => {
      const source = noteSourceForTranslation(stored);
      return source ? [[source.noteId, source] as const] : [];
    }));
    const cardsByNote = new Map<string, Card[]>();
    for (const card of page.cards) cardsByNote.set(card.noteId, [...(cardsByNote.get(card.noteId) ?? []), card]);
    // A content with a pending local change is left alone; the next release run sees it again if still unedited.
    const localRevisions = new Map((await repository.loadNotes(page.notes.map((note) => note.id))).map((note) => [note.id, note.revision]));
    const changes: NoteGraphChange[] = [];
    const pause = createMainThreadBudget();
    for (const note of page.notes) {
      await pause();
      if ((localRevisions.get(note.id) ?? note.revision) !== note.revision) continue;
      const source = note.noteTypeSourceId ? sources.get(note.noteTypeSourceId) : undefined;
      const noteSource = noteSources.get(note.id);
      if (!source || !noteSource) continue;
      const plan = planRetranslation(note, cardsByNote.get(note.id) ?? [], source, noteSource);
      if (plan.status === "updated") changes.push(plan.change);
    }
    if (changes.length) await repository.saveNoteGraphs(changes);
    updated += changes.length;
    if (!page.hasMore) break;
    cursor = page.nextCursor;
  }
  await repository.writeSyncMetadata(MARKER_KEY, marker);
  return updated;
}
