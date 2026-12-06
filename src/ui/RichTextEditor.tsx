import React from "react";
import { createPortal } from "react-dom";
import { Baseline, Bold, Braces, Eraser, Highlighter, ImagePlus, Italic, MoreHorizontal, List, ListOrdered, PenLine, Redo2, RemoveFormatting, Sigma, Strikethrough, Underline, Undo2, Unlink } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { sanitizeCardHtml } from "../htmlSafety.ts";
import { normalizeRichTextEditorHtml, normalizeRichTextForEditor, textToCardHtml } from "../richText.ts";
import { CoreTooltip } from "./tooltipUi.tsx";
import { EDITOR_COLOR_PRESETS, ColorPicker } from "./ColorPicker.tsx";

const textColorPresets = ["#181d25", "#667492", ...EDITOR_COLOR_PRESETS.slice(0, 5)];
const highlightColorPresets = EDITOR_COLOR_PRESETS.slice(7);

interface TextSelectionOffsets {
  start: number;
  end: number;
}

export interface RichTextClozeSpan {
  start: number;
  end: number;
  contentStart: number;
  contentEnd: number;
}

const clozePattern = /\{\{c(\d+)::((?:(?!::|\}\})[\s\S])*)(?:::((?:(?!\}\})[\s\S])*))?\}\}/g;
const inlineMediaReferenceAttribute = "data-core-media-ref";
const stableImageReferencePattern = /^[a-f0-9]{40}$/;

interface PreparedRichTextImage {
  reference: string;
  previewUrl: string;
  alt: string;
}

export interface RichTextImageActions {
  mediaUrls: Record<string, string>;
  prepare: (file: File) => Promise<PreparedRichTextImage>;
}

/** SHA-1 references are case-insensitive; imported file names keep their exact spelling. */
function mediaReference(value: string): string {
  return stableImageReferencePattern.test(value.toLowerCase()) ? value.toLowerCase() : value;
}

/** Restores stored references of displayed media; with image actions, foreign URLs (blob:, data:, http:) are dropped, plain media names stay. */
function canonicalizeRichTextMedia(html: string, stripUnmanagedImages: boolean): string {
  const sanitized = sanitizeCardHtml(html);
  if (typeof document === "undefined" || !/<img\b/i.test(sanitized)) return sanitized;
  const root = document.createElement("div");
  root.innerHTML = sanitized;
  for (const image of Array.from(root.querySelectorAll("img"))) {
    const stored = String(image.getAttribute(inlineMediaReferenceAttribute) ?? "").trim();
    const source = String(image.getAttribute("src") ?? "").trim();
    if (stored) {
      image.setAttribute("src", mediaReference(stored));
      image.removeAttribute(inlineMediaReferenceAttribute);
    } else if (stableImageReferencePattern.test(source.toLowerCase())) {
      image.setAttribute("src", source.toLowerCase());
    } else if (stripUnmanagedImages && (!source || /^[a-z][a-z0-9+.-]*:/i.test(source))) {
      image.remove();
    }
  }
  return sanitizeCardHtml(root.innerHTML);
}

function hydrateRichTextMedia(html: string, mediaUrls: Record<string, string>): string {
  const normalized = normalizeRichTextForEditor(html);
  if (typeof document === "undefined" || !/<img\b/i.test(normalized) || Object.keys(mediaUrls).length === 0) return normalized;
  const root = document.createElement("div");
  root.innerHTML = normalized;
  for (const image of Array.from(root.querySelectorAll("img"))) {
    const source = String(image.getAttribute("src") ?? "").trim();
    const reference = mediaReference(source);
    const previewUrl = mediaUrls[reference];
    if (!reference || /^[a-z][a-z0-9+.-]*:/i.test(reference) || !/^(?:blob:|data:image\/)/i.test(previewUrl ?? "")) continue;
    image.setAttribute(inlineMediaReferenceAttribute, reference);
    image.setAttribute("src", previewUrl);
  }
  return root.innerHTML;
}

function stripUnknownRichTextImages(html: string, mediaUrls: Record<string, string>): string {
  if (typeof document === "undefined" || !/<img\b/i.test(html)) return html;
  const root = document.createElement("div");
  root.innerHTML = html;
  for (const image of Array.from(root.querySelectorAll("img"))) {
    const reference = String(image.getAttribute("src") ?? "").trim().toLowerCase();
    if (!stableImageReferencePattern.test(reference) || !mediaUrls[reference]) image.remove();
  }
  return root.innerHTML;
}

function normalizeClozeGroupId(groupId: number | undefined) {
  return Number.isFinite(groupId) ? Math.max(1, Math.floor(groupId ?? 1)) : 1;
}

function getRichTextClozeSpans(text: string): RichTextClozeSpan[] {
  return Array.from(text.matchAll(clozePattern), (match) => {
    const start = match.index;
    const contentStart = start + `{{c${match[1]}::`.length;
    const contentEnd = contentStart + match[2].length;
    return { start, end: start + match[0].length, contentStart, contentEnd };
  });
}

export function findRichTextClozeSpan(text: string, selection: TextSelectionOffsets): RichTextClozeSpan | null {
  const isCollapsed = selection.start === selection.end;
  const matches = getRichTextClozeSpans(text).filter((span) =>
    isCollapsed
      ? selection.start >= span.start && selection.start <= span.end
      : selection.start >= span.start && selection.end <= span.end,
  );
  return matches.length === 1 ? matches[0] : null;
}

export function selectionOverlapsRichTextCloze(text: string, selection: TextSelectionOffsets): boolean {
  return getRichTextClozeSpans(text).some((span) =>
    selection.start === selection.end
      ? selection.start >= span.start && selection.start <= span.end
      : selection.start < span.end && selection.end > span.start,
  );
}

const documentFormatCommands = ["bold", "italic", "underline", "strikeThrough", "insertUnorderedList", "insertOrderedList"] as const;
type DocumentFormatState = Partial<Record<(typeof documentFormatCommands)[number], boolean>>;

function ToolbarButton({ label, icon: Icon, onRun, disabled = false, pressed }: { label: string; icon: LucideIcon; onRun: () => void; disabled?: boolean; pressed?: boolean }) {
  return (
    <CoreTooltip label={label}>
      <button
        type="button"
        className="core-rich-text-tool"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        onClick={onRun}
      >
        <Icon size={16} aria-hidden="true" />
      </button>
    </CoreTooltip>
  );
}

interface RichTextEditorProps {
  /** `null` renders no toolbar, e.g. while the shared host is not mounted yet or another field owns it. */
  toolbarHost?: HTMLElement | null;
  value?: string;
  onChange?: (value: string) => void;
  onFocus?: (event: React.FocusEvent<HTMLDivElement>) => void;
  isActive?: boolean;
  minHeightClass?: string;
  ariaLabel: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  clozeActions?: {
    groupId: number;
  };
  imageActions?: RichTextImageActions;
  toolbarOnFocus?: boolean;
  /** `essential` keeps bold, italic, underline, highlight and lists for narrow side panels. */
  documentTools?: boolean | "essential";
  /** `false` when the caller owns undo and redo, like the mind map with its own history. */
  documentHistory?: boolean;
  documentSettings?: React.ReactNode;
}

export function RichTextEditor({ value = "", onChange, onFocus, isActive = false, minHeightClass = "min-h-48", ariaLabel, ariaInvalid = false, ariaDescribedBy, clozeActions, imageActions, toolbarHost, toolbarOnFocus = false, documentTools = false, documentHistory = true, documentSettings }: RichTextEditorProps) {
  const editorRef = React.useRef<HTMLDivElement>(null);
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  const imageInputRef = React.useRef<HTMLInputElement>(null);
  const selectionRef = React.useRef<Range | null>(null);
  const isFocusedRef = React.useRef(false);
  // Only input changes a field: focusing and leaving it keeps stored (also imported) HTML untouched.
  const editedSinceFocusRef = React.useRef(false);
  const [focusWithin, setFocusWithin] = React.useState(false);
  const lastEmittedNormalizedHtmlRef = React.useRef("");
  const normalizedValue = React.useMemo(() => normalizeRichTextForEditor(value), [value]);
  const [textColor, setTextColor] = React.useState<string>(textColorPresets[0]);
  const [highlightColor, setHighlightColor] = React.useState<string>(highlightColorPresets[2]);
  const [colorMenuOpen, setColorMenuOpen] = React.useState(false);
  const [clozeStatus, setClozeStatus] = React.useState("");
  const [fileDragging, setFileDragging] = React.useState(false);
  const [imageStatus, setImageStatus] = React.useState("");
  const [imageError, setImageError] = React.useState("");
  const [isPreparingImages, setIsPreparingImages] = React.useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = React.useState(false);
  const [formatState, setFormatState] = React.useState<DocumentFormatState>({});
  const moreToolsId = React.useId();
  const clozeStatusId = React.useId();
  const imageStatusId = React.useId();

  React.useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const isLocalEditorUpdate = normalizedValue === lastEmittedNormalizedHtmlRef.current && (isFocusedRef.current || hasEditorSelection());
    if (isLocalEditorUpdate) return;

    const hydratedValue = hydrateRichTextMedia(normalizedValue, imageActions?.mediaUrls ?? {});
    if (editor.innerHTML !== hydratedValue) {
      const selection = isFocusedRef.current ? captureTextSelection() : null;
      editor.innerHTML = hydratedValue;
      restoreTextSelection(selection);
    }
    lastEmittedNormalizedHtmlRef.current = normalizedValue;
  }, [imageActions?.mediaUrls, normalizedValue]);

  React.useEffect(() => {
    if (!documentTools || typeof document === "undefined") return undefined;
    const update = () => { if (hasEditorSelection()) refreshFormatState(); };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [documentTools]);

  function refreshFormatState() {
    if (!documentTools) return;
    const next: DocumentFormatState = {};
    for (const command of documentFormatCommands) next[command] = document.queryCommandState(command);
    setFormatState((current) => Object.entries(next).every(([key, value]) => current[key as keyof DocumentFormatState] === value) ? current : next);
  }

  function hasEditorSelection() {
    const editor = editorRef.current;
    if (!editor || typeof window === "undefined") return false;

    const selection = window.getSelection();
    if (!selection?.rangeCount) return false;
    return editor.contains(selection.anchorNode) && editor.contains(selection.focusNode);
  }

  function captureTextSelection() {
    const editor = editorRef.current;
    if (!editor || typeof window === "undefined") return null;

    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;

    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return null;

    const beforeRange = range.cloneRange();
    beforeRange.selectNodeContents(editor);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const start = beforeRange.toString().length;

    return {
      start,
      end: start + range.toString().length,
    };
  }

  function findTextPosition(node: Node, offset: number): { node: Node; offset: number } {
    let remaining = Math.max(0, offset);
    let fallback = { node, offset: node.childNodes.length };

    function visit(currentNode: Node): { node: Node; offset: number } | null {
      if (currentNode.nodeType === 3) {
        const textLength = currentNode.textContent?.length ?? 0;
        if (remaining <= textLength) return { node: currentNode, offset: remaining };
        remaining -= textLength;
        fallback = { node: currentNode, offset: textLength };
        return null;
      }

      for (const child of Array.from(currentNode.childNodes)) {
        const found = visit(child);
        if (found) return found;
      }

      fallback = { node: currentNode, offset: currentNode.childNodes.length };
      return null;
    }

    return visit(node) ?? fallback;
  }

  function rangeFromTextOffsets(selectionOffsets: TextSelectionOffsets | null) {
    const editor = editorRef.current;
    if (!editor || !selectionOffsets || typeof document === "undefined") return null;

    const start = findTextPosition(editor, selectionOffsets.start);
    const end = findTextPosition(editor, selectionOffsets.end);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  }

  function restoreTextSelection(selectionOffsets: TextSelectionOffsets | null) {
    const range = rangeFromTextOffsets(selectionOffsets);
    if (!range || typeof window === "undefined") return;

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    selectionRef.current = range.cloneRange();
  }

  function saveSelection() {
    const editor = editorRef.current;
    if (!editor || typeof window === "undefined") return;

    const selection = window.getSelection();
    if (!selection?.rangeCount) return;

    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;
    selectionRef.current = range.cloneRange();
  }

  function restoreSelection() {
    const editor = editorRef.current;
    if (!editor || typeof window === "undefined") return;

    const range = selectionRef.current?.cloneRange();
    editor.focus();
    if (!range) return;

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function getRestoredEditorRange() {
    const editor = editorRef.current;
    if (!editor || typeof window === "undefined") return null;

    restoreSelection();
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;

    const range = selection.getRangeAt(0);
    return editor.contains(range.startContainer) && editor.contains(range.endContainer) ? range : null;
  }

  function selectEditorContents() {
    const editor = editorRef.current;
    if (!editor || typeof document === "undefined" || typeof window === "undefined") return;

    const range = document.createRange();
    range.selectNodeContents(editor);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    selectionRef.current = range.cloneRange();
  }

  function emitChange() {
    const editor = editorRef.current;
    if (!editor) return;
    isFocusedRef.current = true;
    editedSinceFocusRef.current = true;
    saveSelection();
    const sanitizedHtml = canonicalizeRichTextMedia(editor.innerHTML, Boolean(imageActions));
    lastEmittedNormalizedHtmlRef.current = normalizeRichTextEditorHtml(sanitizedHtml);
    onChange?.(lastEmittedNormalizedHtmlRef.current);
  }

  function rangeAtEditorEnd() {
    const editor = editorRef.current;
    if (!editor || typeof document === "undefined") return null;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    return range;
  }

  function rangeAtPoint(clientX: number, clientY: number) {
    const editor = editorRef.current;
    if (!editor || typeof document === "undefined") return null;
    const caretDocument = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    const directRange = caretDocument.caretRangeFromPoint?.(clientX, clientY) ?? null;
    if (directRange && editor.contains(directRange.startContainer)) return directRange;
    const position = caretDocument.caretPositionFromPoint?.(clientX, clientY) ?? null;
    if (!position || !editor.contains(position.offsetNode)) return null;
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
    return range;
  }

  async function insertImageFiles(files: File[], preferredRange: Range | null = null) {
    const editor = editorRef.current;
    if (!editor || !imageActions || typeof document === "undefined" || typeof window === "undefined") return;
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) {
      setImageStatus("");
      setImageError("Bitte füge eine Bilddatei ein.");
      return;
    }

    let range = preferredRange?.cloneRange() ?? getRestoredEditorRange()?.cloneRange() ?? rangeAtEditorEnd();
    if (!range || !editor.contains(range.startContainer)) range = rangeAtEditorEnd();
    if (!range) return;
    const replacesSelection = !range.collapsed;
    setImageError("");
    setImageStatus(images.length === 1 ? "Bild wird vorbereitet …" : `${images.length} Bilder werden vorbereitet …`);
    setIsPreparingImages(true);
    let insertedCount = 0;
    try {
      for (const file of images) {
        const prepared = await imageActions.prepare(file);
        const reference = prepared.reference.trim().toLowerCase();
        if (!stableImageReferencePattern.test(reference) || !/^(?:blob:|data:image\/)/i.test(prepared.previewUrl)) {
          throw new Error("Das Bild konnte nicht sicher in den Text eingefügt werden.");
        }
        if (!editor.isConnected || !editor.contains(range.startContainer)) throw new Error("Das Textfeld ist nicht mehr verfügbar.");
        if (insertedCount === 0 && replacesSelection) {
          range.deleteContents();
          range.collapse(true);
        }
        const image = document.createElement("img");
        image.setAttribute("src", prepared.previewUrl);
        image.setAttribute(inlineMediaReferenceAttribute, reference);
        image.setAttribute("alt", prepared.alt || file.name || "Eingefügtes Bild");
        image.setAttribute("decoding", "async");
        range.insertNode(image);
        range.setStartAfter(image);
        range.collapse(true);
        insertedCount += 1;
      }
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      selectionRef.current = range.cloneRange();
      emitChange();
      setImageStatus(insertedCount === 1 ? "Bild wurde eingefügt." : `${insertedCount} Bilder wurden eingefügt.`);
    } catch (error) {
      if (insertedCount > 0) emitChange();
      setImageStatus("");
      setImageError(error instanceof Error ? error.message : "Bild konnte nicht verarbeitet werden.");
    } finally {
      setIsPreparingImages(false);
    }
  }

  function addCloze() {
    const editor = editorRef.current;
    const range = getRestoredEditorRange();
    const selectionOffsets = captureTextSelection();
    if (!editor || !range || !selectionOffsets || range.collapsed || !range.toString().trim()) {
      setClozeStatus("Markiere zuerst Text, um eine Lücke zu erstellen.");
      return;
    }

    if (selectionOverlapsRichTextCloze(editor.textContent ?? "", selectionOffsets)) {
      setClozeStatus("Die Auswahl liegt bereits in einer Lücke.");
      return;
    }

    const groupId = normalizeClozeGroupId(clozeActions?.groupId);
    const prefix = `{{c${groupId}::`;
    const selectedContent = range.extractContents();
    const replacement = document.createDocumentFragment();
    replacement.append(document.createTextNode(prefix), selectedContent, document.createTextNode("}}"));
    range.insertNode(replacement);
    restoreTextSelection({
      start: selectionOffsets.start + prefix.length,
      end: selectionOffsets.end + prefix.length,
    });
    emitChange();
    setClozeStatus(`Lücke c${groupId} erstellt.`);
  }

  function addFormula() {
    const editor = editorRef.current;
    const range = getRestoredEditorRange();
    const selectionOffsets = captureTextSelection();
    if (!editor || !range || !selectionOffsets) return;
    const selectedContent = range.extractContents();
    const replacement = document.createDocumentFragment();
    replacement.append(document.createTextNode("\\("), selectedContent, document.createTextNode("\\)"));
    range.insertNode(replacement);
    restoreTextSelection({ start: selectionOffsets.start + 2, end: selectionOffsets.end + 2 });
    emitChange();
  }

  function deleteTextRange(startOffset: number, endOffset: number) {
    const editor = editorRef.current;
    if (!editor || startOffset >= endOffset || typeof document === "undefined") return;

    const start = findTextPosition(editor, startOffset);
    const end = findTextPosition(editor, endOffset);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    range.deleteContents();
  }

  function removeCloze() {
    const editor = editorRef.current;
    const range = getRestoredEditorRange();
    const selectionOffsets = captureTextSelection();
    if (!editor || !range || !selectionOffsets) {
      setClozeStatus("Markiere eine vorhandene Lücke oder setze den Cursor hinein.");
      return;
    }

    const span = findRichTextClozeSpan(editor.textContent ?? "", selectionOffsets);
    if (!span) {
      setClozeStatus("Markiere eine vorhandene Lücke oder setze den Cursor hinein.");
      return;
    }

    const contentLength = span.contentEnd - span.contentStart;
    const relativeStart = Math.min(contentLength, Math.max(0, selectionOffsets.start - span.contentStart));
    const relativeEnd = Math.min(contentLength, Math.max(relativeStart, selectionOffsets.end - span.contentStart));
    deleteTextRange(span.contentEnd, span.end);
    deleteTextRange(span.start, span.contentStart);
    restoreTextSelection({
      start: span.start + relativeStart,
      end: span.start + relativeEnd,
    });
    emitChange();
    setClozeStatus("Lücke entfernt.");
  }

  function handleBlur() {
    const editor = editorRef.current;
    if (!editor) return;

    const selectionOffsets = captureTextSelection();
    saveSelection();
    isFocusedRef.current = false;
    if (!editedSinceFocusRef.current) return;
    editedSinceFocusRef.current = false;
    const normalizedHtml = normalizeRichTextEditorHtml(canonicalizeRichTextMedia(editor.innerHTML, Boolean(imageActions)));
    const hydratedHtml = hydrateRichTextMedia(normalizedHtml, imageActions?.mediaUrls ?? {});
    lastEmittedNormalizedHtmlRef.current = normalizedHtml;
    if (editor.innerHTML !== hydratedHtml) {
      editor.innerHTML = hydratedHtml;
      // Only remember the range: a document selection inside this editor would pull focus back from the newly clicked field.
      selectionRef.current = rangeFromTextOffsets(selectionOffsets);
    }
    onChange?.(normalizedHtml);
  }

  function runCommand(command: string, commandValue: string | null = null) {
    const editor = editorRef.current;
    if (!editor || typeof document === "undefined") return;

    restoreSelection();
    document.execCommand("styleWithCSS", false, command === "foreColor" || command === "backColor" ? "true" : "false");
    document.execCommand(command, false, commandValue ?? undefined);
    saveSelection();
    emitChange();
    refreshFormatState();
  }

  function applyColor(kind: "text" | "highlight", color: string) {
    (kind === "text" ? setTextColor : setHighlightColor)(color);
    runCommand(kind === "text" ? "foreColor" : "backColor", color);
  }

  function openColorMenu(open: boolean) {
    if (open) saveSelection();
    setColorMenuOpen(open);
  }

  function handlePaste(event: React.ClipboardEvent<HTMLDivElement>) {
    const editor = editorRef.current;
    if (!editor || typeof document === "undefined") return;

    if (imageActions) {
      const clipboardImages = Array.from(event.clipboardData?.items ?? [])
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .flatMap((item) => {
          const file = item.getAsFile();
          return file ? [file] : [];
        });
      if (clipboardImages.length > 0) {
        event.preventDefault();
        saveSelection();
        void insertImageFiles(clipboardImages, selectionRef.current);
        return;
      }
    }

    event.preventDefault();
    const html = event.clipboardData?.getData("text/html");
    const text = event.clipboardData?.getData("text/plain");
    const rawPastedContent = html ? sanitizeCardHtml(html) : textToCardHtml(text);
    const canonicalPastedContent = imageActions
      ? stripUnknownRichTextImages(canonicalizeRichTextMedia(rawPastedContent, true), imageActions.mediaUrls)
      : rawPastedContent;
    const pastedContent = imageActions
      ? hydrateRichTextMedia(canonicalPastedContent, imageActions.mediaUrls)
      : canonicalPastedContent;
    document.execCommand("insertHTML", false, pastedContent);
    emitChange();
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    setFileDragging(false);
    if (!imageActions || event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const files = Array.from(event.dataTransfer.files);
    const dropRange = rangeAtPoint(event.clientX, event.clientY) ?? selectionRef.current;
    void insertImageFiles(files, dropRange);
  }

  const toolbarShown = toolbarHost !== null && (!toolbarOnFocus || focusWithin || colorMenuOpen);
  const active = isActive || (toolbarOnFocus && focusWithin);
  const toolbarAttached = toolbarShown && toolbarHost === undefined;
  const toolbarFrame = `rounded-t-control border p-1 ${active ? "border-core-action" : "border-core-border"}`;
  const fieldClass = `${minHeightClass} rich-text-field min-w-0 ${toolbarAttached ? "rounded-b-control border-t-0" : "rounded-control"} border bg-core-surface p-4 core-body-large font-normal leading-7 text-core-text outline-none transition ${
    active ? "border-core-action" : "border-core-border"
  } ${active && toolbarHost ? "shadow-selection" : ""}`;
  const editorDescribedBy = [ariaDescribedBy, clozeStatus ? clozeStatusId : null, imageStatus || imageError ? imageStatusId : null].filter(Boolean).join(" ") || undefined;
  // A shared toolbar can stand far from its field in the tab order; Alt+F10 and Escape move between both, as in common editors.
  function leaveToolbar(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!toolbarHost || event.key !== "Escape" || event.defaultPrevented || !toolbarRef.current?.contains(event.target as Node)) return;
    event.preventDefault();
    restoreSelection();
  }

  const imageTool = imageActions ? (
    <>
      <ToolbarButton
        label="Bild an Cursorposition einfügen"
        icon={ImagePlus}
        disabled={isPreparingImages}
        onRun={() => {
          saveSelection();
          imageInputRef.current?.click();
        }}
      />
      <input
        ref={imageInputRef}
        className="sr-only"
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void insertImageFiles(files, selectionRef.current);
        }}
      />
    </>
  ) : null;
  const clozeTool = clozeActions ? <ToolbarButton label={`Auswahl als Lücke c${normalizeClozeGroupId(clozeActions.groupId)} markieren`} icon={Braces} onRun={addCloze} /> : null;
  const formulaTool = <ToolbarButton label="Auswahl als Formel setzen" icon={Sigma} onRun={addFormula} />;
  const essentialTools = documentTools === "essential";
  const toolbar = documentTools ? (
      <div ref={toolbarRef} role="toolbar" aria-label="Werkzeuge zur Textformatierung" className={`core-rich-text-toolbar core-rich-text-document-toolbar ${toolbarHost ? "" : toolbarFrame}`} onKeyDown={leaveToolbar}>
        {documentHistory && !essentialTools && <div className="core-rich-text-group" role="group" aria-label="Verlauf">
          <ToolbarButton label="Rückgängig" icon={Undo2} onRun={() => runCommand("undo")} />
          <ToolbarButton label="Wiederholen" icon={Redo2} onRun={() => runCommand("redo")} />
        </div>}
        {documentSettings}
        <div className="core-rich-text-group" role="group" aria-label="Zeichenformat">
          <ToolbarButton label="Fett" icon={Bold} pressed={Boolean(formatState.bold)} onRun={() => runCommand("bold")} />
          <ToolbarButton label="Kursiv" icon={Italic} pressed={Boolean(formatState.italic)} onRun={() => runCommand("italic")} />
          <ToolbarButton label="Unterstrichen" icon={Underline} pressed={Boolean(formatState.underline)} onRun={() => runCommand("underline")} />
          {essentialTools ? null : <ToolbarButton label="Durchgestrichen" icon={Strikethrough} pressed={Boolean(formatState.strikeThrough)} onRun={() => runCommand("strikeThrough")} />}
        </div>
        {imageActions || clozeActions ? <div className="core-rich-text-group" role="group" aria-label="Einfügen">
          {imageTool}
          {clozeTool}
          {clozeActions ? <ToolbarButton label="Lücke entfernen" icon={Unlink} onRun={removeCloze} /> : null}
          {formulaTool}
        </div> : null}
        <div className="core-rich-text-group" role="group" aria-label="Farbe">
          {essentialTools ? null : <ColorPicker variant="tool" icon={Baseline} ariaLabel="Textfarbe" value={textColor} presets={textColorPresets} onOpenChange={openColorMenu} onValueCommit={(color) => applyColor("text", color)} />}
          <ColorPicker variant="tool" icon={Highlighter} ariaLabel="Hervorheben" value={highlightColor} presets={highlightColorPresets} onOpenChange={openColorMenu} onValueCommit={(color) => applyColor("highlight", color)} />
        </div>
        <div className="core-rich-text-group" role="group" aria-label="Listen">
          <ToolbarButton label="Stichpunkte" icon={List} pressed={Boolean(formatState.insertUnorderedList)} onRun={() => runCommand("insertUnorderedList")} />
          <ToolbarButton label="Nummerierte Liste" icon={ListOrdered} pressed={Boolean(formatState.insertOrderedList)} onRun={() => runCommand("insertOrderedList")} />
        </div>
        {essentialTools ? null : <div className="core-rich-text-group">
          <ToolbarButton label="Formatierung entfernen" icon={RemoveFormatting} onRun={() => runCommand("removeFormat")} />
        </div>}
      </div>
  ) : (
      <div ref={toolbarRef} role="toolbar" aria-label="Werkzeuge zur Textformatierung" className={`core-rich-text-toolbar flex max-w-full min-w-0 flex-wrap items-center gap-0.5 ${toolbarFrame}`} onKeyDown={leaveToolbar}>
        <ToolbarButton label="Fett" icon={Bold} onRun={() => runCommand("bold")} />
        <ToolbarButton label="Kursiv" icon={Italic} onRun={() => runCommand("italic")} />
        {imageTool}
        {clozeTool}
        {formulaTool}
        <CoreTooltip label="Weitere Textwerkzeuge">
          <button type="button" className="core-rich-text-tool" aria-label="Weitere Textwerkzeuge" aria-expanded={moreToolsOpen} aria-controls={moreToolsId} onMouseDown={(event) => { event.preventDefault(); saveSelection(); }} onClick={() => { setMoreToolsOpen((open) => !open); }}>
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        </CoreTooltip>
        <div id={moreToolsId} hidden={!moreToolsOpen} className="core-rich-text-extra-tools w-full flex-wrap items-center gap-1 border-t border-core-border pt-2">
          <ToolbarButton label="Unterstrichen" icon={Underline} onRun={() => runCommand("underline")} />
          <span className="mx-1 h-7 w-px bg-core-border" aria-hidden="true" />
          <ToolbarButton label="Stichpunkte" icon={List} onRun={() => runCommand("insertUnorderedList")} />
          <ToolbarButton label="Nummerierte Liste" icon={ListOrdered} onRun={() => runCommand("insertOrderedList")} />
          <span className="mx-1 h-7 w-px bg-core-border" aria-hidden="true" />
          <ColorPicker variant="tool" icon={PenLine} ariaLabel="Stiftfarbe" value={textColor} presets={textColorPresets} onOpenChange={openColorMenu} onValueCommit={(color) => applyColor("text", color)} />
          <ColorPicker variant="tool" icon={Highlighter} ariaLabel="Markerfarbe" value={highlightColor} presets={highlightColorPresets} onOpenChange={openColorMenu} onValueCommit={(color) => applyColor("highlight", color)} />
          <span className="mx-1 h-7 w-px bg-core-border" aria-hidden="true" />
          <ToolbarButton label="Formatierung löschen" icon={Eraser} onRun={() => runCommand("removeFormat")} />
          {clozeActions ? <ToolbarButton label="Lücke entfernen" icon={Unlink} onRun={removeCloze} /> : null}
        </div>
      </div>
  );
  return (
    <div
      className="min-w-0"
      aria-busy={isPreparingImages || undefined}
      onFocus={toolbarOnFocus ? () => setFocusWithin(true) : undefined}
      onBlur={toolbarOnFocus ? (event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusWithin(false);
      } : undefined}
    >
      <div className={`min-w-0 rounded-control ${active && !toolbarHost ? "shadow-selection" : ""}`}>
      {!toolbarShown ? null : toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}
      <div
        ref={editorRef}
        className={fieldClass}
        data-drop-state={fileDragging ? "dragging" : undefined}
        contentEditable
        role="textbox"
        aria-label={ariaLabel}
        aria-multiline="true"
        aria-invalid={ariaInvalid || undefined}
        aria-describedby={editorDescribedBy}
        aria-keyshortcuts={toolbarShown ? "Alt+F10" : undefined}
        suppressContentEditableWarning
        onFocus={(event) => {
          isFocusedRef.current = true;
          onFocus?.(event);
          saveSelection();
        }}
        onInput={() => {
          setClozeStatus("");
          emitChange();
        }}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
            event.preventDefault();
            selectEditorContents();
          }
          if (event.altKey && event.key === "F10") {
            const tool = toolbarRef.current?.querySelector<HTMLElement>("button:not(:disabled)");
            if (!tool) return;
            event.preventDefault();
            saveSelection();
            tool.focus();
          }
        }}
        onBlur={handleBlur}
        onKeyUp={saveSelection}
        onMouseUp={() => {
          setClozeStatus("");
          saveSelection();
        }}
        onPaste={handlePaste}
        onDragOver={(event) => {
          if (imageActions && Array.from(event.dataTransfer.items).some((item) => item.kind === "file" && item.type.startsWith("image/"))) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setFileDragging(true);
          }
        }}
        onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFileDragging(false); }}
        onDrop={handleDrop}
      />
      </div>
      {clozeActions && clozeStatus ? (
        <p id={clozeStatusId} role="status" className="mt-2 core-caption font-medium text-core-muted">
          {clozeStatus}
        </p>
      ) : null}
      {imageStatus || imageError ? (
        <p id={imageStatusId} role={imageError ? "alert" : "status"} className={`mt-2 core-caption font-medium ${imageError ? "core-status-error" : "text-core-muted"}`}>
          {imageError || imageStatus}
        </p>
      ) : null}
    </div>
  );
}
