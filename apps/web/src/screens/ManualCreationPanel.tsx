import React from "react";
import type { TagDirectoryEntry } from "#core/tagDirectory.ts";
import { TagInput } from "../ui/TagInput.tsx";
import { ArrowDown, ArrowUp, CircleAlert, CircleDot, Eye, FileText, ImageOff, ImagePlus, Layers, ListChecks, Pin, Plus, Save, SquareSplitVertical, X } from "lucide-react";
import {
  choiceKindPatch,
  createManualBatchSession,
  manualDraftsEqual,
  nextManualFocusTarget,
  reduceManualBatchSession,
  type ManualFocusTarget,
} from "#core/creationBatch.ts";
import { createNote, type AddableFieldRole, type ManualNoteErrors, type OcclusionMode } from "#core/coreModel.ts";
import type { CreationWorkflow, ManualCreationInput, ManualImageAttachment } from "../creationWorkflow.ts";
import type { MediaSyncProgress } from "../mediaStore.ts";
import type { Deck, NoteContent, OcclusionMask } from "#core/coreTypes.ts";
import { isManualSourceDocument, MANUAL_SOURCE_DOCUMENT_ACCEPT, MANUAL_SOURCE_DOCUMENT_LABEL, type TransientSourceDocument } from "../documentModel.ts";
import { clearManualDraft, restoredDraftDeck, restoreManualDraft, storeManualDraft } from "../manualCreationDraft.ts";
import { ActionButton, Disclosure, IconButton } from "../ui/actionUi.tsx";
import { ActionDialog, CoreSegmentedControl } from "../ui/coreUi.tsx";
import { EditorToolbar, EditorToolbarContext } from "../ui/EditorToolbar.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { FileDropField, FileReplaceArea } from "../ui/FileDropField.tsx";
import { CoreCheckbox, CoreRadio, CoreSwitch } from "../ui/formControls.tsx";
import { PdfDocumentViewer, SourceFileName } from "../ui/PdfDocumentViewer.tsx";
import { RichTextEditor, type RichTextImageActions } from "../ui/RichTextEditor.tsx";
import { CardPreviewDialog } from "../ui/CardPreviewDialog.tsx";
import { NOTE_FIELD_ROLE_LABELS, NoteBlockControls } from "../ui/NoteBlockControls.tsx";
import { ISLAND_QUERY } from "../ui/shellActions.ts";
import { CoreSelect, DeckSelect } from "../ui/selectUi.tsx";
import { useMediaQuery } from "../ui/useMediaQuery.ts";
import { CoreTooltip } from "../ui/tooltipUi.tsx";
import { formatBytes } from "./screenConstants.ts";
import type { ManualNoteSaveInput } from "#data/cardCommands.ts";

const loadOcclusionEditor = () => import("../ui/OcclusionEditor.tsx").then((module) => ({ default: module.OcclusionEditor }));
const OcclusionEditor = React.lazy(loadOcclusionEditor);

type ManualCreationWorkflow = Pick<
  CreationWorkflow,
  | "captureManualSelection"
  | "validateManualCard"
  | "readSourceDocument"
  | "prepareManualImage"
  | "getManualImageReferences"
  | "getReferencedManualImages"
  | "prepareManualMedia"
  | "syncManualMedia"
>;
type ActiveField = "front" | "back";
type AdditionalField = { id: string; name: string; value: string; role: AddableFieldRole };
type ManualSaveProgress = { label: string; percent: number };
const FIELD_ROLE_OPTIONS = (["prompt", "hint", "extra", "source"] as const).map((value) => ({ value, label: NOTE_FIELD_ROLE_LABELS[value] }));
const QUESTION_TYPE_OPTIONS = [
  { value: "standard", label: "Standard", icon: SquareSplitVertical },
  { value: "single-choice", label: "Single Choice", icon: CircleDot },
  { value: "multiple-choice", label: "Multiple Choice", icon: ListChecks },
  { value: "image-occlusion", label: "Bildverdeckung", icon: ImageOff },
] as const;
/** `image` is the SHA-1 name of a prepared manual image. */
type OcclusionDraft = { image: string | null; mode: OcclusionMode; masks: OcclusionMask[] };
const LEARNING_DIRECTION_OPTIONS = [
  { value: "standard", label: "Standard" },
  { value: "both", label: "Beide Richtungen" },
] as const;

export interface ManualCreationPanelProps {
  /** Without an account the draft lives only while the panel is open. */
  accountId?: string;
  decks: Deck[];
  workflow: ManualCreationWorkflow;
  initialTargetDeckId?: string;
  onSaveManualNote: (input: ManualNoteSaveInput) => Promise<{ deck: Deck; cardIds: string[] } | null>;
  listTagDirectory?: () => Promise<TagDirectoryEntry[]>;
  onTargetDeckChange?: (deckId: string, options?: { replace?: boolean }) => unknown;
  onFinish?: (result: { createdCount: number; targetDeckId: string }) => void;
  onDraftStateChange?: (dirty: boolean, focusDraft: (() => void) | null, saving: boolean) => void;
  renderHeader: (actions: React.ReactNode) => React.ReactNode;
}

interface KeepFieldPinProps {
  isPinned: boolean;
  label: string;
  onToggle: () => void;
}

interface ManualImageDraft {
  attachment: ManualImageAttachment;
  previewUrl: string;
}

function documentStatusMessage(document: TransientSourceDocument | null): string {
  if (!document) return "";
  if (document.textExtractionStatus === "success") return "Text ist bereit.";
  if (document.textExtractionStatus === "empty") return "In dieser Datei ist kein Text, vielleicht ist sie eingescannt.";
  if (document.textExtractionStatus === "unsupported") return "Dieses Format kann CoRe nicht lesen.";
  return String(document.metadata.extractionError || "Die Datei konnte nicht gelesen werden.");
}

function isPdfDocument(document: TransientSourceDocument | null): boolean {
  return document?.mimeType === "application/pdf";
}

function KeepFieldPin({ isPinned, label, onToggle }: KeepFieldPinProps) {
  return (
    <CoreTooltip label="Inhalt für die nächste Karte übernehmen">
      <button type="button" role="switch" aria-checked={isPinned} aria-label={`${label} nach dem Speichern behalten`} className="core-keep-pin" onClick={onToggle}>
        <Pin size={16} fill={isPinned ? "currentColor" : "none"} aria-hidden="true" />
      </button>
    </CoreTooltip>
  );
}

export function ManualCreationPanel({
  accountId = "",
  decks,
  workflow,
  onSaveManualNote,
  listTagDirectory,
  initialTargetDeckId = "",
  onTargetDeckChange = () => undefined,
  onFinish = () => undefined,
  onDraftStateChange = () => undefined,
  renderHeader,
}: ManualCreationPanelProps) {
  const editorRootRef = React.useRef<HTMLDivElement | null>(null);
  const saveProgressRef = React.useRef<HTMLDivElement | null>(null);
  const saveInFlightRef = React.useRef(false);
  const [restored] = React.useState(() => restoreManualDraft(accountId));
  const [useNewDeck, setUseNewDeck] = React.useState(decks.length === 0 || Boolean(restored?.snapshot.useNewDeck));

  // Where the navigation island carries the title, the editor needs the height for the card's fields.
  const phone = useMediaQuery(ISLAND_QUERY);

  const targetDeckMissing = Boolean(initialTargetDeckId && !decks.some((deck) => deck.id === initialTargetDeckId));
  const selectedDeckId = targetDeckMissing ? "" : initialTargetDeckId || decks[0]?.id || "";
  const [deckName, setDeckName] = React.useState(restored?.snapshot.deckName ?? "Manueller Kartenstapel");
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [finishConfirmOpen, setFinishConfirmOpen] = React.useState(false);
  const [imageChangeConfirmOpen, setImageChangeConfirmOpen] = React.useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = React.useState(false);
  const previewButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const sourceButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const discardButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const [batchState, dispatchBatch] = React.useReducer(reduceManualBatchSession, restored?.snapshot.useNewDeck ? "" : selectedDeckId, (deckId) => {
    const session = createManualBatchSession(deckId);
    return restored ? { ...session, currentDraft: restored.snapshot.draft, pinnedFields: restored.snapshot.pinnedFields } : session;
  });
  const cleanDraftRef = React.useRef(createManualBatchSession().currentDraft);
  const { currentDraft, pinnedFields } = batchState;
  const { kind, front, back, answerOptions, correctOptionIndices, tags } = currentDraft;
  const [activeField, setActiveField] = React.useState<ActiveField>("front");
  /** `front`, `back` or the id of an additional field; that editor shows its tools in the shared bar. */
  const [toolbarField, setToolbarField] = React.useState("front");
  const [textToolsHost, setTextToolsHost] = React.useState<HTMLDivElement | null>(null);
  const [documentMode, setDocumentMode] = React.useState(false);
  const [document, setDocument] = React.useState<TransientSourceDocument | null>(null);
  const [documentObjectUrl, setDocumentObjectUrl] = React.useState("");
  const [documentText, setDocumentText] = React.useState("");
  const [status, setStatus] = React.useState(restored?.imagesLost ? "Nach dem Neuladen fehlen die Bilder. Füge sie wieder ein." : "");
  const [statusType, setStatusType] = React.useState<"status" | "warning" | "alert">(restored?.imagesLost ? "warning" : "status");
  const showToast = useToast();
  const [fieldErrors, setFieldErrors] = React.useState<ManualNoteErrors>({});
  const [restoredImages] = React.useState(() => new Map((restored?.images ?? []).map((attachment): [string, ManualImageDraft] => [attachment.sha1, { attachment, previewUrl: URL.createObjectURL(attachment.blob) }])));
  const imageDraftsRef = React.useRef(restoredImages);
  const imagePreparationCountRef = React.useRef(0);
  const [imageRegistryVersion, setImageRegistryVersion] = React.useState(0);
  const [isPreparingImage, setIsPreparingImage] = React.useState(false);
  const [additionalFields, setAdditionalFields] = React.useState<AdditionalField[]>(restored?.snapshot.additionalFields ?? []);
  const [typeIn, setTypeIn] = React.useState(restored?.snapshot.typeIn ?? false);
  const [occlusion, setOcclusion] = React.useState<OcclusionDraft | null>(restored?.snapshot.occlusion ?? null);
  const masksPictures = Boolean(occlusion);
  // Before a picture is chosen: it lives in memory only and would be lost with a failed load.
  React.useEffect(() => { if (masksPictures) loadOcclusionEditor().catch(() => undefined); }, [masksPictures]);
  const [invalidAdditionalFieldIds, setInvalidAdditionalFieldIds] = React.useState<string[]>([]);
  const [saveProgress, setSaveProgress] = React.useState<ManualSaveProgress | null>(null);
  const isSaving = Boolean(saveProgress && saveProgress.percent < 100);
  const pendingFocusRef = React.useRef<ManualFocusTarget | null>(null);
  React.useEffect(() => {
    if (decks.length === 0) setUseNewDeck(true);
  }, [decks.length]);

  React.useEffect(() => {
    const deckId = restored ? restoredDraftDeck(restored.snapshot.targetDeckId, initialTargetDeckId, decks.map((deck) => deck.id)) : null;
    if (!deckId || deckId === selectedDeckId) return;
    onTargetDeckChange(deckId, { replace: true });
    dispatchBatch({ type: "target-deck", deckId });
  }, []);

  React.useEffect(() => {
    const validIndices = correctOptionIndices.filter((index) => index >= 0 && index < answerOptions.length);
    if (validIndices.length !== correctOptionIndices.length || validIndices.length === 0) {
      dispatchBatch({ type: "draft", patch: { correctOptionIndices: validIndices.length > 0 ? validIndices : [0] } });
    }
  }, [answerOptions.length, correctOptionIndices]);

  React.useEffect(
    () => () => {
      if (documentObjectUrl) URL.revokeObjectURL(documentObjectUrl);
    },
    [documentObjectUrl],
  );

  React.useEffect(() => () => {
    for (const image of imageDraftsRef.current.values()) URL.revokeObjectURL(image.previewUrl);
    imageDraftsRef.current.clear();
  }, []);

  const focusField = React.useCallback((target: ManualFocusTarget = activeField) => {
    const field = editorRootRef.current?.querySelector<HTMLElement>(`[data-manual-focus="${target}"]`);
    const focusable = field?.matches('input, [contenteditable="true"]')
      ? field
      : field?.querySelector<HTMLElement>('input:not([type="file"]):not([role="switch"]), [contenteditable="true"]');
    focusable?.focus();
  }, [activeField]);

  // Die Editorfläche ist während des Speicherns inert; der nächste Fokus folgt erst nach ihrer Freigabe.
  React.useEffect(() => {
    if (isSaving || !pendingFocusRef.current) return;
    focusField(pendingFocusRef.current);
    pendingFocusRef.current = null;
  }, [focusField, isSaving]);

  const focusSaveProgress = React.useCallback(() => {
    saveProgressRef.current?.focus();
  }, []);

  const textDraftDirty = React.useMemo(() => !manualDraftsEqual(currentDraft, cleanDraftRef.current), [currentDraft]);
  const draftDirty = textDraftDirty || additionalFields.length > 0 || Boolean(occlusion?.image || occlusion?.masks.length);
  const finish = () => {
    clearManualDraft(accountId);
    onFinish({ createdCount: batchState.createdCount, targetDeckId: batchState.targetDeckId });
  };

  const [draftKept, setDraftKept] = React.useState(true);
  // The tab keeps the draft, so only a running save or a draft the tab could not keep holds navigation.
  React.useEffect(() => {
    onDraftStateChange(draftDirty && !draftKept, isSaving ? focusSaveProgress : null, isSaving);
    return () => onDraftStateChange(false, null, false);
  }, [draftDirty, draftKept, focusSaveProgress, isSaving, onDraftStateChange]);

  // A running save holds the stored draft back: once the card is saved, a reload must not bring the draft back.
  React.useEffect(() => {
    if (!draftDirty) {
      clearManualDraft(accountId);
      setDraftKept(true);
      return;
    }
    if (isSaving) return;
    setDraftKept(storeManualDraft(accountId, {
      targetDeckId: useNewDeck ? "" : selectedDeckId,
      useNewDeck,
      deckName,
      draft: currentDraft,
      pinnedFields,
      additionalFields,
      typeIn,
      occlusion,
    }, Array.from(imageDraftsRef.current.values(), (image) => image.attachment)));
  }, [accountId, additionalFields, currentDraft, deckName, draftDirty, imageRegistryVersion, isSaving, occlusion, pinnedFields, selectedDeckId, typeIn, useNewDeck]);

  React.useEffect(() => {
    if (!draftDirty && !isSaving) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [draftDirty, isSaving]);

  async function handleDocument(file: File) {
    if (!isManualSourceDocument(file)) {
      setStatusType("alert");
      setStatus(`„${file.name}“ geht hier nicht. Nutze ${MANUAL_SOURCE_DOCUMENT_LABEL}.`);
      return;
    }
    const nextDocument = await workflow.readSourceDocument(file as unknown as Parameters<ManualCreationWorkflow["readSourceDocument"]>[0]);
    setDocument(nextDocument);
    setDocumentObjectUrl(isPdfDocument(nextDocument) ? URL.createObjectURL(file) : "");
    setDocumentText(String(nextDocument.text ?? ""));
    setStatusType(nextDocument.textExtractionStatus === "error" || nextDocument.textExtractionStatus === "unsupported" ? "alert" : "status");
    setStatus(documentStatusMessage(nextDocument));
  }

  function closeDocument() {
    setDocumentMode(false);
    setDocument(null);
    setDocumentObjectUrl("");
    setDocumentText("");
    setStatus("");
  }

  function applySelection(selectedText: string) {
    const next = workflow.captureManualSelection({
      activeField,
      front,
      back,
      selectedText,
    });
    if (!next.changed) return;
    dispatchBatch({
      type: "draft",
      patch: {
        front: next.front,
        back: next.back,
      },
    });
    setStatusType("status");
    setStatus(`${activeField === "front" ? "Vorderseite" : "Rückseite"} ergänzt.`);
  }

  function captureSelection() {
    const selectedText = window.getSelection?.()?.toString().trim() || "";
    applySelection(selectedText);
  }

  const inlineMediaUrls = React.useMemo(() => Object.fromEntries(
    Array.from(imageDraftsRef.current, ([reference, image]) => [reference, image.previewUrl]),
  ), [imageRegistryVersion]);

  const prepareInlineImage = React.useCallback<RichTextImageActions["prepare"]>(async (file) => {
    imagePreparationCountRef.current += 1;
    setIsPreparingImage(true);
    try {
      const attachment = await workflow.prepareManualImage(file);
      const existing = imageDraftsRef.current.get(attachment.sha1);
      if (existing) {
        return { reference: attachment.sha1, previewUrl: existing.previewUrl, alt: attachment.originalName };
      }
      if (typeof URL.createObjectURL !== "function") throw new Error("Das Bild lässt sich nicht einfügen. Probiere eine andere Bilddatei.");
      const previewUrl = URL.createObjectURL(attachment.blob);
      imageDraftsRef.current.set(attachment.sha1, { attachment, previewUrl });
      setImageRegistryVersion((version) => version + 1);
      return { reference: attachment.sha1, previewUrl, alt: attachment.originalName };
    } finally {
      imagePreparationCountRef.current = Math.max(0, imagePreparationCountRef.current - 1);
      setIsPreparingImage(imagePreparationCountRef.current > 0);
    }
  }, [workflow]);

  const imageActions = React.useMemo<RichTextImageActions>(() => ({
    mediaUrls: inlineMediaUrls,
    prepare: prepareInlineImage,
  }), [inlineMediaUrls, prepareInlineImage]);

  function pruneInlineImages(input: Pick<ManualCreationInput, "front" | "back" | "additionalFields" | "occlusion">) {
    if (imageDraftsRef.current.size === 0) return;
    const references = new Set(workflow.getManualImageReferences(input));
    let changed = false;
    for (const [reference, image] of imageDraftsRef.current) {
      if (references.has(reference)) continue;
      URL.revokeObjectURL(image.previewUrl);
      imageDraftsRef.current.delete(reference);
      changed = true;
    }
    if (changed) setImageRegistryVersion((version) => version + 1);
  }

  function manualInput(): ManualCreationInput {
    return {
      kind,
      front,
      back,
      answerOptions,
      correctOptionIndices,
      tags,
      mediaAttachments: Array.from(imageDraftsRef.current.values(), (image) => image.attachment),
      additionalFields,
      typeIn: typeIn && !occlusion && (kind === "basic" || kind === "basic-reversed"),
      occlusion: occlusion ? { image: occlusion.image ?? "", mode: occlusion.mode, masks: occlusion.masks } : undefined,
    };
  }

  async function chooseOcclusionImage(file: File) {
    try {
      const { reference } = await prepareInlineImage(file);
      setOcclusion((current) => current && { ...current, image: reference });
      setFieldErrors((current) => ({ ...current, occlusion: undefined }));
    } catch (error) {
      setFieldErrors((current) => ({ ...current, occlusion: error instanceof Error ? error.message : "Das Bild lässt sich nicht einfügen. Probiere eine andere Bilddatei." }));
    }
  }

  function clearOcclusionImage() {
    setOcclusion((current) => current && { ...current, image: null, masks: [] });
  }

  function addAdditionalField(role: AddableFieldRole) {
    const id = `manual-field-${Date.now()}-${additionalFields.length}`;
    setAdditionalFields((current) => {
      const base = NOTE_FIELD_ROLE_LABELS[role];
      const taken = current.filter((field) => field.name === base || field.name.startsWith(`${base} `)).length;
      return [...current, { id, name: taken ? `${base} ${taken + 1}` : base, value: "", role }];
    });
    window.requestAnimationFrame(() => editorRootRef.current?.querySelector<HTMLElement>(`[data-additional-field-name="${id}"]`)?.focus());
  }

  function togglePinnedField(field: ActiveField) {
    dispatchBatch({ type: "toggle-pin", field });
  }

  function updateAnswerOption(index: number, value: string) {
    dispatchBatch({
      type: "draft",
      patch: { answerOptions: answerOptions.map((option, optionIndex) => optionIndex === index ? value : option) },
    });
    setFieldErrors((current) => ({ ...current, options: undefined }));
  }

  function removeAnswerOption(index: number) {
    if (answerOptions.length <= 2) return;
    const isCorrect = correctOptionIndices.includes(index);
    if (kind === "multiple-choice" && isCorrect && correctOptionIndices.length === 1) return;
    const nextOptions = answerOptions.filter((_, optionIndex) => optionIndex !== index);
    const nextCorrectOptionIndices = correctOptionIndices
      .filter((optionIndex) => optionIndex !== index)
      .map((optionIndex) => optionIndex > index ? optionIndex - 1 : optionIndex);
    dispatchBatch({
      type: "draft",
      patch: {
        answerOptions: nextOptions,
        correctOptionIndices: nextCorrectOptionIndices.length > 0 ? nextCorrectOptionIndices : [0],
      },
    });
    setFieldErrors((current) => ({ ...current, options: undefined, correctOptions: undefined }));
  }

  function toggleCorrectOption(index: number) {
    if (kind === "single-choice") {
      dispatchBatch({ type: "draft", patch: { correctOptionIndices: [index] } });
    } else if (kind === "multiple-choice") {
      const isCorrect = correctOptionIndices.includes(index);
      if (isCorrect && correctOptionIndices.length === 1) return;
      dispatchBatch({
        type: "draft",
        patch: {
          correctOptionIndices: isCorrect
            ? correctOptionIndices.filter((optionIndex) => optionIndex !== index)
            : [...correctOptionIndices, index].sort((left, right) => left - right),
        },
      });
    }
    setFieldErrors((current) => ({ ...current, correctOptions: undefined }));
  }

  function reportManualMediaProgress(progress: MediaSyncProgress) {
    const ratio = progress.totalBytes > 0
      ? progress.processedBytes / progress.totalBytes
      : progress.total > 0
        ? progress.completed / progress.total
        : 0;
    const byteLabel = progress.totalBytes > 0
      ? `, ${formatBytes(progress.processedBytes)} von ${formatBytes(progress.totalBytes)}`
      : "";
    setSaveProgress((current) => ({
      label: progress.currentName ? `${progress.currentName} wird hochgeladen${byteLabel}` : "Bilder werden hochgeladen",
      percent: Math.max(current?.percent ?? 0, Math.min(90, 20 + Math.round(Math.max(0, Math.min(1, ratio)) * 70))),
    }));
  }

  function startNextDraft(action: { type: "saved"; targetDeckId: string } | { type: "discard" }) {
    const nextState = reduceManualBatchSession(batchState, action);
    cleanDraftRef.current = nextState.currentDraft;
    dispatchBatch(action);
    setAdditionalFields([]);
    setOcclusion((current) => current && { ...current, image: null, masks: [] });
    pruneInlineImages({ front: nextState.currentDraft.front, back: nextState.currentDraft.back, additionalFields: [] });
    setInvalidAdditionalFieldIds([]);
    setFieldErrors({});
    const nextFocus = nextManualFocusTarget(nextState);
    setActiveField(nextFocus === "back" ? "back" : "front");
    pendingFocusRef.current = nextFocus;
  }

  function discardDraft() {
    setDiscardConfirmOpen(false);
    startNextDraft({ type: "discard" });
    clearManualDraft(accountId);
    setStatus("");
    showToast("");
  }

  function recordSavedCard(deck: Deck, mediaStatus: { status: string; message: string }) {
    startNextDraft({ type: "saved", targetDeckId: deck.id });
    const pending = mediaStatus.status === "local-pending";
    const failed = !pending && mediaStatus.status !== "cloud-ready";
    setStatusType(failed ? "alert" : pending ? "warning" : "status");
    setStatus(failed
      ? mediaStatus.message || "Die Karte ist gespeichert, aber ein Bild fehlt. Füge es noch einmal ein."
      : pending ? "Karte und Bilder sind hier gespeichert. Die Synchronisierung läuft automatisch weiter." : "");
    showToast(failed || pending ? "" : "Karte gespeichert.");
  }

  async function saveManualCard() {
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    try {
      const normalizedFieldNames = additionalFields.map((field) => field.name.trim().toLocaleLowerCase("de-DE"));
      const invalidFieldIds = additionalFields
        .filter((field, index) => !normalizedFieldNames[index] || normalizedFieldNames.filter((name) => name === normalizedFieldNames[index]).length > 1)
        .map((field) => field.id);
      if (invalidFieldIds.length) {
        showToast("");
        setInvalidAdditionalFieldIds(invalidFieldIds);
        setStatusType("alert");
        setStatus("Jedes Feld braucht einen eigenen Namen.");
        window.requestAnimationFrame(() => editorRootRef.current?.querySelector<HTMLElement>(`[data-additional-field-name="${invalidFieldIds[0]}"]`)?.focus());
        return;
      }
      setInvalidAdditionalFieldIds([]);
      const snapshot = {
        ...manualInput(),
        answerOptions: [...answerOptions],
        additionalFields: additionalFields.map((field) => ({ ...field })),
      } satisfies ManualCreationInput;
      const validation = workflow.validateManualCard(snapshot);
      if (!validation.ok) {
        showToast("");
        setFieldErrors(validation.errors);
        setStatusType("alert");
        setStatus("Prüfe die markierten Felder.");
        const firstInvalidTarget: ManualFocusTarget = validation.errors.front
          ? "front"
          : validation.errors.options || validation.errors.correctOptions
            ? "option-0"
            : "back";
        setActiveField(firstInvalidTarget === "front" ? "front" : "back");
        window.requestAnimationFrame(() => focusField(firstInvalidTarget));
        return;
      }

      const creatingDeck = useNewDeck;
      if (!creatingDeck && !decks.some((deck) => deck.id === selectedDeckId)) throw new Error("Den gewählten Stapel gibt es nicht mehr. Wähle einen anderen oder lege einen neuen an.");
      const attachmentSnapshot = workflow.getReferencedManualImages(snapshot);
      const hasAttachments = attachmentSnapshot.length > 0;
      showToast("");
      setStatus("");
      setSaveProgress({
        label: hasAttachments ? "Bilder werden lokal gesichert" : "Karte wird lokal gespeichert",
        percent: hasAttachments ? 5 : 15,
      });
      const preparedMedia = await workflow.prepareManualMedia(attachmentSnapshot);
      setSaveProgress((current) => ({
        label: "Karte wird lokal gespeichert",
        percent: Math.max(current?.percent ?? 0, 15),
      }));

      const saved = await onSaveManualNote({
        deckId: creatingDeck ? null : selectedDeckId,
        deckName: deckName.trim() || "Manueller Kartenstapel",
        content: validation.content,
        media: validation.media,
      });
      if (!saved?.cardIds.length) throw new Error("Karte nicht gespeichert. Versuche es erneut.");
      clearManualDraft(accountId);
      if (creatingDeck) {
        setUseNewDeck(false);
        onTargetDeckChange(saved.deck.id);
      }

      const mediaResult = await workflow.syncManualMedia(preparedMedia, { onProgress: reportManualMediaProgress });
      setSaveProgress({
        label: "Speichervorgang abgeschlossen",
        percent: 100,
      });
      recordSavedCard(saved.deck, mediaResult);
    } catch (error) {
      setSaveProgress(null);
      showToast("");
      setStatusType("alert");
      setStatus(error instanceof Error ? error.message : "Karte nicht gespeichert. Versuche es erneut.");
    } finally {
      saveInFlightRef.current = false;
    }
  }

  const isSingleChoice = kind === "single-choice";
  const isMultipleChoice = kind === "multiple-choice";
  const isChoice = isSingleChoice || isMultipleChoice;
  const isOcclusion = occlusion !== null;
  const answerLabel = isOcclusion ? "Zusatz (optional)" : kind === "cloze" ? "Zusatzinfo" : isChoice ? "Erklärung (optional)" : "Rückseite";
  const frontLabel = isOcclusion ? "Überschrift (optional)" : kind === "cloze" ? "Cloze-Text" : isChoice ? "Frage" : "Vorderseite";
  const isCloze = kind === "cloze";
  const isReverse = kind === "basic-reversed";
  const nextClozeGroup = Math.max(0, ...Array.from(front.matchAll(/\{\{c(\d+)::/gi), (match) => Number(match[1]) || 0)) + 1;

  const preview = React.useMemo(() => {
    if (!previewOpen) return null;
    const validation = workflow.validateManualCard(manualInput());
    return validation.ok ? createNote({ content: validation.content, deckId: "preview", media: validation.media }) : null;
  }, [additionalFields, answerOptions, back, kind, correctOptionIndices, front, imageRegistryVersion, occlusion, previewOpen, tags, typeIn, workflow]);
  const toolsField = toolbarField === "back" || additionalFields.some((field) => field.id === toolbarField) ? toolbarField : "front";
  const fieldTools = (field: string) => ({ documentTools: true, toolbarHost: toolsField === field ? textToolsHost : null, isActive: toolsField === field });
  const shouldShowPdfViewer = documentMode && isPdfDocument(document) && Boolean(documentObjectUrl);

  const pickDeck = !useNewDeck && decks.length > 0;
  const toggleDeckLabel = useNewDeck && decks.length > 0 ? "Stapel auswählen" : "Neuen Stapel erstellen";
  function toggleNewDeck() {
    setUseNewDeck((value) => {
      const next = !value;
      const nextDeckId = next ? "" : selectedDeckId || decks[0]?.id || "";
      if (!next && nextDeckId !== initialTargetDeckId) onTargetDeckChange(nextDeckId);
      dispatchBatch({ type: "target-deck", deckId: nextDeckId });
      return next;
    });
  }
  // On a phone the button changes its place with the mode; the focus follows it.
  const focusSourceButton = () => requestAnimationFrame(() => sourceButtonRef.current?.focus());
  const sourceButton = documentMode
    ? <ActionButton ref={sourceButtonRef} type="button" variant="secondary" icon={X} disabled={isSaving} onClick={() => { closeDocument(); focusSourceButton(); }}>Quelle schließen</ActionButton>
    : <ActionButton ref={sourceButtonRef} type="button" variant="secondary" icon={FileText} onClick={() => { setDocumentMode(true); focusSourceButton(); }}>PDF/Text anfügen</ActionButton>;
  const previewButton = <ActionButton ref={previewButtonRef} type="button" variant="secondary" icon={Eye} disabled={isSaving} onClick={() => setPreviewOpen(true)}>Vorschau</ActionButton>;
  const cardOptions = (
    <div className="grid min-w-0 gap-4 md:flex md:flex-wrap md:items-end md:gap-x-6" data-testid="manual-card-options">
      <div className="grid min-w-0 gap-2">
        <span className="core-field-label">Lernrichtung</span>
        <CoreSegmentedControl
          ariaLabel="Lernrichtung"
          className="core-learning-direction-control"
          options={LEARNING_DIRECTION_OPTIONS}
          value={isReverse ? "both" : "standard"}
          disabled={isChoice || isCloze || isOcclusion}
          onValueChange={(value) => dispatchBatch({ type: "draft", patch: { kind: value === "both" ? "basic-reversed" : "basic" } })}
        />
      </div>
      {!isOcclusion && (kind === "basic" || kind === "basic-reversed") ? (
        <div className="grid min-w-0 gap-2">
          <span className="core-field-label" aria-hidden="true">Antwort</span>
          <div className="flex md:min-h-[var(--core-selection-height)] md:items-center">
            <CoreTooltip label="Du tippst die Antwort ein und CoRe vergleicht sie Zeichen für Zeichen.">
              <CoreSwitch checked={typeIn} onCheckedChange={setTypeIn} label="Eintippen" aria-label="Antwort eintippen" />
            </CoreTooltip>
          </div>
        </div>
      ) : null}
    </div>
  );

  const editor = (
    <div ref={editorRootRef} className="core-manual-editor grid min-w-0 content-start gap-4" aria-busy={isSaving || undefined}>
      <div data-testid="manual-draft-controls" className="grid min-w-0 gap-4" inert={isSaving} aria-disabled={isSaving || undefined}>
        <div className="grid min-w-0 gap-3">
          <div className="grid min-w-0 gap-2">
            <div className="flex min-w-0 items-center justify-between gap-2 core-field-label">
              {pickDeck ? "Kartenstapel" : "Neuer Kartenstapel"}
              {phone && !documentMode ? sourceButton : null}
            </div>
            <div className="flex min-w-0 gap-2 md:gap-3">
              {pickDeck ? (
                <DeckSelect
                  ariaLabel="Kartenstapel"
                  className="min-w-0 flex-1"
                  value={selectedDeckId}
                  decks={decks}
                  specialOption={targetDeckMissing ? {
                    value: "",
                    label: "Zielstapel nicht gefunden",
                    icon: CircleAlert,
                    tone: "danger",
                  } : undefined}
                  onValueChange={(deckId) => {
                    onTargetDeckChange(deckId);
                    dispatchBatch({ type: "target-deck", deckId });
                  }}
                />
              ) : <input className="core-field min-w-0 flex-1" aria-label="Neuer Kartenstapel" value={deckName} onChange={(event) => setDeckName(event.target.value)} />}
              {phone
                ? <CoreTooltip label={toggleDeckLabel}><IconButton type="button" className="shrink-0" icon={pickDeck ? Plus : Layers} label={toggleDeckLabel} onClick={toggleNewDeck} /></CoreTooltip>
                : <ActionButton type="button" variant="secondary" className="shrink-0" icon={Layers} onClick={toggleNewDeck}>{toggleDeckLabel}</ActionButton>}
            </div>
          </div>
          {targetDeckMissing && !useNewDeck ? (
            <p className="core-status-error core-body" role="alert">
              Den gewählten Stapel gibt es nicht mehr. Wähle einen anderen oder lege einen neuen an.
            </p>
          ) : null}
        </div>

        {phone ? null : cardOptions}

        <EditorToolbar className="core-manual-tools" aria-label="Kartenwerkzeuge"
          modes={<CoreSegmentedControl
            ariaLabel="Fragentyp"
            className="core-question-type-control core-editor-toolbar-modes"
            options={QUESTION_TYPE_OPTIONS}
            value={isOcclusion ? "image-occlusion" : isChoice ? kind : "standard"}
            onValueChange={(value) => value === "image-occlusion" ? (setOcclusion((current) => current ?? { image: null, mode: "hide-all-guess-one", masks: [] }), dispatchBatch({ type: "draft", patch: { kind: "basic" } })) : (setOcclusion(null), dispatchBatch({
              type: "draft",
              patch: value === "standard" ? { kind: isChoice ? "basic" : kind } : choiceKindPatch(currentDraft, value),
            }))}
          />}
>
          <EditorToolbarContext><div ref={setTextToolsHost} className="core-editor-toolbar-text" /></EditorToolbarContext>
        </EditorToolbar>

      <div className="core-manual-sides grid min-w-0 gap-4">
        <div data-manual-focus="front" className="grid min-w-0 gap-2 core-field-label">
          <div className="flex min-h-button items-center justify-between gap-2">
            <span>{frontLabel}</span>
            <KeepFieldPin isPinned={pinnedFields.front} label={frontLabel} onToggle={() => togglePinnedField("front")} />
          </div>
          <RichTextEditor value={front} onFocus={() => { setActiveField("front"); setToolbarField("front"); }} onChange={(value) => {
            const hasClozeMarkup = /\{\{c\d+::/i.test(value);
            dispatchBatch({
              type: "draft",
              patch: {
                front: value,
                ...(!isChoice && !isOcclusion ? { kind: hasClozeMarkup ? "cloze" : kind === "cloze" ? "basic" : kind } : {}),
              },
            });
            setFieldErrors((current) => ({ ...current, front: undefined }));
          }} clozeActions={isChoice || isOcclusion ? undefined : { groupId: nextClozeGroup }} imageActions={imageActions} {...fieldTools("front")} minHeightClass={isOcclusion ? "min-h-20" : "min-h-32"} ariaLabel={isChoice ? `${isSingleChoice ? "Single" : "Multiple"}-Choice-Frage` : frontLabel} ariaInvalid={Boolean(fieldErrors.front)} />
          {fieldErrors.front ? <p className="core-caption font-medium text-core-danger" role="alert">{fieldErrors.front}</p> : null}
        </div>
        {occlusion ? (
          <div data-manual-focus="occlusion" className="grid min-w-0 gap-2 core-field-label">
            <span>Bild und Masken</span>
            {occlusion.image && inlineMediaUrls[occlusion.image] ? (
              <>
                <React.Suspense fallback={<p className="core-body text-core-muted" role="status">Masken-Editor wird geladen …</p>}>
                  <OcclusionEditor
                    imageUrl={inlineMediaUrls[occlusion.image]}
                    imageAlt={imageDraftsRef.current.get(occlusion.image)?.attachment.originalName ?? "Bild"}
                    masks={occlusion.masks}
                    mode={occlusion.mode}
                    disabled={isSaving}
                    onMasksChange={(masks) => { setOcclusion((current) => current && { ...current, masks }); setFieldErrors((current) => ({ ...current, occlusion: undefined })); }}
                    onModeChange={(mode) => setOcclusion((current) => current && { ...current, mode })}
                  />
                </React.Suspense>
                <ActionButton type="button" variant="secondary" icon={ImagePlus} className="w-fit" disabled={isSaving} onClick={() => occlusion.masks.length > 0 ? setImageChangeConfirmOpen(true) : clearOcclusionImage()}>Anderes Bild wählen</ActionButton>
              </>
            ) : (
              <FileDropField accept="image/*" pasteImages ariaLabel="Bild einfügen oder ablegen" prompt="Bild hier ablegen oder mit Strg+V einfügen" actionLabel="Bild auswählen" busy={isPreparingImage} disabled={isSaving} onFile={chooseOcclusionImage} />
            )}
            {fieldErrors.occlusion ? <p className="core-caption font-medium text-core-danger" role="alert">{fieldErrors.occlusion}</p> : null}
          </div>
        ) : null}
        {isChoice ? (
          <fieldset className="grid gap-3">
            <legend className="mb-2 core-field-label">
              Antwortoptionen und {isSingleChoice ? "richtige Antwort" : "richtige Antworten"}
            </legend>
            {answerOptions.map((option, index) => {
              const isCorrect = correctOptionIndices.includes(index);
              const correctnessLocked = isMultipleChoice && isCorrect && correctOptionIndices.length === 1;
              const removalLocked = answerOptions.length <= 2 || (isMultipleChoice && correctnessLocked);
              return (
                <div key={index} className="flex min-w-0 items-center gap-2">
                  <span className="grid size-control shrink-0 place-items-center">
                    {isSingleChoice
                      ? <CoreRadio name="manual-correct-option" checked={isCorrect} disabled={correctnessLocked} invalid={Boolean(fieldErrors.correctOptions)} onCheckedChange={() => toggleCorrectOption(index)} aria-label={`Option ${index + 1} als richtig markieren`} />
                      : <CoreCheckbox checked={isCorrect} disabled={correctnessLocked} invalid={Boolean(fieldErrors.correctOptions)} onCheckedChange={() => toggleCorrectOption(index)} aria-label={`Option ${index + 1} als richtig markieren`} />}
                  </span>
                  <input data-manual-focus={index === 0 ? "option-0" : undefined} className="core-field min-w-0 flex-1" value={option} onChange={(event) => updateAnswerOption(index, event.target.value)} placeholder={`Option ${index + 1}`} aria-label={`Antwortoption ${index + 1}`} aria-invalid={Boolean(fieldErrors.options)} />
                  <IconButton type="button" variant="ghost" icon={X} label={`Antwortoption ${index + 1} entfernen`} onClick={() => removeAnswerOption(index)} disabled={removalLocked} />
                </div>
              );
            })}
            <ActionButton type="button" variant="secondary" icon={Plus} onClick={() => dispatchBatch({ type: "draft", patch: { answerOptions: [...answerOptions, ""] } })} className="w-fit">Option hinzufügen</ActionButton>
            {fieldErrors.options ? <p className="core-caption font-medium text-core-danger" role="alert">{fieldErrors.options}</p> : null}
            {fieldErrors.correctOptions ? <p className="core-caption font-medium text-core-danger" role="alert">{fieldErrors.correctOptions}</p> : null}
          </fieldset>
        ) : null}
        <div data-manual-focus="back" className="grid min-w-0 gap-2 core-field-label">
          <div className="flex min-h-button items-center justify-between gap-2">
            <span>{answerLabel}</span>
            <KeepFieldPin isPinned={pinnedFields.back} label={answerLabel} onToggle={() => togglePinnedField("back")} />
          </div>
          <RichTextEditor value={back} onFocus={() => { setActiveField("back"); setToolbarField("back"); }} onChange={(value) => {
            dispatchBatch({ type: "draft", patch: { back: value } });
            setFieldErrors((current) => ({ ...current, back: undefined }));
          }} imageActions={imageActions} {...fieldTools("back")} minHeightClass="min-h-32" ariaLabel={answerLabel} ariaInvalid={Boolean(fieldErrors.back)} />
          {fieldErrors.back ? <p className="core-caption font-medium text-core-danger" role="alert">{fieldErrors.back}</p> : null}
        </div>
      </div>

      <div className="grid gap-4">
          {additionalFields.map((field, index) => {
            const fieldLabel = field.name || `Feld ${index + 1}`;
            const invalidName = invalidAdditionalFieldIds.includes(field.id);
            return (
              <div key={field.id} className="grid min-w-0 gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <input
                    className="core-manual-field-name core-field-label"
                    value={field.name}
                    aria-label="Feldname"
                    data-additional-field-name={field.id}
                    aria-invalid={invalidName || undefined}
                    aria-describedby={invalidName ? `additional-field-error-${field.id}` : undefined}
                    onChange={(event) => {
                      setAdditionalFields((current) => current.map((candidate) => candidate.id === field.id ? { ...candidate, name: event.target.value } : candidate));
                      setInvalidAdditionalFieldIds((current) => current.filter((id) => id !== field.id));
                    }}
                  />
                  <div className="ml-auto flex min-w-0 items-center gap-1">
                    <CoreSelect ariaLabel={`Rolle von ${fieldLabel}`} className="core-manual-field-role" value={field.role} options={FIELD_ROLE_OPTIONS} onValueChange={(role) => setAdditionalFields((current) => current.map((candidate) => candidate.id === field.id ? { ...candidate, role: role as AddableFieldRole } : candidate))} />
                    {index > 0 ? <IconButton type="button" variant="ghost" icon={ArrowUp} label={`${fieldLabel} nach oben`} onClick={() => setAdditionalFields((current) => {
                      const next = [...current];
                      [next[index - 1], next[index]] = [next[index], next[index - 1]];
                      return next;
                    })} /> : null}
                    {index < additionalFields.length - 1 ? <IconButton type="button" variant="ghost" icon={ArrowDown} label={`${fieldLabel} nach unten`} onClick={() => setAdditionalFields((current) => {
                      const next = [...current];
                      [next[index], next[index + 1]] = [next[index + 1], next[index]];
                      return next;
                    })} /> : null}
                    <IconButton type="button" variant="ghost" icon={X} label={`${fieldLabel} entfernen`} onClick={() => {
                      const next = additionalFields.filter((candidate) => candidate.id !== field.id);
                      pruneInlineImages({ front, back, additionalFields: next, occlusion: occlusion?.image ? { image: occlusion.image, mode: occlusion.mode, masks: occlusion.masks } : undefined });
                      setAdditionalFields(next);
                    }} />
                  </div>
                </div>
                {invalidName ? <span id={`additional-field-error-${field.id}`} className="core-caption font-medium text-core-danger" role="alert">Jedes Feld braucht einen eigenen Namen.</span> : null}
                <RichTextEditor value={field.value} onFocus={() => setToolbarField(field.id)} onChange={(value) => {
                  const next = additionalFields.map((candidate) => candidate.id === field.id ? { ...candidate, value } : candidate);
                  setAdditionalFields(next);
                }} imageActions={imageActions} {...fieldTools(field.id)} ariaLabel={`Inhalt von ${fieldLabel}`} minHeightClass="min-h-24" />
              </div>
            );
          })}
          <NoteBlockControls
            fieldRoles={FIELD_ROLE_OPTIONS.map((option) => option.value).filter((role) => !isOcclusion || role !== "prompt")}
            onAddField={addAdditionalField}
          />
      </div>

      {/* Neither option applies to choice, cloze and occlusion cards. */}
      {phone && !isChoice && !isCloze && !isOcclusion ? (
        <Disclosure summary={<>Weitere Optionen<span className="font-normal text-core-muted">{[isReverse ? "Beide Richtungen" : "", typeIn ? "Eintippen an" : ""].filter(Boolean).join(", ") || "Lernrichtung, Eintippen"}</span></>}>
          <div className="mt-3">{cardOptions}</div>
        </Disclosure>
      ) : null}

      <div className="grid gap-4">
        <TagInput tags={tags} loadDirectory={listTagDirectory} onChange={(next) => dispatchBatch({ type: "draft", patch: { tags: next } })} />
      </div>
      </div>
      {saveProgress ? (
        <div
          ref={saveProgressRef}
          className="relative overflow-hidden rounded-inset bg-core-subtle px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-core-focus focus-visible:ring-offset-2"
          data-testid="manual-save-progress"
          role="progressbar"
          aria-label="Fortschritt der Kartenspeicherung"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={saveProgress.percent}
          aria-valuetext={`${saveProgress.label}, ${saveProgress.percent} Prozent`}
          aria-live="polite"
          tabIndex={-1}
        >
          <span
            data-testid="manual-save-progress-fill"
            className="core-creation-progress-fill pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-500 ease-out motion-reduce:transition-none"
            style={{ width: `${saveProgress.percent}%` }}
            aria-hidden="true"
          />
          <div className="relative flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 break-words core-body font-semibold text-core-text">{saveProgress.label}</p>
            <p className="shrink-0 core-body font-semibold tabular-nums text-core-action">{saveProgress.percent} %</p>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2" data-testid="manual-actions">
        {phone ? previewButton : null}
        <ActionButton data-testid="manual-save-button" type="button" variant="primary" icon={Save} className="max-md:flex-1" loading={isSaving} disabled={isPreparingImage || isSaving} onClick={() => void saveManualCard()}>
          {isSaving ? "Karte wird gespeichert" : "Karte speichern"}
        </ActionButton>
        {batchState.createdCount > 0 ? (
          <ActionButton type="button" variant="secondary" disabled={isSaving} onClick={() => draftDirty ? setFinishConfirmOpen(true) : finish()}>
            Fertig
          </ActionButton>
        ) : null}
        <ActionButton ref={discardButtonRef} type="button" variant="destructive-secondary" className="ml-auto" disabled={!draftDirty || isSaving || isPreparingImage} onClick={() => setDiscardConfirmOpen(true)}>
          Entwurf verwerfen
        </ActionButton>
      </div>
      <p className="core-body text-core-muted">{batchState.createdCount} {batchState.createdCount === 1 ? "Karte" : "Karten"} in dieser Sitzung erstellt.</p>
      <ActionDialog
        open={finishConfirmOpen}
        title="Ungespeicherten Entwurf verwerfen?"
        description="Nur die aktuelle Eingabe geht verloren. Gespeicherte Karten bleiben."
        confirmLabel="Verwerfen und abschließen"
        cancelLabel="Weiter bearbeiten"
        destructive
        onCancel={() => setFinishConfirmOpen(false)}
        onConfirm={() => { setFinishConfirmOpen(false); finish(); }}
      />
      <ActionDialog
        open={discardConfirmOpen}
        title="Entwurf verwerfen?"
        description="Nur die aktuelle Eingabe geht verloren. Gespeicherte Karten bleiben."
        confirmLabel="Verwerfen"
        cancelLabel="Weiter bearbeiten"
        destructive
        onCancel={() => setDiscardConfirmOpen(false)}
        onConfirm={discardDraft}
        restoreFocus={(reason) => reason === "confirm" ? focusField() : discardButtonRef.current?.focus()}
      />
      <ActionDialog
        open={imageChangeConfirmOpen}
        title="Vorhandene Masken verwerfen?"
        description="Deine Masken passen nur auf dieses Bild. Beim Wechsel werden sie gelöscht."
        confirmLabel="Masken verwerfen"
        cancelLabel="Bild behalten"
        destructive
        onCancel={() => setImageChangeConfirmOpen(false)}
        onConfirm={() => { setImageChangeConfirmOpen(false); clearOcclusionImage(); }}
      />
      {status ? <p className={`core-body ${statusType === "alert" ? "core-status-error" : statusType === "warning" ? "core-status-warning" : "core-status-info"}`} role={statusType === "alert" ? "alert" : "status"} aria-live="polite">{status}</p> : null}
      <CardPreviewDialog
        open={previewOpen}
        note={preview?.note ?? null}
        cards={preview?.cards ?? []}
        mediaUrls={inlineMediaUrls}
        onOpenChange={setPreviewOpen}
        returnFocusRef={previewButtonRef}
      />
    </div>
  );

  return (
    <div className="grid min-w-0 content-start gap-6">
      {renderHeader(
        phone ? undefined : <div className="flex gap-2">{sourceButton}{previewButton}</div>,
      )}
      {documentMode ? (
        <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${document ? "xl:grid-cols-2" : ""}`}>
          <div className="grid min-w-0 content-start" inert={isSaving} aria-disabled={isSaving || undefined}>
            {phone ? <div className="mb-4 justify-self-end">{sourceButton}</div> : null}
            {document ? (
              <FileReplaceArea key={document.id} className={shouldShowPdfViewer ? "xl:sticky xl:top-[calc(var(--shell-sticky-top,0px)+var(--core-space-sm))]" : "grid gap-3"} accept={MANUAL_SOURCE_DOCUMENT_ACCEPT} label="Andere Datei auswählen" onFile={handleDocument} disabled={isSaving}>
                {(replaceButton) => shouldShowPdfViewer ? <PdfDocumentViewer document={document} src={documentObjectUrl} onSelection={applySelection} action={replaceButton} /> : <>
                  <div className="core-pdf-head"><SourceFileName name={document.fileName} /><div className="core-pdf-actions">{replaceButton}</div></div>
                  {documentText ? (
                    <div className="max-h-[40rem] min-h-[40rem] overflow-auto rounded-panel border border-core-border bg-core-surface p-4 core-body leading-6 text-core-text" onMouseUp={captureSelection} onKeyUp={captureSelection} tabIndex={0}>
                      <pre className="whitespace-pre-wrap break-words font-sans">{documentText}</pre>
                    </div>
                  ) : <p className="core-body text-core-muted">{documentStatusMessage(document)}</p>}
                </>}
              </FileReplaceArea>
            ) : <FileDropField accept={MANUAL_SOURCE_DOCUMENT_ACCEPT} label={`Quelle (${MANUAL_SOURCE_DOCUMENT_LABEL})`} ariaLabel="Quelldatei auswählen oder ablegen" prompt="PDF-, Text- oder Markdown-Datei hier ablegen" actionLabel="Datei auswählen" onFile={handleDocument} disabled={isSaving} />}
          </div>
          {editor}
        </div>
      ) : (
        editor
      )}
    </div>
  );
}
