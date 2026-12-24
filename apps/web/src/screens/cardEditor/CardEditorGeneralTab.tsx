import React from "react";
import { CalendarClock, Check, Copy, MoveRight, Snail } from "lucide-react";
import type { SimilarNote } from "#data/cloudRepositoryValidation.ts";
import { notePromptLabel } from "#core/coreModel.ts";
import type { Card, Deck } from "#core/coreTypes.ts";
import { addLearningDays, getLearningDayKey, getLearningDayRange, getLearningDayStartForKey } from "#core/learningDay.ts";
import { deckPath } from "#core/libraryModel.ts";
import { manuallyBuriedCardIds } from "#core/siblingBurying.ts";
import type { NoteGraph } from "#core/workspaceReplica.ts";
import { ActionButton, CrossLinkButton, Disclosure, IconButton } from "../../ui/actionUi.tsx";
import { CardMarkButton } from "../../ui/coreUi.tsx";
import { CoreDatePicker } from "../../ui/CoreDatePicker.tsx";
import { DialogFrame } from "../../ui/DialogFrame.tsx";
import { DeckAppearanceIcon } from "../../ui/deckAppearance.tsx";
import { useToast } from "../../ui/feedbackUi.tsx";
import { CoreSwitch } from "../../ui/formControls.tsx";
import { FlagPicker } from "../../ui/flagUi.tsx";
import { DeckSelect } from "../../ui/selectUi.tsx";
import { TagInput } from "../../ui/TagInput.tsx";
import { CoreTooltip } from "../../ui/tooltipUi.tsx";
import { useOnline } from "./useOnline.ts";
import { cardStateLabel, noteKindLabel } from "./cardEditorModel.ts";
import { CardEditorSection as Section } from "./CardEditorSection.tsx";
import type { PendingCard } from "./CardEditorContentTab.tsx";
import type { CardEditorServices } from "#data/cardCommands.ts";

const QUICK_DATES = [
  { days: 1, label: "Morgen" },
  { days: 3, label: "In 3 Tagen" },
  { days: 7, label: "In 1 Woche" },
  { days: 30, label: "In 1 Monat" },
] as const;

const formatDayKey = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const formatInstant = (iso: string) => new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="core-card-editor-row">
      <dt>{label}</dt>
      {children}
    </div>
  );
}

function ControlRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-control min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="core-body font-medium text-core-text">{label}</span>
      {children}
    </div>
  );
}

function CopyableId({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <DetailRow label={label}>
      <dd className="truncate font-mono">{value}</dd>
      <CoreTooltip label={copied ? "Kopiert" : "Kopieren"}>
        <IconButton icon={copied ? Check : Copy} variant="ghost" label={`${label} kopieren`} onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }} />
      </CoreTooltip>
    </DetailRow>
  );
}

/** Loads after the browser is idle, so the editor opens first. */
function useIdleLoad<T>(load: ((signal: AbortSignal) => Promise<T>) | null, key: string): T | null {
  const [value, setValue] = React.useState<T | null>(null);
  React.useEffect(() => {
    setValue(null);
    if (!load) return undefined;
    const controller = new AbortController();
    const run = () => void load(controller.signal).then((result) => { if (!controller.signal.aborted) setValue(result); }).catch(() => undefined);
    const idle = typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(run, { timeout: 2000 }) : window.setTimeout(run, 200);
    return () => {
      controller.abort();
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
    // The loader is recreated on every render; the key decides when to load again.
  }, [key]);
  return value;
}

export interface CardEditorGeneralTabProps {
  decks: readonly Deck[];
  graph: NoteGraph;
  card: Card;
  now: string;
  dayStartHour?: number;
  timeZone?: string;
  services: CardEditorServices;
  pendingCards: readonly PendingCard[];
  onSetFlag: (flag: number) => void;
  onSetMarked: (marked: boolean) => void;
  onSelectCard: (deckId: string, cardId: string) => void;
  onCardMoved: (deckId: string, cardId: string) => void;
  deckName: (deckId: string) => string;
}

export function CardEditorGeneralTab({ decks, graph, card, now, dayStartHour, timeZone, services, pendingCards, onSetFlag, onSetMarked, onSelectCard, onCardMoved, deckName }: CardEditorGeneralTabProps) {
  const { note } = graph;
  const online = useOnline();
  const showToast = useToast();
  const dayOptions = React.useMemo(() => ({ dayStartHour, timeZone }), [dayStartHour, timeZone]);
  const dueDateKey = card.study.dueAt ? getLearningDayKey(card.study.dueAt, dayOptions) ?? "" : "";
  const todayKey = getLearningDayKey(now, dayOptions) ?? "";
  const minimumKey = getLearningDayKey(addLearningDays(now, 1, dayOptions) ?? "", dayOptions) ?? "";
  const [date, setDate] = React.useState(dueDateKey);
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const [moveOpen, setMoveOpen] = React.useState(false);
  const [moveTarget, setMoveTarget] = React.useState(card.deckId);
  const [eventsVersion, setEventsVersion] = React.useState(0);
  React.useEffect(() => setDate(dueDateKey), [card.id, dueDateKey]);
  React.useEffect(() => { setError(""); setMoveOpen(false); }, [card.id]);

  const events = useIdleLoad(() => services.listReviewEvents(card.id), `${card.id}:${eventsVersion}`);
  const buried = React.useMemo(() => {
    const range = getLearningDayRange(now, dayOptions);
    if (!events || !range) return false;
    const today = events.filter((event) => Date.parse(event.answeredAt) >= range.start && Date.parse(event.answeredAt) < range.end);
    return manuallyBuriedCardIds(today).has(card.id);
  }, [card.id, dayOptions, events, now]);
  const similar = useIdleLoad<SimilarNote[]>(online && services.cloud ? (signal) => services.cloud!.listSimilarNotes(note.id, signal) : null, `${note.id}:${online}`);
  const exams = useIdleLoad(() => services.listExamsForDeck(card.deckId), card.deckId);

  /** Undo is a new, synced change and drops out with a note if the card changed meanwhile. */
  function offerUndo(message: string, undo: () => Promise<{ restoredCount: number }>) {
    showToast(message, {
      undo: () => void (async () => {
        if (!(await undo()).restoredCount) {
          showToast("Nicht mehr rückgängig: Die Karte wurde inzwischen geändert.", { tone: "info" });
          return;
        }
        setEventsVersion((version) => version + 1);
        showToast("Rückgängig gemacht.");
      })().catch(() => showToast("Rückgängig fehlgeschlagen.", { tone: "error" })),
    });
  }

  async function run<T>(key: string, action: () => Promise<T>, failure: string): Promise<T | null> {
    setBusy(key);
    setError("");
    try {
      return await action();
    } catch {
      setError(failure);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function reschedule() {
    const dueAt = getLearningDayStartForKey(date, dayOptions);
    if (!dueAt || date < minimumKey || date === dueDateKey) return;
    const result = await run("reschedule", () => services.runCardAction(graph, card.id, { kind: "due", dueAts: [dueAt.toISOString()] }), "Die nächste Fälligkeit konnte nicht neu geplant werden.");
    if (result?.changedCount) offerUndo(`Nächste Fälligkeit auf ${formatDayKey(date)} gelegt.`, result.undo);
  }

  async function bury(buriedNext: boolean) {
    if (!buriedNext) {
      if (await run("bury", () => services.buryCards([card.id], false), "Die Karte konnte nicht zurückgestellt werden.")) setEventsVersion((version) => version + 1);
      return;
    }
    const result = await run("bury", () => services.runCardAction(graph, card.id, { kind: "bury" }), "Die Karte konnte nicht zurückgestellt werden.");
    if (!result?.changedCount) return;
    setEventsVersion((version) => version + 1);
    offerUndo("Karte bis zum nächsten Lerntag zurückgestellt.", result.undo);
  }

  async function resetLeech() {
    const result = await run("leech", () => services.runCardAction(graph, card.id, { kind: "unleech" }), "Die Lernbremse konnte nicht zurückgesetzt werden.");
    if (result?.changedCount) offerUndo("Lernbremse zurückgesetzt.", result.undo);
  }

  async function move() {
    const from = card.deckId;
    const target = moveTarget;
    setMoveOpen(false);
    if (target === from) return;
    const result = await run("move", () => services.runCardAction(graph, card.id, { kind: "deck", deckId: target }), "Die Karte konnte nicht verschoben werden.");
    if (!result?.changedCount) return;
    onCardMoved(target, card.id);
    offerUndo(`Karte nach „${deckName(target)}“ verschoben.`, async () => {
      const undone = await result.undo();
      if (undone.restoredCount) onCardMoved(from, card.id);
      return undone;
    });
  }

  async function suspend(next: boolean) {
    const result = await run("suspend", () => services.runCardAction(graph, card.id, { kind: "suspended", suspended: next }), next ? "Die Karte konnte nicht ausgesetzt werden." : "Die Karte konnte nicht reaktiviert werden.");
    if (result?.changedCount) offerUndo(next ? "Karte ausgesetzt." : "Karte reaktiviert.", result.undo);
  }

  async function changeTags(change: { added: string[]; removed: string[] }) {
    const result = await run("tags", () => services.runCardAction(graph, card.id, { kind: "tags", add: change.added, remove: change.removed }), "Die Tags konnten nicht gespeichert werden.");
    if (!result?.changedCount || !change.removed.length || change.added.length) return;
    const label = change.removed.length === 1 ? `Tag „${change.removed[0]}“ entfernt.` : `${change.removed.length} Tags entfernt.`;
    offerUndo(label, result.undo);
  }

  const deck = decks.find((candidate) => candidate.id === card.deckId);
  const suspended = card.status === "suspended";
  const siblings = graph.cards.filter((candidate) => candidate.deletedAt === null);
  const canReschedule = Boolean(date && minimumKey && date >= minimumKey && date !== dueDateKey);
  const planState = suspended ? "Ausgesetzt" : buried ? "Zurückgestellt bis zum nächsten Lerntag" : card.study.reps === 0 && card.study.state === "new" ? "Neu" : dueDateKey ? `Fällig am ${formatDayKey(dueDateKey)}` : "Neu";
  const moveTargets = React.useMemo(() => decks.filter((candidate) => !candidate.deletedAt).map((candidate) => candidate.id), [decks]);

  return (
    <div className="core-card-editor-sections" data-testid="card-general-tab">
      <div className="core-card-editor-column">
        <Section title="Kennzeichnung" testId="card-flag" aside={<CrossLinkButton onSelect={services.openFlagNames}>Namen bearbeiten</CrossLinkButton>}>
          <FlagPicker value={card.ankiFlag} names={services.flagNames} onValueChange={onSetFlag} />
          <ControlRow label="Markiert">
            <CoreTooltip label="Markieren (Strg+K)">
              <CardMarkButton marked={note.marked} onMarkedChange={onSetMarked} />
            </CoreTooltip>
          </ControlRow>
        </Section>
        <Section title="Planung" testId="card-planning" aside={<p className="core-body text-core-muted" data-testid="card-plan-state">{planState}</p>}>
          <div className="grid min-w-0 gap-2">
            <ControlRow label="Nächste Fälligkeit">
              <CoreDatePicker id={`card-due-date-${card.id}`} ariaLabel="Nächste Fälligkeit" className="w-44" value={date} min={minimumKey} today={todayKey} onValueChange={(value) => { setDate(value); setError(""); }} />
            </ControlRow>
            <div className="core-card-editor-quick-dates"><div role="group" aria-label="Schnellwahl">
              {QUICK_DATES.map((entry) => {
                const key = getLearningDayKey(addLearningDays(now, entry.days, dayOptions) ?? "", dayOptions) ?? "";
                return (
                  <button key={entry.days} type="button" aria-pressed={date === key} className={date === key ? "core-action-primary" : "core-action-secondary"} onClick={() => setDate(key)}>{entry.label}</button>
                );
              })}
            </div></div>
            {canReschedule ? <ActionButton variant="primary" className="justify-self-end" loading={busy === "reschedule"} onClick={() => void reschedule()}>Neu planen</ActionButton> : null}
          </div>
          <div className="grid min-w-0 gap-1">
            <CoreSwitch label="Aussetzen" labelPlacement="start" className="w-full [&>.core-switch-content]:w-full [&>.core-switch-content]:!justify-between" checked={suspended} onCheckedChange={(next) => void suspend(next)} />
            <ControlRow label="Heute überspringen">
              {buried ? (
                <ActionButton variant="secondary" icon={CalendarClock} loading={busy === "bury"} onClick={() => void bury(false)}>Zurückstellen aufheben</ActionButton>
              ) : (
                <ActionButton variant="secondary" icon={CalendarClock} loading={busy === "bury"} disabled={suspended} onClick={() => void bury(true)}>Zurückstellen</ActionButton>
              )}
            </ControlRow>
          </div>
          {card.study.leechedAt ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-core-danger-soft px-3 py-2" data-testid="card-leech">
              <span className="flex items-center gap-2 core-body font-semibold text-core-text"><Snail size={18} className="text-core-danger-text" aria-hidden="true" />Lernbremse seit {formatInstant(card.study.leechedAt)}</span>
              <ActionButton variant="secondary" loading={busy === "leech"} onClick={() => void resetLeech()}>Zurücksetzen</ActionButton>
            </div>
          ) : null}
        </Section>
        {siblings.length > 1 || pendingCards.length ? (
          <Section title="Karten aus diesem Inhalt" testId="card-siblings">
            <ul className="-mx-3 grid grid-cols-[minmax(0,1fr)] gap-1">
              {siblings.map((sibling) => {
                const content = (
                  <>
                    <span className="font-semibold text-core-text">{notePromptLabel(note.content, sibling.promptKey)}</span>
                    <span className="min-w-0 truncate text-core-muted">{deckName(sibling.deckId)} ({cardStateLabel(sibling, note, dayOptions)})</span>
                  </>
                );
                return (
                  <li key={sibling.id}>
                    {sibling.id === card.id ? (
                      <p className="flex min-h-control min-w-0 flex-wrap items-center gap-x-2 rounded-inset bg-core-subtle px-3 core-body" aria-current="true">{content}</p>
                    ) : (
                      <button type="button" onClick={() => onSelectCard(sibling.deckId, sibling.id)} className="flex min-h-control w-full min-w-0 flex-wrap items-center gap-x-2 rounded-inset px-3 text-left core-body transition-colors hover:bg-core-subtle">{content}</button>
                    )}
                  </li>
                );
              })}
              {pendingCards.map((pending) => (
                <li key={pending.promptKey} className="flex min-h-control min-w-0 flex-wrap items-center gap-x-2 rounded-inset border border-dashed border-core-border px-3 core-body" data-testid="card-sibling-pending">
                  <span className="font-semibold text-core-text">{pending.label}</span>
                  <span className="text-core-muted">Neu beim Speichern</span>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {error ? <p className="core-status-error core-body" role="alert">{error}</p> : null}
      </div>
      <div className="core-card-editor-column">
        <Section title="Stapel" testId="card-deck" aside={
          <ActionButton variant="secondary" icon={MoveRight} loading={busy === "move"} onClick={() => { setMoveTarget(card.deckId); setMoveOpen(true); }}>Verschieben</ActionButton>
        }>
          <p className="flex min-w-0 items-center gap-2 core-body font-medium text-core-text [--core-deck-icon-background:transparent]">
            {deck ? <DeckAppearanceIcon deck={deck} className="size-5" iconSize={18} /> : null}
            <span className="min-w-0 break-words">{deck ? deckPath(deck) : deckName(card.deckId)}</span>
          </p>
        </Section>
        <Section title="Tags" testId="card-tags">
          <TagInput tags={note.content.tags} importedTags={note.importedTags ?? []} loadDirectory={services.listTagDirectory} label="Tags bearbeiten" labelHidden onChange={(_tags, change) => void changeTags(change)} disabled={busy === "tags"} />
        </Section>
        <Section title="Details" testId="card-details">
          <dl className="core-card-editor-rows">
            <DetailRow label="Kartentyp"><dd>{noteKindLabel(note)}</dd></DetailRow>
            <DetailRow label="Quelle"><dd>{note.source === "anki-apkg" ? "Anki-Import" : "Eigener Inhalt"}</dd></DetailRow>
            <DetailRow label="Prüfung"><dd>{exams === null ? "…" : exams.length ? exams.join(", ") : "Keine"}</dd></DetailRow>
            <DetailRow label="Erstellt"><dd>{formatInstant(card.createdAt)}</dd></DetailRow>
          </dl>
          <Disclosure summary="Kennungen" data-testid="card-ids">
            <dl className="core-card-editor-rows mt-1">
              <CopyableId label="Karten-ID" value={card.id} />
              <CopyableId label="Inhalts-ID" value={note.id} />
              {card.ankiCardId ? <CopyableId label="Anki-Karten-ID" value={card.ankiCardId} /> : null}
              {note.ankiGuid ? <CopyableId label="Anki-GUID" value={note.ankiGuid} /> : null}
            </dl>
          </Disclosure>
          {online && services.cloud && similar?.length ? (
            <Disclosure summary={`Ähnliche Inhalte (${similar.length})`} data-testid="card-similar">
              <ul className="-mx-3 mt-1 grid grid-cols-[minmax(0,1fr)] gap-1">
                {similar.map((entry) => (
                  <li key={entry.noteId}>
                    <button type="button" onClick={() => onSelectCard(entry.deckId, entry.cardId)} className="flex min-h-control w-full min-w-0 items-center gap-2 rounded-inset px-3 text-left core-body transition-colors hover:bg-core-subtle">
                      <span className="min-w-0 flex-1 truncate text-core-text">{entry.preview || "Ohne Text"}</span>
                      <span className="shrink-0 text-core-muted">{deckName(entry.deckId)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </Disclosure>
          ) : null}
        </Section>
      </div>
      <DialogFrame
        open={moveOpen}
        title="Karte verschieben"
        size="s"
        onClose={() => setMoveOpen(false)}
        footer={(
          <>
            <ActionButton variant="secondary" onClick={() => setMoveOpen(false)}>Abbrechen</ActionButton>
            <ActionButton variant="primary" icon={MoveRight} onClick={() => void move()}>Verschieben</ActionButton>
          </>
        )}
      >
        <DeckSelect ariaLabel="Zielstapel" className="w-full" value={moveTarget} decks={decks} selectableDeckIds={moveTargets} onValueChange={setMoveTarget} />
      </DialogFrame>
    </div>
  );
}
