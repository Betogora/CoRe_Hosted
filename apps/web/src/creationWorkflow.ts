import { createManualNoteContent, createOcclusionNoteContent, INVALID_NOTE_CONTENT_MESSAGE, parseNoteContent, validateManualNoteInput, validateOcclusionInput, type ManualContentKind, type ManualNoteErrors, type ManualNoteInput, type OcclusionMode } from "#core/coreModel.ts";
import { createDocumentFromFile } from "./documentModel.ts";
import { appendPlainTextToCardHtml } from "#core/richText.ts";
import { downscaleImageToFullHd } from "./imageDownscale.ts";
import { createAccountMediaStore, type MediaSyncProgress, type MediaSyncStatus, type MediaSyncTask } from "./mediaStore.ts";
import type { CoreMode, Deck, NoteContent, OcclusionMask } from "#core/coreTypes.ts";
import { ANKI_PACKAGE_MAX_BYTES, type ApkgImportPreview } from "./apkgImport.ts";
import { createImportCloudSyncTask, type ImportCloudSyncTask } from "#data/importCloudSyncTask.ts";
import type { ApkgImportJob } from "./apkgImportSession.ts";
import type { ImportCommands } from "#data/importCommands.ts";
import { sha1DigestHex } from "#core/sha1.ts";
import type { ImportMediaFile, ImportCoreMode } from "#data/workspaceRepository.ts";
export { createImportCloudSyncTask } from "#data/importCloudSyncTask.ts";
export type { ImportCloudSyncResult, ImportCloudSyncStatus, ImportCloudSyncTask } from "#data/importCloudSyncTask.ts";

export interface ManualImageAttachment {
  sha1: string;
  name: string;
  originalName: string;
  size: number;
  mimeType: string;
  blob: Blob;
}


export interface ManualCreationInput {
  kind?: ManualContentKind;
  front?: string;
  back?: string;
  tags?: unknown;
  answerOptions?: string[];
  correctOptionIndices?: number[];
  mediaAttachments?: ManualImageAttachment[];
  additionalFields?: ManualNoteInput["additionalFields"];
  typeIn?: boolean;
  /** Image occlusion: front becomes the heading, back the extra; the image is a manual image named by its SHA-1. */
  occlusion?: { image: string; mode: OcclusionMode; masks: OcclusionMask[] };
}

type ManualValidation =
  | { ok: true; content: NoteContent; media: Record<string, string>; errors: ManualNoteErrors }
  | { ok: false; content: null; media: null; errors: ManualNoteErrors };

interface SelectionInput {
  activeField?: string;
  front?: string;
  back?: string;
  selectedText?: string;
}

export type ApkgCreationPreview = ApkgImportPreview;
export type CreationWorkflow = ReturnType<typeof createCreationWorkflow>;
type AccountMediaStore = ReturnType<typeof createAccountMediaStore>;
export type CommitImport = ImportCommands["commitImport"];

function describeError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function createProgressReporter(onProgress?: (percent: number) => void) {
  let reported = -1;
  return (percent: number) => {
    const next = Math.max(0, Math.min(100, Math.round(percent)));
    if (next <= reported) return;
    reported = next;
    onProgress?.(next);
  };
}

function createApkgJob(file: { name?: string; size?: number }, status: string, overrides: Partial<ApkgImportJob> = {}): ApkgImportJob {
  return {
    fileName: file?.name ?? "APKG-Datei",
    fileSize: file?.size ?? 0,
    status,
    warnings: [],
    errors: [],
    ...overrides,
  };
}

function createReadyCloudTask(): ImportCloudSyncTask {
  const task = createImportCloudSyncTask(async () => ({ status: "cloud-ready", message: "Cloud-Daten sind synchronisiert." }));
  void task.retry();
  return task;
}

const SHA1_PATTERN = /^[a-f0-9]{40}$/;
const IMAGE_SOURCE_PATTERN = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
function normalizeManualImageAttachment(value: unknown): ManualImageAttachment | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Partial<ManualImageAttachment>;
  const sha1 = String(input.sha1 ?? "").toLowerCase();
  const mimeType = String(input.mimeType ?? "");
  if (!SHA1_PATTERN.test(sha1) || !mimeType.startsWith("image/") || !(input.blob instanceof Blob) || input.blob.size !== input.size) return null;
  return {
    sha1,
    name: sha1,
    originalName: String(input.originalName ?? input.name ?? "Bild"),
    size: input.blob.size,
    mimeType,
    blob: input.blob,
  };
}

export function getManualImageReferences(input: Pick<ManualCreationInput, "front" | "back" | "additionalFields" | "occlusion"> = {}): string[] {
  const values = [
    input.front ?? "",
    input.back ?? "",
    ...(Array.isArray(input.additionalFields) ? input.additionalFields.map((field) => field.value ?? "") : []),
  ];
  const references: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const html = String(value ?? "");
    IMAGE_SOURCE_PATTERN.lastIndex = 0;
    let match = IMAGE_SOURCE_PATTERN.exec(html);
    while (match) {
      const reference = String(match[1] ?? match[2] ?? match[3] ?? "").trim().toLowerCase();
      if (SHA1_PATTERN.test(reference) && !seen.has(reference)) {
        seen.add(reference);
        references.push(reference);
      }
      match = IMAGE_SOURCE_PATTERN.exec(html);
    }
  }
  const image = input.occlusion?.image.toLowerCase();
  if (image && SHA1_PATTERN.test(image) && !seen.has(image)) references.push(image);
  return references;
}

function getReferencedManualImages(input: ManualCreationInput = {}): ManualImageAttachment[] {
  const attachments = new Map<string, ManualImageAttachment>();
  for (const value of input.mediaAttachments ?? []) {
    const attachment = normalizeManualImageAttachment(value);
    if (attachment) attachments.set(attachment.sha1, attachment);
  }
  return getManualImageReferences(input).map((reference) => {
    const attachment = attachments.get(reference);
    if (!attachment) throw new Error("Ein Bild ist nicht mehr da. Füge es erneut ein.");
    return attachment;
  });
}

function manualNoteInput(input: ManualCreationInput): ManualNoteInput {
  return {
    kind: input.kind ?? "basic",
    front: input.front ?? "",
    back: input.back ?? "",
    answerOptions: (input.answerOptions ?? []).map((option) => String(option)),
    correctOptionIndices: input.correctOptionIndices ?? [],
    additionalFields: input.additionalFields ?? [],
    typeIn: input.typeIn === true,
    tags: input.tags,
  };
}

function validateManualCard(input: ManualCreationInput = {}): ManualValidation {
  if (input.occlusion) {
    const errors = validateOcclusionInput(input.occlusion);
    if (errors.image || errors.masks) return { ok: false, content: null, media: null, errors: { occlusion: errors.image ?? errors.masks } };
    const parsed = parseNoteContent(createOcclusionNoteContent({ ...input.occlusion, header: input.front, extra: input.back, additionalFields: input.additionalFields, tags: input.tags }));
    if (!parsed.ok) return { ok: false, content: null, media: null, errors: { occlusion: INVALID_NOTE_CONTENT_MESSAGE } };
    return { ok: true, content: parsed.value, media: Object.fromEntries(getManualImageReferences(input).map((sha1) => [sha1, sha1])), errors: {} };
  }
  const noteInput = manualNoteInput(input);
  const errors = validateManualNoteInput(noteInput);
  if (Object.keys(errors).length > 0) return { ok: false, content: null, media: null, errors };
  const parsed = parseNoteContent(createManualNoteContent(noteInput));
  if (!parsed.ok) return { ok: false, content: null, media: null, errors: { front: INVALID_NOTE_CONTENT_MESSAGE } };
  const media = Object.fromEntries(getManualImageReferences(input).map((sha1) => [sha1, sha1]));
  return { ok: true, content: parsed.value, media, errors: {} };
}

export function createCreationWorkflow({
  mediaStore = createAccountMediaStore({ client: null, supabaseUrl: "http://127.0.0.1", userId: "local-user" }),
  commitImport = async () => ({ decks: [], rootDeck: null, rootDeckIds: [], createdCount: 0, keptLocalEdits: 0, olderInPackage: 0, missingInPackage: 0, cloudTask: createReadyCloudTask() }),
}: { mediaStore?: AccountMediaStore; commitImport?: CommitImport } = {}) {
  return {
    async prepareManualImage(file: Blob & { name?: string }): Promise<ManualImageAttachment> {
      if (!(file instanceof Blob) || !file.type.startsWith("image/")) {
        throw new Error("Das ist kein Bild. Füge eine Bilddatei ein.");
      }
      if (!globalThis.crypto?.subtle) {
        throw new Error("Das Bild lässt sich nicht einfügen. Probiere eine andere Bilddatei.");
      }
      const image = await downscaleImageToFullHd(file);
      const sha1 = await sha1DigestHex(await image.arrayBuffer());
      return {
        sha1,
        name: sha1,
        originalName: String(file.name ?? "Eingefügtes Bild"),
        size: image.size,
        mimeType: image.type || file.type,
        blob: image,
      };
    },

    getManualImageReferences,

    getReferencedManualImages,

    validateManualCard,

    async prepareManualMedia(attachments: Array<ManualImageAttachment | null | undefined>) {
      const unique = new Map<string, ManualImageAttachment>();
      for (const value of attachments) {
        if (!value) continue;
        const attachment = normalizeManualImageAttachment(value);
        if (!attachment) throw new Error("Ein Bild konnte nicht gespeichert werden. Füge es noch einmal ein.");
        unique.set(attachment.sha1, attachment);
      }
      const prepared = [...unique.values()];
      if (prepared.length === 0) return prepared;
      const cached = await mediaStore.cacheMedia(prepared.map((attachment) => ({ sha1: attachment.sha1, name: attachment.originalName, size: attachment.size, mimeType: attachment.mimeType, blob: attachment.blob })));
      if (cached.count !== prepared.length) {
        throw new Error(cached.errors[0] || "Ein Bild konnte nicht gespeichert werden. Füge es noch einmal ein.");
      }
      return prepared;
    },

    async syncManualMedia(attachments: ManualImageAttachment[], options: { onProgress?: (progress: MediaSyncProgress) => void } = {}): Promise<{ status: MediaSyncStatus; message: string }> {
      if (attachments.length === 0) return { status: "cloud-ready", message: "" };
      try {
        const result = await mediaStore.syncQueuedMedia({
          sha1s: attachments.map((attachment) => attachment.sha1),
          onProgress: options.onProgress,
        }).result;
        return { status: result.status, message: result.message };
      } catch (error) {
        return { status: "blocked", message: describeError(error, "Die Karte ist gespeichert, aber ein Bild fehlt. Füge es noch einmal ein.") };
      }
    },

    async parseApkgFile(file: File, { onStep, signal }: { onStep?: (step: string) => void; signal?: AbortSignal } = {}) {
      try {
        if (file.size > ANKI_PACKAGE_MAX_BYTES) {
          throw new Error("Die Datei ist zu groß (höchstens 2 GB). Exportiere in Anki einzelne Stapel.");
        }
        const { createApkgImportPreview } = await import("./apkgImport.ts");
        const preview = await createApkgImportPreview(file, { onStep, signal });
        return { preview, job: createApkgJob(file, "preview", { warnings: preview.report.warnings }) };
      } catch (error) {
        return {
          preview: null,
          job: createApkgJob(file, "error", { errors: [describeError(error, "Der Import hat nicht geklappt. Versuche es erneut.")] }),
        };
      }
    },

    async commitApkgPreview(preview: ApkgCreationPreview | null, { onProgress, coreMode }: { onProgress?: (percent: number) => void; coreMode?: ImportCoreMode } = {}) {
      const reportProgress = createProgressReporter(onProgress);
      reportProgress(0);
      if (!preview) throw new Error("Anki-Vorschau fehlt. Wähle die Datei erneut.");
      const mediaSha1s: string[] = [];
      const { cardCount, mediaCount } = preview.commitGraph;
      // Cards and media are stored side by side; many media take far longer.
      const cardShare = mediaCount ? 30 : 85;
      let committedCards = 0;
      const reportStored = () => reportProgress(10
        + Math.min(1, cardCount > 0 ? committedCards / cardCount : 1) * cardShare
        + (mediaCount ? mediaSha1s.length / mediaCount * (85 - cardShare) : 0));
      reportProgress(10);
      const persistence = await commitImport(preview.commitGraph, {
        source: { fileName: preview.fileName, fileSize: preview.fileSize },
        coreMode,
        async onMedia(files) {
          const cached = await mediaStore.cacheMedia(files);
          if (cached.count !== files.length) throw new Error(cached.errors[0] || "Ein Bild oder Ton konnte nicht gespeichert werden. Füge die Datei noch einmal ein.");
          mediaSha1s.push(...files.map(({ sha1 }) => sha1));
          reportStored();
        },
        onCommittedCards(count) {
          committedCards += count;
          reportStored();
        },
      });
      reportProgress(95);
      const mediaTask: MediaSyncTask | null = mediaSha1s.length
        ? mediaStore.syncQueuedMedia({ sha1s: mediaSha1s, waitUntilReady: persistence.cloudTask.ready })
        : null;
      await mediaTask?.queued;
      reportProgress(100);
      return { ...persistence, mediaTask };
    },

    async readSourceDocument(file: Parameters<typeof createDocumentFromFile>[0]) {
      return createDocumentFromFile(file);
    },

    captureManualSelection({ activeField = "front", front = "", back = "", selectedText = "" }: SelectionInput = {}) {
      const selection = String(selectedText ?? "").trim();
      if (!selection) return { changed: false, front, back };

      return {
        changed: true,
        front: activeField === "back" ? front : appendPlainTextToCardHtml(front, selection),
        back: activeField === "back" ? appendPlainTextToCardHtml(back, selection) : back,
      };
    },
  };
}
