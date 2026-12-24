import React from "react";
import { CalendarClock, RotateCcw, Snail } from "lucide-react";
import { reviewStateFromCardStudy } from "#core/coreModel.ts";
import type { Card, MaturityBand, ReviewEvent } from "#core/coreTypes.ts";
import { getLearningDayKey } from "#core/learningDay.ts";
import { calculateRetrievability, getDurabilityDays, getMaturityBand } from "#core/scheduler.ts";
import { ActionButton } from "../../ui/actionUi.tsx";
import { ActionDialog } from "../../ui/coreUi.tsx";
import { useToast } from "../../ui/feedbackUi.tsx";
import { StatPosters, type StatPosterItem } from "../../ui/StatPosters.tsx";
import { CardEditorSection as Section } from "./CardEditorSection.tsx";
import { RetrievabilityChart } from "./RetrievabilityChart.tsx";
import { createRetrievabilityCurve } from "./retrievabilityCurve.ts";
import { useOnline } from "./useOnline.ts";
import type { NoteGraph } from "#core/workspaceReplica.ts";
import type { CardEditorServices } from "#data/cardCommands.ts";

const BAND_LABELS: Record<MaturityBand, string> = { new: "Neu", learning: "Lernen", young: "Jung", mature: "Reif" };

const RATINGS: Record<string, { label: string; tone: string }> = {
  again: { label: "Nochmal", tone: "var(--core-rating-again-border)" },
  hard: { label: "Schwer", tone: "var(--core-rating-hard-border)" },
  good: { label: "Gut", tone: "var(--core-rating-good-border)" },
  easy: { label: "Leicht", tone: "var(--core-rating-easy-border)" },
};

const MANUAL_KINDS: Record<string, string> = {
  manual_reschedule: "Neu geplant",
  manual_reset: "Lernstand zurückgesetzt",
  manual_leech: "Lernbremse geändert",
  manual_restore: "Rückgängig",
  manual_bury: "Zurückgestellt",
  manual_unbury: "Zurückstellen aufgehoben",
};

const STATES: Record<Card["study"]["state"], string> = { new: "Neu", learning: "Lernen", review: "Wiederholung", relearning: "Erneut lernen" };

const formatDate = (iso: string) => new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
const formatDateTime = (iso: string) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const daysPoster = (days: number) => days < 1 ? { value: "< 1", unit: "Tag" } : { value: Math.round(days).toLocaleString("de-DE"), unit: Math.round(days) === 1 ? "Tag" : "Tage" };
const countLabel = (count: number, one: string, many: string) => `${count.toLocaleString("de-DE")} ${count === 1 ? one : many}`;

function eventLabel(event: ReviewEvent) {
  if (event.rating !== "manual") return RATINGS[event.rating]?.label ?? event.rating;
  return MANUAL_KINDS[String(event.flags?.kind ?? "")] ?? "Manuell";
}

function useReviewEvents(cardId: string, services: CardEditorServices, online: boolean, version: number) {
  const [events, setEvents] = React.useState<ReviewEvent[] | null>(null);
  const [cloudState, setCloudState] = React.useState<"idle" | "loading" | "done" | "failed">("idle");
  React.useEffect(() => {
    const controller = new AbortController();
    let merged = new Map<string, ReviewEvent>();
    const publish = () => setEvents([...merged.values()].sort((left, right) => left.answeredAt.localeCompare(right.answeredAt) || left.id.localeCompare(right.id)));
    void services.listReviewEvents(cardId).then((local) => {
      if (controller.signal.aborted) return;
      merged = new Map([...local.map((event) => [event.id, event] as const), ...merged]);
      publish();
    }).catch(() => setEvents((current) => current ?? []));
    const cloud = online ? services.cloud : null;
    if (cloud) {
      setCloudState("loading");
      void cloud.listCardReviewEvents(cardId, controller.signal).then((remote) => {
        if (controller.signal.aborted) return;
        for (const event of remote) merged.set(event.id, event);
        publish();
        setCloudState("done");
      }).catch(() => { if (!controller.signal.aborted) setCloudState("failed"); });
    } else setCloudState("idle");
    return () => controller.abort();
  }, [cardId, online, services, version]);
  return { events, cloudState };
}

export interface CardEditorStudyTabProps {
  graph: NoteGraph;
  card: Card;
  now: string;
  dayStartHour?: number;
  timeZone?: string;
  services: CardEditorServices;
}

export function CardEditorStudyTab({ graph, card, now, dayStartHour, timeZone, services }: CardEditorStudyTabProps) {
  const online = useOnline();
  const showToast = useToast();
  const [confirmReset, setConfirmReset] = React.useState(false);
  const [resetting, setResetting] = React.useState(false);
  const [error, setError] = React.useState("");
  const { events, cloudState } = useReviewEvents(card.id, services, online, card.studyRevision);
  const { study } = card;
  const memory = { state: study.state, stability: study.stability, stabilityFast: study.extra.stabilityFast, difficulty: study.difficulty };
  const retrievability = calculateRetrievability(reviewStateFromCardStudy(study), now);
  const dueKey = study.dueAt ? getLearningDayKey(study.dueAt, { dayStartHour, timeZone }) : null;
  const reviewed = study.reps > 0;
  // Anki can plan a card into review without a single answer; its interval stays visible.
  const hasStudyState = reviewed || study.state !== "new";
  const dueDate = dueKey ? new Date(`${dueKey}T12:00:00Z`).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : null;
  const todayKey = getLearningDayKey(now, { dayStartHour, timeZone });
  // A new card always has a due time; only a later day was planned.
  const plannedDate = dueKey && todayKey && dueKey > todayKey ? dueDate : null;
  const curve = React.useMemo(() => createRetrievabilityCurve(events ?? [], now), [events, now]);
  const figures: StatPosterItem[] = hasStudyState ? [
    { label: "Abrufwahrscheinlichkeit", ...(reviewed ? { value: String(Math.round(retrievability * 100)), unit: "%" } : { value: "–" }) },
    { label: "Lernstand", value: BAND_LABELS[getMaturityBand(memory)] },
    { label: "Haltbarkeit", ...daysPoster(getDurabilityDays(memory)) },
    { label: "Intervall", ...daysPoster(study.intervalDays) },
    { label: "Schwierigkeit", value: study.difficulty.toLocaleString("de-DE", { maximumFractionDigits: 1 }), unit: "von 10" },
    { label: "Nächste Fälligkeit", value: card.status === "suspended" ? "Ausgesetzt" : dueDate ?? "–" },
  ] : [];

  async function reset() {
    setResetting(true);
    setError("");
    try {
      await services.runCardAction(graph, card.id, { kind: "reset" });
      setConfirmReset(false);
      showToast("Lernstand zurückgesetzt.");
    } catch {
      setError("Der Lernstand konnte nicht zurückgesetzt werden.");
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="core-card-editor-sections" data-testid="card-study-tab">
      {hasStudyState ? <StatPosters className="core-card-editor-wide" icon={CalendarClock} items={figures} data-testid="card-study-figures" /> : null}
      <div className="core-card-editor-column">
        {curve.length ? (
          <Section title="Abrufverlauf" testId="card-review-curve">
            <RetrievabilityChart points={curve} targetPercent={study.extra.desiredRetention * 100} now={Date.parse(now)} />
          </Section>
        ) : null}
        <Section title="Lernstand" testId="card-study-state">
          <dl className="core-card-editor-rows">
            <div className="core-card-editor-row"><dt>Zustand</dt><dd>{STATES[study.state]}{card.status === "suspended" ? ", ausgesetzt" : ""}</dd></div>
            {reviewed ? <div className="core-card-editor-row"><dt>Letzte Wiederholung</dt><dd className="tabular-nums">{study.lastReviewedAt ? formatDate(study.lastReviewedAt) : "–"}</dd></div>
              : !hasStudyState && plannedDate ? <div className="core-card-editor-row"><dt>Nächste Fälligkeit</dt><dd className="tabular-nums">{plannedDate}</dd></div> : null}
          </dl>
          {study.leechedAt ? (
            <p className="flex items-center gap-2 rounded-control bg-core-danger-soft px-3 py-2 core-body font-semibold text-core-text" data-testid="card-study-leech">
              <Snail size={18} className="text-core-danger-text" aria-hidden="true" />Lernbremse seit {formatDateTime(study.leechedAt)}
            </p>
          ) : null}
          {hasStudyState || study.leechedAt ? (
            <div>
              <ActionButton variant="secondary" icon={RotateCcw} onClick={() => setConfirmReset(true)}>Lernstand zurücksetzen …</ActionButton>
            </div>
          ) : null}
          {error ? <p className="core-status-error core-body" role="alert">{error}</p> : null}
        </Section>
      </div>
      <Section title="Bewertungen" testId="card-review-history" aside={reviewed ? <span className="core-body text-core-muted">{countLabel(study.reps, "Wiederholung", "Wiederholungen")}, {countLabel(study.lapses, "Fehler", "Fehler")}</span> : undefined}>
        {cloudState === "loading" ? <p className="core-body text-core-muted" role="status">Cloud wird geladen …</p>
          : cloudState === "failed" ? <p className="core-body text-core-muted" role="status">Nur lokale Bewertungen</p>
            : !online ? <p className="core-body text-core-muted">Offline: nur lokale Bewertungen</p> : null}
        {events === null ? <p className="core-body text-core-muted" role="status">Wird geladen …</p> : events.length === 0 ? <p className="core-body text-core-muted">{hasStudyState ? "Kein Bewertungsverlauf vorhanden." : "Noch keine Bewertungen."}</p> : (
          <table className="w-full table-fixed border-collapse core-body" data-testid="card-review-list">
            <thead>
              <tr className="border-b border-core-border text-left text-core-muted">
                <th scope="col" className="w-1/2 py-1.5 font-medium">Zeitpunkt</th>
                <th scope="col" className="py-1.5 font-medium">Bewertung</th>
              </tr>
            </thead>
            <tbody>
              {[...events].reverse().map((event) => (
                <tr key={event.id} className="border-b border-core-border last:border-0">
                  <td className="truncate py-1.5 tabular-nums text-core-secondary">{formatDateTime(event.answeredAt)}</td>
                  <td className="truncate py-1.5 text-core-text">
                    {event.rating === "manual" ? null : <span aria-hidden="true" className="mr-2 inline-block size-2.5 rounded-round align-middle" style={{ background: RATINGS[event.rating]?.tone }} />}
                    <span className={event.rating === "manual" ? "text-core-muted" : ""}>{eventLabel(event)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      <ActionDialog
        open={confirmReset}
        title="Lernstand zurücksetzen?"
        description="Die Karte wird danach wie eine neue Karte gelernt."
        confirmLabel="Zurücksetzen"
        cancelLabel="Abbrechen"
        destructive
        confirmLoading={resetting}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => void reset()}
      />
    </div>
  );
}
