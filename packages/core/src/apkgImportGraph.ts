import { openAnkiPackage, type AnkiPackageHead, type AnkiPackageMediaFile } from "./apkgImportInternal.ts";
import { mergeTranslations, type ApkgImportGraph, type ApkgTranslationPart, type ImportReviewEvent, type NoteSource, type NoteTypeSource } from "./apkgNoteTranslation.ts";
import { shownMedia, type NoteTextIndex } from "./coreModel.ts";
import type { Card, Note } from "./coreTypes.ts";
import { sha1DigestHex } from "./sha1.ts";

const NOTE_CHUNK_SIZE = 250;
const REVIEW_CHUNK_SIZE = 500;
const SAMPLE_COUNT = 5;
const SAMPLE_MEDIA_MAX_BYTES = 20 * 1024 * 1024;

export interface ImportSample { note: Note; card: Card; noteTypeSource: NoteTypeSource | null }

interface NoteEntry { note: Note; source: NoteSource; cards: Card[]; text: NoteTextIndex }

/**
 * A translated part. In a large package its notes are deflated JSON: repeated tag paths and empty fields make it about a
 * tenth of its text, which moves between threads without a copy and is parsed again chunk by chunk while it is stored.
 */
export interface EncodedTranslationPart extends Omit<ApkgTranslationPart, "notes" | "cards" | "noteSources" | "reviewEvents"> {
  noteCount: number;
  cardCount: number;
  reviewEventCount: number;
  ankiGuids: string[];
  noteChunks: Array<NoteEntry[] | Uint8Array<ArrayBuffer>>;
  /** Events one after the other, with the time of each answer and the end of its bytes. */
  reviews: { bytes: Uint8Array<ArrayBuffer>; ends: Uint32Array<ArrayBuffer>; answeredAt: Float64Array<ArrayBuffer> };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const PIECE_LENGTH = 64 * 1024;

/** In pieces: the text of a whole chunk would take several times its memory, and a write per entry several times its time. */
async function deflateEntries(entries: Iterable<NoteEntry>) {
  const { readable, writable } = new CompressionStream("deflate-raw");
  const deflated = new Response(readable).arrayBuffer();
  const writer = writable.getWriter();
  let piece = "";
  let separator = "[";
  for (const entry of entries) {
    piece += separator + JSON.stringify(entry);
    separator = ",";
    if (piece.length < PIECE_LENGTH) continue;
    await writer.write(encoder.encode(piece));
    piece = "";
  }
  await writer.write(encoder.encode(`${piece}]`));
  await writer.close();
  return new Uint8Array(await deflated);
}

async function readEntries(chunk: EncodedTranslationPart["noteChunks"][number]): Promise<NoteEntry[]> {
  if (Array.isArray(chunk)) return chunk;
  const { readable, writable } = new DecompressionStream("deflate-raw");
  const writer = writable.getWriter();
  void writer.write(chunk);
  void writer.close();
  return new Response(readable).json() as Promise<NoteEntry[]>;
}

export async function encodeTranslationPart({ notes, cards, noteSources, reviewEvents, ...part }: ApkgTranslationPart, textOf: (note: Note) => NoteTextIndex, deflated: boolean): Promise<EncodedTranslationPart> {
  // Cards follow the order of their notes, and every note has its source at the same place.
  let nextCard = 0;
  function* entries(start: number, end: number): Generator<NoteEntry> {
    for (let index = start; index < end; index += 1) {
      const note = notes[index];
      const firstCard = nextCard;
      while (cards[nextCard]?.noteId === note.id) nextCard += 1;
      yield { note, source: noteSources[index], cards: cards.slice(firstCard, nextCard), text: textOf(note) };
    }
  }
  const noteChunks: EncodedTranslationPart["noteChunks"] = [];
  for (let offset = 0; offset < notes.length; offset += NOTE_CHUNK_SIZE) {
    const chunk = entries(offset, Math.min(offset + NOTE_CHUNK_SIZE, notes.length));
    noteChunks.push(deflated ? await deflateEntries(chunk) : [...chunk]);
  }
  const events = reviewEvents.map((event) => encoder.encode(JSON.stringify(event)));
  const ends = new Uint32Array(events.length);
  let size = 0;
  events.forEach((event, index) => { ends[index] = size += event.length; });
  const bytes = new Uint8Array(size);
  events.forEach((event, index) => bytes.set(event, ends[index] - event.length));
  return {
    ...part,
    noteCount: notes.length,
    cardCount: cards.length,
    reviewEventCount: events.length,
    ankiGuids: notes.flatMap((note) => note.ankiGuid ? [note.ankiGuid] : []),
    noteChunks,
    reviews: { bytes, ends, answeredAt: Float64Array.from(reviewEvents, (event) => Date.parse(event.answeredAt)) },
  };
}

export const encodedPartBuffers = ({ noteChunks, reviews }: EncodedTranslationPart) => [...noteChunks.flatMap((chunk) => Array.isArray(chunk) ? [] : [chunk]), ...Object.values(reviews)].map(({ buffer }) => buffer);

/** Translates one encoded batch of rows; threads that work on the same package share its import seed. */
export type RowTranslator = (batch: Uint8Array<ArrayBuffer>) => Promise<EncodedTranslationPart>;

export interface TranslationThreads {
  translators: RowTranslator[];
  close(): void;
}

/** Hands each batch to the next free thread and keeps one more waiting per thread; the parts stay in package order. */
async function translateBatches(first: Uint8Array<ArrayBuffer>[], rest: Iterable<Uint8Array<ArrayBuffer>>, translators: RowTranslator[]) {
  const parts: EncodedTranslationPart[] = [];
  let index = 0;
  const queue = (function* () { yield* first; yield* rest; })();
  await Promise.all([...translators, ...(translators.length > 1 ? translators : [])].map(async (translate) => {
    for (const batch of queue) {
      const position = index;
      index += 1;
      parts[position] = await translate(batch);
    }
  }));
  return parts;
}

/** Up to 8,000 notes; more threads would take longer to start than they save. */
const SMALL_PACKAGE_BATCHES = 16;

/** Reads and translates a package file. `openThreads` provides more threads for a large package. */
export async function translatePackageFile(
  file: Blob & { name: string },
  { onStep, translatorFor, openThreads }: {
    onStep(step: string): void;
    translatorFor(head: AnkiPackageHead, large: boolean): RowTranslator;
    openThreads(head: AnkiPackageHead): TranslationThreads | null;
  },
): Promise<TranslatedPackage> {
  const { head, rowBatches, detected } = await openAnkiPackage(file, onStep);
  onStep("translate");
  const batches = rowBatches();
  const first = [...take(batches, SMALL_PACKAGE_BATCHES + 1)];
  const large = first.length > SMALL_PACKAGE_BATCHES;
  const threads = large ? openThreads(head) : null;
  try {
    const parts = await translateBatches(first, batches, threads?.translators ?? [translatorFor(head, large)]);
    return { ...mergeTranslations(head, detected(), parts), parts };
  } finally {
    threads?.close();
  }
}

function* take<Item>(items: Iterator<Item>, count: number) {
  for (let index = 0; index < count; index += 1) {
    const item = items.next();
    if (item.done) return;
    yield item.value;
  }
}

export interface TranslatedPackage extends Pick<ApkgImportGraph, "decks" | "mediaFiles" | "noteTypeSources" | "report"> {
  parts: EncodedTranslationPart[];
}

export async function describeTranslatedPackage({ decks, mediaFiles, noteTypeSources, report, parts }: TranslatedPackage) {
  const sourcesById = new Map(noteTypeSources.map((source) => [source.id, source]));
  const samples: ImportSample[] = [];
  for (const chunk of parts.flatMap((part) => part.noteChunks)) {
    if (samples.length >= SAMPLE_COUNT) break;
    for (const { note, cards } of (await readEntries(chunk)).slice(0, SAMPLE_COUNT - samples.length)) {
      samples.push({ note, card: cards[0], noteTypeSource: sourcesById.get(note.noteTypeSourceId ?? "") ?? null });
    }
  }
  return {
    rootDeckName: decks.find((deck) => deck.parentDeckId === null)?.name ?? "Anki-Import",
    ankiDeckIds: decks.flatMap((deck) => deck.ankiDeckId ? [deck.ankiDeckId] : []),
    report,
    samples,
    counts: {
      deckCount: decks.length,
      noteCount: report.imported.notes,
      cardCount: report.imported.cards,
      reviewEventCount: report.imported.reviewEvents,
      mediaCount: mediaFiles.length,
      ankiGuids: parts.flatMap((part) => part.ankiGuids),
    },
  };
}

/** Checked like the commit and capped so the preview stays light. */
export async function readSampleMedia(mediaFiles: readonly AnkiPackageMediaFile[], samples: ReadonlyArray<Pick<ImportSample, "note" | "noteTypeSource">>) {
  const filesBySha1 = new Map(mediaFiles.map((file) => [file.sha1, file]));
  const result: Array<{ name: string; sha1: string; size: number; mimeType: string; bytes: Uint8Array }> = [];
  let total = 0;
  for (const sha1 of new Set(samples.flatMap(({ note, noteTypeSource }) => Object.values(shownMedia(note, noteTypeSource))))) {
    const file = filesBySha1.get(sha1);
    if (!file || total + file.size > SAMPLE_MEDIA_MAX_BYTES) continue;
    const bytes = await file.readBytes();
    if (await sha1DigestHex(bytes) !== sha1) continue;
    total += bytes.length;
    result.push({ name: file.name, sha1, size: bytes.length, mimeType: file.mimeType, bytes });
  }
  return result;
}

/** All review events in the order they were answered; equal times keep the order of the package. */
function* reviewChunks(parts: readonly EncodedTranslationPart[]) {
  const events = parts.flatMap(({ reviews }, part) => Array.from(reviews.answeredAt, (answeredAt, index) => ({ answeredAt, part, index })))
    .sort((left, right) => left.answeredAt - right.answeredAt);
  for (let offset = 0; offset < events.length; offset += REVIEW_CHUNK_SIZE) {
    yield events.slice(offset, offset + REVIEW_CHUNK_SIZE).map(({ part, index }) => {
      const { bytes, ends } = parts[part].reviews;
      return JSON.parse(decoder.decode(bytes.subarray(index ? ends[index - 1] : 0, ends[index]))) as ImportReviewEvent;
    });
  }
}

/**
 * Streams the package in bounded chunks: decks, templates, notes with their sources and cards, and review events. Stored
 * contents are released.
 */
export async function* createImportGraphChunks({ decks, noteTypeSources, parts }: Omit<TranslatedPackage, "report" | "mediaFiles">) {
  yield { kind: "decks" as const, decks };
  yield { kind: "note-type-sources" as const, values: noteTypeSources };
  for (const { noteChunks } of parts) {
    for (let chunk = noteChunks.shift(); chunk; chunk = noteChunks.shift()) {
      const entries = await readEntries(chunk);
      yield {
        kind: "notes" as const,
        notes: entries.map(({ note }) => note),
        noteSources: entries.map(({ source }) => source),
        cards: entries.flatMap((entry) => entry.cards),
        texts: entries.map(({ text }) => text),
      };
    }
  }
  for (const values of reviewChunks(parts)) yield { kind: "reviews" as const, values };
}

const MEDIA_GROUP_BYTES = 8 * 1024 ** 2;
const MEDIA_GROUP_FILES = 100;

/** The media in groups, read only now from the archive and checked against their SHA-1. */
export async function* createImportMediaGroups(mediaFiles: readonly AnkiPackageMediaFile[]) {
  const read = async ({ name, sha1, size, mimeType, readBytes }: AnkiPackageMediaFile) => {
    const bytes = await readBytes();
    if (bytes.length !== size && size > 0 || await sha1DigestHex(bytes) !== sha1) throw new Error(`Die Mediendatei „${name}“ ist beschädigt.`);
    return { name, sha1, size: bytes.length, mimeType, bytes };
  };
  let group: AnkiPackageMediaFile[] = [];
  let groupBytes = 0;
  for (const file of mediaFiles) {
    // A file whose size the package leaves out is read on its own.
    const size = file.size || MEDIA_GROUP_BYTES;
    if (group.length && (group.length === MEDIA_GROUP_FILES || groupBytes + size > MEDIA_GROUP_BYTES)) {
      yield await Promise.all(group.map(read));
      group = [];
      groupBytes = 0;
    }
    group.push(file);
    groupBytes += size;
  }
  if (group.length) yield await Promise.all(group.map(read));
}
