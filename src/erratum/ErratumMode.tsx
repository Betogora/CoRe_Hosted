import React from "react";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowDownToLine, ArrowUpToLine, Redo2, Send, SquareDashed, Trash2, Undo2 } from "lucide-react";
import { APP_RUNTIME_INFO } from "../appRuntime.ts";
import { modalHistory } from "../modalHistory.ts";
import type { Database } from "../database.types.ts";
import { ActionButton, IconButton } from "../ui/actionUi.tsx";
import { CoreSegmentedControl, CoreTag } from "../ui/coreUi.tsx";
import { EditorToolbar, EditorToolbarContext } from "../ui/EditorToolbar.tsx";
import { StatusMessage, useToast } from "../ui/feedbackUi.tsx";
import { CoreTooltip } from "../ui/tooltipUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { addBox, boxBetween, EMPTY_BOX_HISTORY, redoBoxes, removeBox, undoBoxes, type ErratumBox } from "./boxHistory.ts";
import { createErratumReport, ERRATUM_COMMENT_MAX, sendErratumReport, type ErratumEnvironment, type ErratumKind } from "./erratumReport.ts";
import { ERRATUM_ARIA_KEYSHORTCUTS, erratumShortcutKeys, isErratumShortcut } from "./erratumShortcut.ts";
import { cleanView, readView } from "./viewSnapshot.ts";
import { focusOnMount } from "../ui/focusOnMount.ts";

export interface ErratumModeProps {
  client: SupabaseClient<Database>;
  onClose: () => void;
}

const SHORTCUT_KEYS = erratumShortcutKeys();
const [MOD] = SHORTCUT_KEYS;
const KIND_OPTIONS: { value: ErratumKind; label: string }[] = [
  { value: "bug", label: "Fehler" },
  { value: "improvement", label: "Verbesserung" },
  { value: "wish", label: "Wunsch" },
];
const SCROLL_KEYS = new Set([" ", "PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

function readEnvironment(): ErratumEnvironment {
  const region = document.querySelector(".core-screen-region");
  return {
    release: APP_RUNTIME_INFO.version,
    url: window.location.href,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    pixelRatio: window.devicePixelRatio,
    theme: document.documentElement.dataset.coreTheme ?? "light",
    pointer: window.matchMedia("(pointer: coarse)").matches ? "coarse" : "fine",
    // Wide layouts scroll the content region, narrow ones the window.
    scroll: { x: window.scrollX, y: window.scrollY, content: region && region.scrollHeight > region.clientHeight ? region.scrollTop : null },
  };
}

/** Everything beside the layer turns inert and keeps its scroll position and running animations until the mode closes. */
function useFrozenApp(layerRef: React.RefObject<HTMLElement | null>) {
  React.useLayoutEffect(() => {
    const layer = layerRef.current;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frozen: HTMLElement[] = [];
    const freeze = (node: Node) => {
      // Tooltips of the layer's own buttons are portalled to the body as well.
      if (!(node instanceof HTMLElement) || node === layer || node.inert || node.classList.contains("core-tooltip")) return;
      node.inert = true;
      node.dataset.erratumFrozen = "";
      frozen.push(node);
    };
    for (const node of document.body.children) freeze(node);
    // Dialogs, menus and toasts that the app portals to the body while the mode is open.
    const observer = new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach(freeze)));
    observer.observe(document.body, { childList: true });
    // Open popovers and lists below dismiss on focus or pointer events outside them, which they hear at the document.
    const keepOverlays = (event: Event) => { if (event.target instanceof Node && layer?.contains(event.target)) event.stopPropagation(); };
    document.body.addEventListener("focusin", keepOverlays);
    document.body.addEventListener("pointerdown", keepOverlays);
    const { scrollX, scrollY } = window;
    // The window scrollbar lies outside the layer; in the capture phase the app's own scroll listeners never see the move.
    const holdScroll = () => { if (window.scrollX !== scrollX || window.scrollY !== scrollY) window.scrollTo(scrollX, scrollY); };
    window.addEventListener("scroll", holdScroll, true);
    // Over a fixed layer the wheel would scroll the page below; the comment field keeps its own scrolling.
    const holdWheel = (event: WheelEvent) => { if (!(event.target instanceof Element && event.target.closest("textarea"))) event.preventDefault(); };
    layer?.addEventListener("wheel", holdWheel, { passive: false });
    return () => {
      observer.disconnect();
      document.body.removeEventListener("focusin", keepOverlays);
      document.body.removeEventListener("pointerdown", keepOverlays);
      window.removeEventListener("scroll", holdScroll, true);
      layer?.removeEventListener("wheel", holdWheel);
      for (const node of frozen) {
        node.inert = false;
        delete node.dataset.erratumFrozen;
      }
      focused?.focus({ preventScroll: true });
    };
  }, [layerRef]);
}

export function ErratumMode({ client, onClose }: ErratumModeProps) {
  const showToast = useToast();
  const layerRef = React.useRef<HTMLDivElement>(null);
  const commentRef = React.useRef<HTMLTextAreaElement>(null);
  // One ID per sent content: a retry after a lost answer meets its own row, a changed draft gets a row of its own.
  const attemptRef = React.useRef<{ id: string; content: string } | null>(null);
  // Read while rendering the mode's first frame: the layer is not in the document yet and the app is not frozen.
  const [view] = React.useState(() => cleanView(readView(document)));
  const [history, setHistory] = React.useState(EMPTY_BOX_HISTORY);
  const [selected, setSelected] = React.useState<ErratumBox | null>(null);
  const [drawing, setDrawing] = React.useState(true);
  const [draft, setDraft] = React.useState<ErratumBox | null>(null);
  const [kind, setKind] = React.useState<ErratumKind>("bug");
  const [comment, setComment] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState("");
  const [dock, setDock] = React.useState<"start" | "end">("start");
  const [discarding, setDiscarding] = React.useState(false);
  const gestureRef = React.useRef<{ pointer: number; start: { x: number; y: number }; box: ErratumBox | null } | null>(null);
  const { boxes } = history;
  const selectedBox = selected && boxes.includes(selected) ? selected : null;

  useFrozenApp(layerRef);
  const handleBack = useStableCallback(() => {
    if (sending) return;
    if (boxes.length || comment.trim()) setDiscarding(true);
    else onClose();
  });
  // Before the frame: a lazily loaded mode shows outside a user event, and a Back in between would leave the route.
  React.useLayoutEffect(() => modalHistory.open(handleBack), [handleBack]);
  const resume = () => {
    setDiscarding(false);
    commentRef.current?.focus({ preventScroll: true });
  };
  React.useLayoutEffect(() => {
    // A touch keyboard would cover half of the frozen view before anything is marked.
    (window.matchMedia("(pointer: coarse)").matches ? layerRef.current : commentRef.current)?.focus({ preventScroll: true });
  }, []);

  function travel(step: typeof undoBoxes) {
    setHistory(step);
    setSelected(null);
  }
  function removeSelected() {
    if (!selectedBox) return;
    setHistory((current) => removeBox(current, selectedBox));
    setSelected(null);
  }
  function cancelGesture() {
    gestureRef.current = null;
    setDraft(null);
  }

  async function send() {
    if (sending) return;
    const content = JSON.stringify([kind, comment, boxes]);
    if (attemptRef.current?.content !== content) attemptRef.current = { id: crypto.randomUUID(), content };
    const result = createErratumReport({ id: attemptRef.current.id, kind, comment, boxes }, readEnvironment(), view);
    if ("error" in result) {
      setError(result.error);
      commentRef.current?.focus();
      return;
    }
    setSending(true);
    setError("");
    const outcome = await sendErratumReport(client, result.report);
    if (outcome === "sent") {
      onClose();
      showToast("Feedback gesendet", { tone: "success" });
      return;
    }
    setSending(false);
    setError(outcome === "offline" ? "Keine Verbindung. Dein Feedback wurde nicht gesendet." : "Dein Feedback konnte nicht gesendet werden.");
  }

  // In the capture phase at the window, so neither a dialog below nor a screen shortcut reacts to a key meant for the layer.
  const handleKey = useStableCallback((event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.type !== "keydown" || event.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const handled = () => event.preventDefault();
    if (isErratumShortcut(event)) handled();
    else if (key === "Escape") {
      handled();
      if (gestureRef.current) cancelGesture();
      else if (discarding) resume();
      else if (!sending) onClose();
    } else if (mod && key === "Enter") {
      handled();
      void send();
    } else if (target?.closest("textarea")) return;
    else if (mod && key === "z") { handled(); travel(event.shiftKey ? redoBoxes : undoBoxes); }
    else if (mod && key === "y") { handled(); travel(redoBoxes); }
    else if ((key === "Delete" || key === "Backspace") && selectedBox) { handled(); removeSelected(); }
    // Focus on the frozen view itself: its keys would scroll the page below.
    else if (SCROLL_KEYS.has(event.key) && !target?.closest("button")) handled();
  });
  React.useEffect(() => {
    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("keyup", handleKey, true);
    return () => {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("keyup", handleKey, true);
    };
  }, [handleKey]);

  function viewportPoint(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { point: { x: event.clientX - rect.left, y: event.clientY - rect.top }, viewport: { width: rect.width, height: rect.height } };
  }
  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || gestureRef.current || sending) return;
    const index = Number((event.target as Element).closest<HTMLElement>("[data-erratum-box]")?.dataset.erratumBox ?? -1);
    event.currentTarget.setPointerCapture(event.pointerId);
    gestureRef.current = { pointer: event.pointerId, start: viewportPoint(event).point, box: boxes[index] ?? null };
  }
  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointer !== event.pointerId || !drawing) return;
    const { point, viewport } = viewportPoint(event);
    setDraft(boxBetween(gesture.start, point, viewport));
  }
  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const { point, viewport } = viewportPoint(event);
    const box = drawing ? boxBetween(gesture.start, point, viewport) : null;
    cancelGesture();
    if (box) setHistory((current) => addBox(current, box));
    // Without a drag the click selects the box it hit, or clears the selection.
    setSelected(box ?? gesture.box);
  }

  const boxCount = boxes.length === 0 ? "Ganze Ansicht" : boxes.length === 1 ? "1 Box" : `${boxes.length} Boxen`;
  const scope = <CoreTag tone={boxes.length ? "info" : "neutral"} className="core-erratum-scope" role="status">{boxCount}</CoreTag>;
  const tools = (
    <EditorToolbarContext className="core-erratum-tools">
      <div className="core-editor-tool-group" role="group" aria-label="Werkzeug">
        <CoreTooltip label="Box aufziehen" side="bottom"><IconButton type="button" variant="ghost" icon={SquareDashed} label="Box aufziehen" aria-pressed={drawing} className="core-erratum-tool" onClick={() => setDrawing(!drawing)} /></CoreTooltip>
      </div>
      <div className="core-editor-tool-group" role="group" aria-label="Verlauf">
        <CoreTooltip label={`Rückgängig · ${MOD}+Z`} side="bottom"><IconButton type="button" variant="ghost" icon={Undo2} label="Rückgängig" aria-keyshortcuts="Control+Z Meta+Z" disabled={!history.past.length} onClick={() => travel(undoBoxes)} /></CoreTooltip>
        <CoreTooltip label={`Wiederholen · ${MOD}+Y`} side="bottom"><IconButton type="button" variant="ghost" icon={Redo2} label="Wiederholen" aria-keyshortcuts="Control+Y Meta+Shift+Z" disabled={!history.future.length} onClick={() => travel(redoBoxes)} /></CoreTooltip>
      </div>
      <div className="core-editor-tool-group" role="group" aria-label="Auswahl">
        <CoreTooltip label="Box entfernen · Entf" side="bottom"><IconButton type="button" variant="destructive-quiet" icon={Trash2} label="Box entfernen" aria-keyshortcuts="Delete" disabled={!selectedBox} onClick={removeSelected} /></CoreTooltip>
      </div>
    </EditorToolbarContext>
  );
  const dockLabel = `Leiste nach ${dock === "start" ? "unten" : "oben"}`;
  const dockButton = <CoreTooltip label={dockLabel} side="bottom"><IconButton type="button" variant="ghost" icon={dock === "start" ? ArrowDownToLine : ArrowUpToLine} label={dockLabel} onClick={() => setDock(dock === "start" ? "end" : "start")} /></CoreTooltip>;
  const kindControl = <CoreSegmentedControl ariaLabel="Art des Feedbacks" className="core-erratum-kind" options={KIND_OPTIONS} value={kind} onValueChange={setKind} disabled={sending} />;
  const shortcut = <span className="core-erratum-keys" aria-hidden="true">{SHORTCUT_KEYS.join("+")}</span>;
  const commentField = (
    <textarea
      ref={commentRef}
      className="core-field core-erratum-comment"
      aria-label="Kommentar"
      aria-required="true"
      aria-invalid={Boolean(error) && !comment.trim() || undefined}
      placeholder="Was ist dir aufgefallen?"
      rows={2}
      maxLength={ERRATUM_COMMENT_MAX}
      value={comment}
      disabled={sending}
      onChange={(event) => { setComment(event.target.value); setError(""); }}
    />
  );
  const actions = <>
    <ActionButton type="button" variant="secondary" disabled={sending} onClick={onClose}>Abbrechen</ActionButton>
    <ActionButton type="submit" variant="primary" icon={Send} loading={sending} disabled={!comment.trim()} aria-keyshortcuts="Control+Enter Meta+Enter">{error && comment.trim() ? "Erneut senden" : "Senden"}</ActionButton>
  </>;
  const failure = error ? <StatusMessage tone="error" announce="assertive" className="core-erratum-error">{error}</StatusMessage> : null;
  const title = <h2 className="core-heading-3 core-erratum-title">Feedback</h2>;

  return createPortal(
    <div ref={layerRef} className="core-erratum-layer" data-dock={dock} data-dragging={draft ? "true" : undefined} role="dialog" aria-modal="true" aria-label="Feedback" aria-keyshortcuts={ERRATUM_ARIA_KEYSHORTCUTS} tabIndex={-1}>
      <div
        className="core-erratum-canvas"
        data-drawing={drawing || undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelGesture}
      >
        {boxes.map((box, index) => (
          <button
            key={index}
            type="button"
            className="core-erratum-box"
            data-erratum-box={index}
            data-number-inside={box.y < 24 || undefined}
            aria-label={`Box ${index + 1}`}
            aria-pressed={box === selectedBox}
            style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
            // Pointer clicks are resolved by the gesture on the canvas; this is the keyboard.
            onClick={(event) => { if (event.detail === 0) setSelected(box === selectedBox ? null : box); }}
          >
            <span className="core-erratum-box-number" aria-hidden="true">{index + 1}</span>
          </button>
        ))}
        {draft ? <div className="core-erratum-box" data-draft="true" style={{ left: draft.x, top: draft.y, width: draft.width, height: draft.height }} /> : null}
      </div>
      <form className="core-erratum-panel" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        <EditorToolbar className="core-erratum-bar" modes={<>{title}{shortcut}{tools}</>} actions={<>{scope}{dockButton}</>}>
          <div className="core-editor-toolbar-context core-erratum-form">
            {commentField}
            {failure}
            <div className="core-erratum-footer">
              {discarding ? <>
                <p className="core-body" role="alert">Feedback verwerfen?</p>
                <div className="core-erratum-actions">
                  <ActionButton type="button" variant="secondary" ref={focusOnMount} onClick={resume}>Weiter bearbeiten</ActionButton>
                  <ActionButton type="button" variant="destructive" disabled={sending} onClick={onClose}>Verwerfen</ActionButton>
                </div>
              </> : <>
                {kindControl}
                <div className="core-erratum-actions">{actions}</div>
              </>}
            </div>
          </div>
        </EditorToolbar>
      </form>
    </div>,
    document.body,
  );
}
