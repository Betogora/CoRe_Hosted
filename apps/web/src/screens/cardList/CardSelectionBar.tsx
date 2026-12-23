import React from "react";
import * as Popover from "@radix-ui/react-popover";
import { CalendarClock, CalendarRange, ChevronDown, Flag, GraduationCap, FlagOff, MoveRight, Pause, Play, Replace, RotateCcw, Sparkles, Star, StarOff, Tag, Tags, Trash2, X, type LucideIcon } from "lucide-react";
import type { CardBatchAction, TextReplaceSession } from "#data/cardBatchActions.ts";
import type { VariantCandidates } from "#data/cardVariantBatch.ts";
import type { Deck } from "#core/coreTypes.ts";
import { addLearningDays, getLearningDayKey, getLearningDayStartForKey } from "#core/learningDay.ts";
import { ActionButton, CrossLinkButton, IconButton } from "../../ui/actionUi.tsx";
import { CoreDatePicker } from "../../ui/CoreDatePicker.tsx";
import { DialogFrame } from "../../ui/DialogFrame.tsx";
import { FlagPicker } from "../../ui/flagUi.tsx";
import { CoreCheckbox } from "../../ui/formControls.tsx";
import { DeckSelect } from "../../ui/selectUi.tsx";
import { TagInput } from "../../ui/TagInput.tsx";
import { useStableCallback } from "../../ui/useStableCallback.ts";
import { cardCount } from "./cardListModel.ts";
import { TextReplaceDialog } from "./TextReplaceDialog.tsx";
import { VariantSelectionDialog } from "./VariantSelectionDialog.tsx";
import { CARD_ACTION_KEYS, type CardSelection, type CardSelectionActionId } from "./cardSelectionModel.ts";

const MENU: ReadonlyArray<{ id: CardSelectionActionId; label: string; icon: LucideIcon }> = [
  { id: "study", label: "Auswahl lernen", icon: GraduationCap },
  { id: "deck", label: "Stapel ändern", icon: MoveRight },
  { id: "replace", label: "Suchen und Ersetzen", icon: Replace },
  { id: "tags-add", label: "Tags hinzufügen", icon: Tag },
  { id: "tags-remove", label: "Tags entfernen", icon: Tags },
  { id: "flag", label: "Flagge setzen", icon: Flag },
  { id: "flag-remove", label: "Flagge entfernen", icon: FlagOff },
  { id: "mark", label: "Markieren", icon: Star },
  { id: "unmark", label: "Markierung entfernen", icon: StarOff },
  { id: "suspend", label: "Aussetzen", icon: Pause },
  { id: "unsuspend", label: "Reaktivieren", icon: Play },
  { id: "bury", label: "Zurückstellen", icon: CalendarClock },
  { id: "due", label: "Fälligkeit setzen", icon: CalendarRange },
  { id: "reset", label: "Lernstand zurücksetzen", icon: RotateCcw },
  { id: "variants", label: "Varianten generieren", icon: Sparkles },
  { id: "delete", label: "Löschen", icon: Trash2 },
];

/** The action keys with the actions they ask for, one line per key; mark and suspend share theirs with their opposite. */
export function cardActionShortcuts(): Array<[keys: string, action: string]> {
  const actions = new Map<string, string[]>();
  for (const { id, label } of MENU) {
    const key = CARD_ACTION_KEYS[id]?.label;
    if (key) actions.set(key, [...actions.get(key) ?? [], label]);
  }
  return [...actions].map(([key, labels]) => [key, labels.join(" oder ")]);
}

type DialogActionId = Exclude<CardSelectionActionId, "study" | "replace" | "variants">;

const EFFECT: Record<DialogActionId, { lead: (cards: React.ReactNode, one: boolean) => React.ReactNode; done: (cards: string) => string; danger?: true }> = {
  deck: { lead: (cards, one) => <>{cards} {one ? "wechselt" : "wechseln"} in diesen Stapel.</>, done: (cards) => `${cards} verschoben` },
  "tags-add": { lead: (cards) => <>Diese Tags kommen zu den Inhalten von {cards} hinzu.</>, done: (cards) => `Tags zu ${cards} hinzugefügt` },
  "tags-remove": { lead: (cards) => <>Diese Tags verschwinden von den Inhalten von {cards}.</>, done: (cards) => `Tags von ${cards} entfernt` },
  flag: { lead: (cards, one) => <>{cards} {one ? "erhält" : "erhalten"} diese Flagge.</>, done: (cards) => `Flagge bei ${cards} gesetzt` },
  "flag-remove": { lead: (cards, one) => <>{cards} {one ? "verliert ihre" : "verlieren ihre"} Flagge.</>, done: (cards) => `Flagge bei ${cards} entfernt` },
  mark: { lead: (cards) => <>Die Inhalte von {cards} werden markiert.</>, done: (cards) => `${cards} markiert` },
  unmark: { lead: (cards) => <>Die Inhalte von {cards} verlieren ihre Markierung.</>, done: (cards) => `Markierung bei ${cards} entfernt` },
  suspend: { lead: (cards, one) => <>{cards} {one ? "kommt" : "kommen"} nicht mehr in Lernsitzungen, bis du sie reaktivierst.</>, done: (cards) => `${cards} ausgesetzt` },
  unsuspend: { lead: (cards, one) => <>{cards} {one ? "kommt" : "kommen"} wieder in Lernsitzungen.</>, done: (cards) => `${cards} reaktiviert` },
  bury: { lead: (cards, one) => <>{cards} {one ? "pausiert" : "pausieren"} bis zum nächsten Lerntag.</>, done: (cards) => `${cards} zurückgestellt` },
  due: { lead: (cards, one) => one ? <>{cards} wird an einem Tag in diesem Zeitraum fällig.</> : <>{cards} werden in diesem Zeitraum fällig, jede an einem zufälligen Tag.</>, done: (cards) => `Fälligkeit für ${cards} gesetzt` },
  reset: { lead: (cards, one) => <>{cards} {one ? "wird" : "werden"} wieder wie neu gelernt. Der Verlauf bleibt erhalten.</>, done: (cards) => `Lernstand von ${cards} zurückgesetzt`, danger: true },
  delete: { lead: (cards) => <>Die Inhalte von {cards} werden gelöscht, samt ihrer weiteren Karten.</>, done: (cards) => `${cards} gelöscht`, danger: true },
};

const GROUP_STARTS = new Set<CardSelectionActionId>(["deck", "flag", "suspend", "variants", "delete"]);

interface DialogState {
  id: CardSelectionActionId;
  deckId: string;
  tags: string[];
  flag: number;
  from: string;
  to: string;
}

export interface CardSelectionBarProps {
  /** Selected cards; with `allHits` the count of all hits. */
  count: number;
  /** Cards of the flat list that can all be selected at once; null while unknown. */
  hitTotal: number | null;
  searching: boolean;
  allHits: boolean;
  disabled: boolean;
  onSelectAllHits: () => void;
  onClear: () => void;
  decks: Deck[];
  flagNames: readonly string[];
  loadTagDirectory: React.ComponentProps<typeof TagInput>["loadDirectory"];
  now: string;
  dayStartHour?: number;
  timeZone?: string;
  /** Absent while generation is unavailable or already running. */
  variants?: { count: (signal: AbortSignal) => Promise<VariantCandidates>; onGenerate: (candidates: VariantCandidates) => void };
  onStudy?: () => void;
  onPrepareReplace?: () => Promise<TextReplaceSession>;
  onRun: (action: CardBatchAction, done: (cards: string) => string) => Promise<void>;
  request?: { id: CardSelectionActionId; flag?: number; nonce: number } | null;
  /** The row whose context menu is open; it offers the same actions as the bar. */
  menu?: CardSelection["menu"];
  onMenuClose?: () => void;
}

export function CardSelectionBar({ count, hitTotal, searching, allHits, disabled, onSelectAllHits, onClear, decks, flagNames, loadTagDirectory, now, dayStartHour, timeZone, variants, onStudy, onPrepareReplace, onRun, request, menu, onMenuClose }: CardSelectionBarProps) {
  const [dialog, setDialog] = React.useState<DialogState | null>(null);
  const actionsRef = React.useRef<HTMLButtonElement | null>(null);
  const [running, setRunning] = React.useState(false);
  const dayOptions = React.useMemo(() => ({ dayStartHour, timeZone }), [dayStartHour, timeZone]);
  const todayKey = getLearningDayKey(now, dayOptions) ?? "";
  const tomorrowKey = getLearningDayKey(addLearningDays(now, 1, dayOptions) ?? "", dayOptions) ?? "";
  const label = MENU.find((entry) => entry.id === dialog?.id)?.label ?? "";

  function open(id: CardSelectionActionId, flag = 1) {
    if (id === "study") {
      onStudy?.();
      return;
    }
    setDialog({ id, deckId: decks.find((deck) => !deck.deletedAt)?.id ?? "", tags: [], flag, from: tomorrowKey, to: tomorrowKey });
  }
  const openRequested = useStableCallback(open);
  React.useEffect(() => {
    if (request) openRequested(request.id, request.flag);
  }, [openRequested, request]);

  function actionOf(state: DialogState): CardBatchAction | null {
    switch (state.id) {
      case "deck": return state.deckId ? { kind: "deck", deckId: state.deckId } : null;
      case "tags-add": return state.tags.length ? { kind: "tags", add: state.tags, remove: [] } : null;
      case "tags-remove": return state.tags.length ? { kind: "tags", add: [], remove: state.tags } : null;
      case "flag": return { kind: "flag", flag: state.flag };
      case "flag-remove": return { kind: "flag", flag: 0 };
      case "mark": return { kind: "marked", marked: true };
      case "unmark": return { kind: "marked", marked: false };
      case "suspend": return { kind: "suspended", suspended: true };
      case "unsuspend": return { kind: "suspended", suspended: false };
      case "bury": return { kind: "bury" };
      case "reset": return { kind: "reset" };
      case "delete": return { kind: "delete" };
      case "due": {
        const [first, last] = state.from <= state.to ? [state.from, state.to] : [state.to, state.from];
        const dueAts: string[] = [];
        for (let key = first; key && key <= last && dueAts.length < 3660; key = getLearningDayKey(addLearningDays(getLearningDayStartForKey(key, dayOptions)!.toISOString(), 1, dayOptions) ?? "", dayOptions) ?? "") {
          dueAts.push(getLearningDayStartForKey(key, dayOptions)!.toISOString());
        }
        return dueAts.length ? { kind: "due", dueAts } : null;
      }
      default: return null;
    }
  }

  async function confirm() {
    if (!dialog) return;
    const action = actionOf(dialog);
    const done = effect?.done;
    if (!action || !done) return;
    setRunning(true);
    try {
      await onRun(action, done);
      setDialog(null);
    } finally {
      setRunning(false);
    }
  }

  const menuRows = (returnFocus: () => HTMLElement | null | undefined) => MENU.filter((entry) => (entry.id !== "variants" || variants) && (entry.id !== "replace" || onPrepareReplace) && (entry.id !== "study" || onStudy)).map(({ id, label: entryLabel, icon: Icon }, index) => (
    <React.Fragment key={id}>
      {index > 0 && GROUP_STARTS.has(id) ? <div className="core-menu-separator" role="separator" /> : null}
      <Popover.Close asChild>
        <button type="button" aria-keyshortcuts={CARD_ACTION_KEYS[id]?.keys} className="core-menu-row" data-tone={id === "delete" ? "danger" : undefined} onClick={() => {
          // Makes the opener the dialog's return target; the popover then sees the focus moved out and no longer pulls it back from the dialog's start.
          returnFocus()?.focus();
          open(id);
        }}>
          <Icon size={16} aria-hidden="true" />{entryLabel}
          {CARD_ACTION_KEYS[id] ? <span className="ml-auto pl-4 core-caption tabular-nums text-core-muted" aria-hidden="true">{CARD_ACTION_KEYS[id].label}</span> : null}
        </button>
      </Popover.Close>
    </React.Fragment>
  ));
  // Kept past the close, when the menu is gone but its row takes the focus back.
  const menuCardRef = React.useRef<string | null>(null);
  if (menu) menuCardRef.current = menu.cardId;
  const menuRow = () => menuCardRef.current ? document.querySelector<HTMLElement>(`[data-testid="deck-card-${CSS.escape(menuCardRef.current)}"]`) : null;
  const menuPoint = React.useMemo(() => menu && { current: { getBoundingClientRect: () => DOMRect.fromRect({ x: menu.x, y: menu.y }) } }, [menu]);

  const effect = dialog && dialog.id !== "study" && dialog.id !== "replace" && dialog.id !== "variants" ? EFFECT[dialog.id] : null;
  const patch = (next: Partial<DialogState>) => setDialog((current) => current && { ...current, ...next });
  const fields = dialog ? (
    dialog.id === "deck" ? <DeckSelect ariaLabel="Zielstapel" className="w-full" value={dialog.deckId} decks={decks} onValueChange={(deckId) => patch({ deckId })} />
      : dialog.id === "tags-add" || dialog.id === "tags-remove" ? <div className="min-h-[12rem]"><TagInput tags={dialog.tags} loadDirectory={loadTagDirectory} label="Tags" labelHidden onChange={(tags) => patch({ tags })} /></div>
        : dialog.id === "flag" ? <FlagPicker value={dialog.flag} names={flagNames} withNone={false} onValueChange={(flag) => patch({ flag: flag || dialog.flag })} />
          : dialog.id === "due" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="core-field-group min-w-0"><span className="core-field-label">Frühestens</span>
                <CoreDatePicker value={dialog.from} min={tomorrowKey} today={todayKey} ariaLabel="Frühestens fällig" onValueChange={(from) => patch({ from, to: dialog.to < from ? from : dialog.to })} />
              </label>
              <label className="core-field-group min-w-0"><span className="core-field-label">Spätestens</span>
                <CoreDatePicker value={dialog.to} min={dialog.from || tomorrowKey} today={todayKey} ariaLabel="Spätestens fällig" onValueChange={(to) => patch({ to })} />
              </label>
            </div>
          )
            : null
  ) : null;

  return (
    <div className="core-card-selection-bar" data-testid="card-selection-bar">
      <CoreCheckbox className="core-card-selection-clear" aria-label="Auswahl aufheben" checked onCheckedChange={onClear} />
      <span className="core-body font-semibold text-core-text tabular-nums" aria-live="polite">{allHits ? `Alle ${cardCount(count)}` : cardCount(count)} ausgewählt</span>
      {hitTotal !== null && !allHits && hitTotal > count ? (
        <CrossLinkButton onSelect={onSelectAllHits}>Alle {hitTotal.toLocaleString("de-DE")} {searching ? "Treffer" : "Karten"} auswählen</CrossLinkButton>
      ) : null}
      <Popover.Root>
        <Popover.Trigger asChild>
          <button ref={actionsRef} type="button" disabled={disabled} className="core-action-primary core-card-selection-actions ml-auto inline-flex items-center gap-1.5" data-testid="card-selection-actions">
            Aktionen<ChevronDown size={16} aria-hidden="true" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="end" sideOffset={6} collisionPadding={16} className="core-overlay z-[60] grid max-h-[min(32rem,var(--radix-popover-content-available-height))] w-max gap-0.5 overflow-y-auto rounded-panel p-1.5">
            {menuRows(() => actionsRef.current)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Popover.Root open={Boolean(menu)} onOpenChange={(next) => { if (!next) onMenuClose?.(); }}>
        {menuPoint ? <Popover.Anchor virtualRef={menuPoint} /> : null}
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={2}
            collisionPadding={16}
            data-testid="card-row-menu"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (document.activeElement === document.body) menuRow()?.focus();
            }}
            className="core-overlay z-[60] grid max-h-[min(32rem,var(--radix-popover-content-available-height))] w-max gap-0.5 overflow-y-auto rounded-panel p-1.5"
          >
            {menuRows(menuRow)}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {/* Repeats the header checkbox as the bar's close button; it closes the last column like the sort headers. */}
      <IconButton variant="ghost" className="core-card-selection-close" label="Auswahl aufheben" icon={X} onClick={onClear} data-testid="card-selection-close" />
      {dialog?.id === "replace" && onPrepareReplace ? (
        <TextReplaceDialog count={count} prepare={onPrepareReplace} onRun={onRun} onClose={() => setDialog(null)} />
      ) : dialog?.id === "variants" && variants ? (
        <VariantSelectionDialog selectedCount={count} {...variants} onClose={() => setDialog(null)} />
      ) : dialog && effect ? (
        <DialogFrame
          open
          title={label}
          size="s"
          onClose={() => setDialog(null)}
          footer={(
            <>
              <ActionButton variant="secondary" disabled={running} onClick={() => setDialog(null)}>Abbrechen</ActionButton>
              <ActionButton variant={effect.danger ? "destructive" : "primary"} loading={running} disabled={running} onClick={() => void confirm()}>{label}</ActionButton>
            </>
          )}
        >
          <div className="grid gap-4">
            <p className="core-body text-core-secondary">{effect.lead(<strong className="font-semibold text-core-text">{cardCount(count)}</strong>, count === 1)}</p>
            {fields}
          </div>
        </DialogFrame>
      ) : null}
    </div>
  );
}
