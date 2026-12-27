import type { ReviewRating, ReviewSchedulerState } from "./coreTypes.ts";
import { decodeAnkiRowBatch, hasZstdSignature, openAnkiCollection, unpackAnkiFile, type AnkiCollection, type SqliteRow } from "./ankiCollection.ts";
import { sha1DigestHex } from "./sha1.ts";
import { readZipArchive, type ZipEntry } from "./zipReader.ts";

const COLLECTION_NAMES = ["collection.anki21b", "collection.anki21", "collection.anki2"];
const FIELD_SEPARATOR = "\u001f";
const SQLITE_SIGNATURE = "SQLite format 3\0";
const textDecoder = new TextDecoder("utf-8");
let protobufDecoders: Promise<typeof import("./apkgImportProtobuf.ts")> | null = null;

type AnkiDatabase = Pick<AnkiCollection, "readTable">;
type ZipArchive = Awaited<ReturnType<typeof readZipArchive>>;

function loadProtobufDecoders() {
  protobufDecoders ??= import("./apkgImportProtobuf.ts");
  return protobufDecoders;
}

export interface AnkiReviewHistoryEntry {
  reviewId: string;
  cardId: string;
  rating: ReviewRating;
  answeredAt: string;
  responseTimeMs: number | null;
  reviewType: number;
  beforeState: ReviewSchedulerState;
  afterState: ReviewSchedulerState;
  beforeIntervalDays: number;
  beforeIntervalMinutes: number | null;
  afterIntervalDays: number;
  afterIntervalMinutes: number | null;
  /** A filtered-deck review without rescheduling (Anki's cram); it does not count for the memory state. */
  cram: boolean;
}

interface AnkiReviewHistoryPayload {
  entries: AnkiReviewHistoryEntry[];
  totalRows: number;
  skippedRows: number;
  /** Per Anki card the time of its last reset to new (manual revlog entry without ease factor). */
  resetsByCard: Record<string, string>;
}

const EMPTY_ANKI_REVIEW_HISTORY: AnkiReviewHistoryPayload = { entries: [], totalRows: 0, skippedRows: 0, resetsByCard: {} };
const ANKI_RATING_BY_EASE: Record<number, ReviewRating> = { 1: "again", 2: "hard", 3: "good", 4: "easy" };

function intervalFromAnki(value: unknown): { days: number; minutes: number | null } {
  const interval = Number(value);
  if (!Number.isFinite(interval)) return { days: 0, minutes: null };
  if (interval < 0) return { days: 0, minutes: Math.max(1, Math.ceil(Math.abs(interval) / 60)) };
  return { days: Math.max(0, Math.round(interval)), minutes: null };
}

function reviewStateFromAnkiType(type: number, interval: { days: number; minutes: number | null }): ReviewSchedulerState {
  if (type === 0) return "learning";
  if (type === 2) return "relearning";
  if (type === 3 && interval.days === 0) return "learning";
  return "review";
}

/** `schedulerV1`: a collection still on Anki's v1 scheduler, whose learning rows count Good and Easy one button lower. */
export function normalizeAnkiReviewHistory(rows: unknown, { schedulerV1 = false }: { schedulerV1?: boolean } = {}): AnkiReviewHistoryPayload {
  if (!Array.isArray(rows)) return EMPTY_ANKI_REVIEW_HISTORY;
  const entries: AnkiReviewHistoryEntry[] = [];
  const resetsByCard: Record<string, string> = {};
  let skippedRows = 0;

  for (const candidate of rows) {
    const row = candidate != null && typeof candidate === "object" ? candidate as Record<string, unknown> : {};
    const reviewId = String(row.id ?? "").trim();
    const cardId = String(row.cid ?? row.cardId ?? "").trim();
    const answeredAtMs = Number(reviewId);
    const dated = answeredAtMs > 0 && answeredAtMs < Date.UTC(10_000, 0);
    const reviewType = Number(row.type);
    const rawEase = Number(row.ease);
    // Anki's v2 upgrade moves Good and Easy of v1 learning rows up by one button (`v2_upgrade.sql`).
    const ease = schedulerV1 && (reviewType === 0 || reviewType === 2) && (rawEase === 2 || rawEase === 3) ? rawEase + 1 : rawEase;
    const rating = ANKI_RATING_BY_EASE[ease];
    if (reviewType === 4 && Number(row.factor) === 0 && cardId && dated) {
      const resetAt = new Date(answeredAtMs).toISOString();
      if (!resetsByCard[cardId] || resetsByCard[cardId] < resetAt) resetsByCard[cardId] = resetAt;
    }
    if (!reviewId || !cardId || !rating || !dated || !Number.isInteger(reviewType) || reviewType < 0 || reviewType > 3) {
      skippedRows += 1;
      continue;
    }
    const before = intervalFromAnki(row.lastIvl ?? row.last_ivl);
    const after = intervalFromAnki(row.ivl);
    const responseTime = Number(row.time);
    entries.push({
      reviewId,
      cardId,
      rating,
      answeredAt: new Date(answeredAtMs).toISOString(),
      responseTimeMs: Number.isFinite(responseTime) && responseTime >= 0 ? Math.min(60_000, Math.round(responseTime)) : null,
      reviewType,
      beforeState: reviewStateFromAnkiType(reviewType, before),
      afterState: reviewStateFromAnkiType(reviewType, after),
      beforeIntervalDays: before.days,
      beforeIntervalMinutes: before.minutes,
      afterIntervalDays: after.days,
      afterIntervalMinutes: after.minutes,
      cram: reviewType === 3 && Number(row.factor) === 0,
    });
  }

  entries.sort((left, right) => left.answeredAt.localeCompare(right.answeredAt));
  return { entries, totalRows: rows.length, skippedRows, resetsByCard };
}

function parseJson(value: unknown, fallback: unknown): unknown {
  if (!value || typeof value !== "string") return fallback;

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeMediaFileName(value: unknown) {
  return String(value ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .at(-1);
}

function inferMimeType(name: string) {
  const normalized = name.toLowerCase();

  if (normalized.endsWith(".svg")) return "image/svg+xml";
  if (normalized.endsWith(".png")) return "image/png";
  if (normalized.endsWith(".jpg") || normalized.endsWith(".jpeg")) return "image/jpeg";
  if (normalized.endsWith(".gif")) return "image/gif";
  if (normalized.endsWith(".webp")) return "image/webp";
  if (normalized.endsWith(".mp3")) return "audio/mpeg";
  if (normalized.endsWith(".ogg")) return "audio/ogg";
  if (normalized.endsWith(".wav")) return "audio/wav";
  return "application/octet-stream";
}

function getDecksFromCollection(colRows: SqliteRow[]) {
  const first: SqliteRow = colRows[0] ?? {};
  // The collection's JSON column holds an object of decks; it is deliberately not validated here.
  const deckMap = parseJson(first.decks, {}) as Record<string, SqliteRow>;

  // Of an id beyond 2^53 only the key keeps all digits.
  return Object.entries(deckMap).map(([id, deck]) => ({
    id,
    name: deck.name ?? "Anki Deck",
    filtered: Number(deck.dyn ?? 0) === 1,
  }));
}

function getModelsFromCollection(colRows: SqliteRow[]) {
  const first: SqliteRow = colRows[0] ?? {};
  const rawModels = parseJson(first.models, {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(rawModels).map(([modelKey, candidate]) => {
    const model: SqliteRow = candidate && typeof candidate === "object" ? candidate as SqliteRow : {};
    const requirements = Array.isArray(model.req)
      ? model.req.map((requirement) => ({
        cardOrdinal: Number(requirement?.[0] ?? 0),
        kind: requirement?.[1] === "all" ? 2 : requirement?.[1] === "any" ? 1 : 0,
        fieldOrdinals: Array.isArray(requirement?.[2]) ? requirement[2].map(Number) : [],
      }))
      : [];
    const config = {
      format: "legacy-json",
      rawBase64: null,
      kind: Number(model.type ?? 0),
      sortFieldIndex: Number(model.sortf ?? 0),
      css: String(model.css ?? ""),
      targetDeckIdUnused: model.did == null ? null : String(model.did),
      latexPre: String(model.latexPre ?? ""),
      latexPost: String(model.latexPost ?? ""),
      latexSvg: Boolean(model.latexsvg),
      requirements,
      originalStockKind: Number(model.originalStockKind ?? 0),
      originalId: model.originalId == null ? null : String(model.originalId),
      otherBase64: null,
    };
    const fields = Array.isArray(model.flds) ? model.flds : [];
    const templates = Array.isArray(model.tmpls) ? model.tmpls : [];

    return [modelKey, {
      name: model.name,
      config,
      flds: fields.map((field, index: number) => ({
        name: String(field?.name ?? ""),
        ord: Number(field?.ord ?? index),
        tag: field?.tag,
      })),
      tmpls: templates.map((template, index: number) => ({
        name: String(template?.name ?? ""),
        ord: Number(template?.ord ?? index),
        qfmt: template?.qfmt,
        afmt: template?.afmt,
        did: template?.did,
      })),
    }];
  }));
}

const hasSqliteSignature = (bytes: Uint8Array) => textDecoder.decode(bytes.subarray(0, SQLITE_SIGNATURE.length)) === SQLITE_SIGNATURE;

async function openCollection(archive: ZipArchive): Promise<AnkiCollection> {
  const entries = COLLECTION_NAMES.map((name) => archive.getEntry(name)).filter((entry) => entry !== undefined);

  if (entries.length === 0) {
    throw new Error("Keine Anki-Collection gefunden. Erwartet wurde collection.anki2, collection.anki21 oder collection.anki21b.");
  }

  for (const entry of entries) {
    const collection = await openCollectionEntry(entry);
    if (collection) return collection;
  }

  throw new Error("Keine lesbare SQLite-Collection gefunden. Dieses APKG nutzt vermutlich ein neueres Collection-Format, das der lokale MVP noch nicht entpacken kann.");
}

/** Null when the entry holds no SQLite file, neither plain nor compressed; newer packages keep a stub beside the real one. */
async function openCollectionEntry(entry: ZipEntry): Promise<AnkiCollection | null> {
  const unreadable = new Error();
  try {
    return await openAnkiCollection(async ({ append, appendZstd }) => {
      let format: "sqlite" | "zstd" | null = null;
      let pending: Uint8Array[] = [];
      let pendingBytes = 0;
      const joined = () => {
        const bytes = new Uint8Array(pendingBytes);
        let offset = 0;
        for (const piece of pending) {
          bytes.set(piece, offset);
          offset += piece.length;
        }
        return bytes;
      };
      await entry.readPieces((piece) => {
        if (format === "sqlite") {
          append(piece);
          return;
        }
        pending.push(piece);
        pendingBytes += piece.length;
        if (format || pendingBytes < SQLITE_SIGNATURE.length) return;
        const start = joined();
        if (hasSqliteSignature(start)) {
          format = "sqlite";
          append(start);
          pending = [];
        } else if (hasZstdSignature(start)) format = "zstd";
        else throw unreadable;
      });
      if (!format) throw unreadable;
      if (format === "zstd" && !appendZstd(joined())) throw unreadable;
    });
  } catch (error) {
    if (error === unreadable) return null;
    throw error;
  }
}

function parseAnkiDecks(database: AnkiDatabase) {
  const deckRows = database.readTable("decks");

  if (deckRows.length > 0) {
    return deckRows
      .map((deck) => ({
        id: String(deck.id ?? deck.rowid ?? ""),
        name: normalizeAnkiDeckPath(deck.name),
        // V18 `kind` is a protobuf oneof: field 1 = normal, field 2 = filtered.
        filtered: deck.kind instanceof Uint8Array && deck.kind[0] === 0x12,
      }))
      .sort((left, right) => {
        const leftDefault = left.name === "Default" ? 1 : 0;
        const rightDefault = right.name === "Default" ? 1 : 0;
        return leftDefault - rightDefault;
      });
  }

  return getDecksFromCollection(database.readTable("col")).map((deck) => ({
    ...deck,
    name: normalizeAnkiDeckPath(deck.name),
  }));
}

async function parsePackageMetadataBytes(bytes: Uint8Array) {
  try {
    const { decodePackageMetadata } = await loadProtobufDecoders();
    return decodePackageMetadata(bytes);
  } catch (error) {
    throw new Error("Ungültige Package-Metadaten im Protobuf-Format.", { cause: error });
  }
}

async function parseMediaEntriesBytes(bytes: Uint8Array) {
  try {
    const { decodeMediaEntries } = await loadProtobufDecoders();
    return decodeMediaEntries(bytes);
  } catch (error) {
    throw new Error("Ungültiges MediaEntries-Varint/Protobuf.", { cause: error });
  }
}

async function parseAnkiPackageMetadata(archive: ZipArchive) {
  const metaEntry = archive.getEntry("meta");

  if (!metaEntry) {
    return { version: archive.getEntry("collection.anki21") ? "legacy-2" : "legacy-1" };
  }

  const bytes = await unpackAnkiFile(await metaEntry.readBytes());
  return await parsePackageMetadataBytes(bytes);
}

export const ANKI_PACKAGE_MAX_BYTES = 2 * 1024 ** 3;

interface AnkiPackageMediaEntry {
  name: string;
  sha1: string;
  size: number;
  mimeType: string;
  /** The file's name inside the archive. */
  entryName: string;
}

export interface AnkiPackageMediaFile extends AnkiPackageMediaEntry {
  readBytes(): Promise<Uint8Array<ArrayBuffer>>;
}

/** What every batch of rows needs; media bytes stay in the archive until read. */
export interface AnkiPackageHead {
  file: { name: string; size: number };
  packageFormat: string;
  collectionCreatedAt: number | null;
  /** The collection still runs on Anki's v1 scheduler. */
  schedulerV1: boolean;
  decks: Array<{ id: string; name: string; filtered: boolean }>;
  models: Record<string, any>;
  media: { format: string; files: AnkiPackageMediaFile[] };
}

/** Notes with cards, those cards and their reviews; the last rows also hold reviews of cards the package lacks. */
export interface AnkiPackageRows {
  notes: any[];
  cards: any[];
  reviewHistory: AnkiReviewHistoryPayload;
}

/** `detected` counts every row of the package, also cards without a note and notes without a card. */
export interface AnkiPackage extends Omit<AnkiPackageHead, "schedulerV1">, AnkiPackageRows {
  detected: { notes: number; cards: number; reviews: number };
}

async function readAnkiMediaIndex(archive: ZipArchive): Promise<AnkiPackage["media"]> {
  const mediaEntry = archive.getEntry("media");
  if (!mediaEntry) return { format: "none", files: [] };
  const mediaBytes = await unpackAnkiFile(await mediaEntry.readBytes());
  const legacyMap = parseJson(textDecoder.decode(mediaBytes), null);
  const isLegacy = legacyMap !== null && typeof legacyMap === "object" && !Array.isArray(legacyMap);
  // Modern packages store media file i as ZIP entry "i" and list its SHA-1; legacy packages need hashing.
  const descriptors = isLegacy
    ? Object.entries(legacyMap).map(([zipEntryName, name]) => ({ zipEntryName, name: normalizeMediaFileName(name), sha1: null as string | null, size: 0 }))
    : (await parseMediaEntriesBytes(mediaBytes)).map((entry, index) => ({
      zipEntryName: entry.legacyZipFileName ?? String(index),
      name: normalizeMediaFileName(entry.name),
      sha1: entry.sha1 as string | null,
      size: entry.size,
    }));
  const files = descriptors.flatMap(({ zipEntryName, name, sha1, size }) => {
    const entry = archive.getEntry(zipEntryName);
    if (!name || !entry) return [];
    const readBytes = async () => unpackAnkiFile(await entry.readBytes());
    const file: AnkiPackageMediaFile = { name, sha1: sha1 ?? "", size, mimeType: inferMimeType(name), entryName: zipEntryName, readBytes };
    return [{ entry, file }];
  });
  const unhashed = new Map<ZipEntry, AnkiPackageMediaFile[]>();
  for (const { entry, file } of files) {
    if (file.sha1) continue;
    const sharing = unhashed.get(entry);
    if (sharing) sharing.push(file);
    else unhashed.set(entry, [file]);
  }
  await archive.readEntries([...unhashed.keys()], async (entry, stored) => {
    const bytes = await unpackAnkiFile(stored) as Uint8Array<ArrayBuffer>;
    const sha1 = await sha1DigestHex(bytes);
    for (const file of unhashed.get(entry)!) Object.assign(file, { sha1, size: bytes.length });
  });
  return { format: isLegacy ? "legacy-json" : "media-entries", files: files.map(({ file }) => file) };
}

/** The head as a message to another thread, which cannot receive functions. */
export type AnkiPackageHeadMessage = Omit<AnkiPackageHead, "media"> & { media: { format: string; files: AnkiPackageMediaEntry[] } };

export const detachPackageHead = (head: AnkiPackageHead): AnkiPackageHeadMessage => ({ ...head, media: { ...head.media, files: head.media.files.map(({ readBytes, ...entry }) => entry) } });

/** Few packages need media for their translation, so the archive is opened again only for those. */
export function attachPackageHead(head: AnkiPackageHeadMessage, file: Blob): AnkiPackageHead {
  let archive: ReturnType<typeof readZipArchive> | null = null;
  return {
    ...head,
    media: {
      ...head.media,
      files: head.media.files.map((entry) => ({ ...entry, readBytes: async () => unpackAnkiFile(await (await (archive ??= readZipArchive(file))).getEntry(entry.entryName)!.readBytes()) })),
    },
  };
}

export function decodeAnkiPackageRows(batch: Uint8Array, { schedulerV1 }: Pick<AnkiPackageHead, "schedulerV1">): AnkiPackageRows {
  const { notes, cards, reviews } = decodeAnkiRowBatch(batch);
  return { notes, cards, reviewHistory: normalizeAnkiReviewHistory(reviews, { schedulerV1 }) };
}

/**
 * Opens `.apkg` and `.colpkg` files up to 2 GiB without materializing the archive, its media or its rows: `rowBatches`
 * yields blocks for `decodeAnkiPackageRows`, also in another thread, and `detected` is complete after the last one.
 */
export async function openAnkiPackage(file: Blob & { name: string }, onStep: (step: string) => void = () => {}): Promise<{
  head: AnkiPackageHead;
  rowBatches: AnkiCollection["rowBatches"];
  detected: AnkiCollection["counts"];
}> {
  if (!/\.(?:apkg|colpkg)$/i.test(file.name)) throw new Error("Es werden nur Anki-Pakete im Format .apkg oder .colpkg akzeptiert.");
  if (file.size > ANKI_PACKAGE_MAX_BYTES) throw new Error("Die Datei ist größer als 2 GiB und wird nicht im Browser importiert.");
  onStep("validate");
  const archive = await readZipArchive(file);
  onStep("collection");
  // Media are read while the collection unpacks; a damaged collection is still the first failure reported.
  const mediaIndex = readAnkiMediaIndex(archive);
  mediaIndex.catch(() => undefined);
  const collection = await openCollection(archive);
  const colRows = collection.readTable("col");
  onStep("cards");
  const metadata = await parseAnkiPackageMetadata(archive);
  const createdAt = Number(colRows[0]?.crt);
  const conf = parseJson(colRows[0]?.conf, {}) as { schedVer?: unknown } | null;
  return {
    head: {
      file: { name: file.name, size: file.size },
      packageFormat: String(metadata.version ?? "unknown"),
      collectionCreatedAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : null,
      schedulerV1: Number(conf?.schedVer) === 1,
      decks: parseAnkiDecks(collection),
      models: await getModelsFromDatabase(collection, colRows),
      media: await mediaIndex,
    },
    rowBatches: collection.rowBatches,
    detected: collection.counts,
  };
}

/** The whole package at once, for tests and scripts. */
export async function readAnkiPackage(file: Blob & { name: string }): Promise<AnkiPackage> {
  const { head, rowBatches, detected } = await openAnkiPackage(file);
  const batches = [...rowBatches()].map((batch) => decodeAnkiPackageRows(batch, head));
  const histories = batches.map((batch) => batch.reviewHistory);
  return {
    ...head,
    notes: batches.flatMap((batch) => batch.notes),
    cards: batches.flatMap((batch) => batch.cards),
    reviewHistory: {
      entries: histories.flatMap((history) => history.entries),
      totalRows: histories.reduce((sum, history) => sum + history.totalRows, 0),
      skippedRows: histories.reduce((sum, history) => sum + history.skippedRows, 0),
      resetsByCard: Object.assign({}, ...histories.map((history) => history.resetsByCard)),
    },
    detected: detected(),
  };
}

function normalizeAnkiDeckPath(value: unknown) {
  return String(value ?? "Anki Deck")
    .replaceAll(FIELD_SEPARATOR, "::")
    .split("::")
    .map((part) => part.trim())
    .filter(Boolean)
    .join("::");
}

async function getModelsFromDatabase(database: AnkiDatabase, colRows: SqliteRow[]) {
  const legacyModels = getModelsFromCollection(colRows);
  if (Object.keys(legacyModels).length > 0) return legacyModels;
  const {
    decodeAnkiFieldTag,
    decodeAnkiNotetypeConfig,
    decodeAnkiTemplateConfig,
  } = await loadProtobufDecoders();

  const notetypes = database.readTable("notetypes");
  const fields = database.readTable("fields");
  const templates = database.readTable("templates");
  const fieldsByNotetype = new Map<string, SqliteRow[]>();
  const templatesByNotetype = new Map<string, SqliteRow[]>();

  for (const field of fields) {
    const id = String(field.ntid ?? "");
    const notetypeFields = fieldsByNotetype.get(id);
    if (notetypeFields) notetypeFields.push(field);
    else fieldsByNotetype.set(id, [field]);
  }
  for (const template of templates) {
    const id = String(template.ntid ?? "");
    const notetypeTemplates = templatesByNotetype.get(id);
    if (notetypeTemplates) notetypeTemplates.push(template);
    else templatesByNotetype.set(id, [template]);
  }

  return Object.fromEntries(
    notetypes.map((notetype) => {
      const id = String(notetype.id ?? notetype.rowid ?? "");
      const name = String(notetype.name ?? "Unknown Note Type");
      const config = decodeAnkiNotetypeConfig(notetype.config);
      return [
        id,
        {
          name,
          config,
          flds: (fieldsByNotetype.get(id) ?? [])
            .sort((left, right) => Number(left.ord ?? 0) - Number(right.ord ?? 0))
            .map((field) => ({
              name: String(field.name ?? ""),
              ord: Number(field.ord ?? 0),
              tag: decodeAnkiFieldTag(field.config),
            })),
          tmpls: (templatesByNotetype.get(id) ?? [])
            .sort((left, right) => Number(left.ord ?? 0) - Number(right.ord ?? 0))
            .map((template) => {
              const { questionFormat, answerFormat, targetDeckId } = decodeAnkiTemplateConfig(template.config);
              return {
                name: String(template.name ?? ""),
                ord: Number(template.ord ?? 0),
                qfmt: questionFormat,
                afmt: answerFormat,
                did: targetDeckId,
              };
            }),
        },
      ];
    }),
  );
}
