import { AI_CARD_VARIANT_REJECTIONS, AiCardVariantContractError } from "#core/aiCardVariantContract.ts";
import { AI_QUOTA_EXHAUSTED } from "#core/aiQuota.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import { needsNextVariant, variantGapElapsed } from "#core/coreVariantService.ts";
import { isReviewDueByLearningDay, type createDailyReviewSessionIndex } from "#core/reviewService.ts";
import { isOnline } from "#core/host.ts";

type SessionIndex = ReturnType<typeof createDailyReviewSessionIndex>;
type Entry = { card: Card; deck: Deck; note?: Note };
/** `created` is false when a variant another request made already covers the card. */
type Generate = (card: Card, contentRevision: number) => Promise<{ card: Card; created: boolean } | null>;
/** A request ends after 30 seconds at the latest, and a fast learner turns a card every three. */
const LOOKAHEAD = 10;
/** Variants a session may create on its own; failed requests do not count. */
const MAX_VARIANTS = 200;
/** Outpaces that learner while an answer takes up to twelve seconds. */
const PARALLEL = 4;
/** Failures in a row point to the provider or the connection, not to the cards. */
const FAILURES_BEFORE_PAUSE = 5;
const PAUSE_MS = 5 * 60_000;

/** `idle` also follows a refill that starts nothing: offline, during a pause, or with only refused cards. */
interface QueueListener { settled: (cardId: string, ready: boolean) => void; idle: () => void }

export function createStudyVariantQueue(generate: Generate, maxVariants = MAX_VARIANTS, listener?: QueueListener) {
  /** Each card is asked for at most once per stage, so a failing one never comes back within the session. */
  const started = new Set<string>();
  /** Keys whose request failed for a reason outside the card. */
  const failed = new Set<string>();
  let created = 0;
  let failuresInRow = 0;
  let pausedUntil = 0;
  const prepared = new Map<string, Card>();
  const waiting: Entry[] = [];
  let upcoming: Entry[] = [];
  let notes: ReadonlyMap<string, Note> = new Map();
  let active = 0;
  let index: SessionIndex | null = null;
  let shown: string | null = null;
  const states = new Map<string, string>();

  function attach(card: Card) {
    const key = `${card.deckId}:${card.id}`;
    const entry = index?.entriesByKey.get(key);
    if (!entry || key === shown || entry.card.studyRevision !== card.studyRevision || entry.card.revision > card.revision || entry.card.variants === card.variants) return;
    entry.card = { ...entry.card, variants: card.variants, revision: card.revision, variantRefusal: card.variantRefusal };
  }

  function run() {
    if (!isOnline()) return;
    while (active < PARALLEL && created + active < maxVariants && Date.now() >= pausedUntil) {
      // Answered cards return days later; served first, they would keep a fast learner ahead of the variants for good.
      const entry = upcoming.shift() ?? waiting.shift();
      if (!entry) return;
      const { deck, card } = entry;
      const note = entry.note ?? notes.get(card.noteId);
      const key = `${card.id}:${card.study.extra.variantStage ?? 0}`;
      if (!note || started.has(key) || !needsNextVariant(note, card, deck.deckSettings)) {
        if (states.get(card.id) !== "running") listener?.settled(card.id, false);
        continue;
      }
      started.add(key);
      active++;
      states.set(card.id, "running");
      void generate(card, note.contentRevision).then((result) => {
        failuresInRow = 0;
        if (shown === `${card.deckId}:${card.id}`) states.set(card.id, "arrived-late");
        else states.delete(card.id);
        listener?.settled(card.id, Boolean(result));
        if (!result) return;
        if (result.created) created++;
        prepared.set(result.card.id, result.card);
        attach(result.card);
      }, (error: unknown) => {
        states.set(card.id, error instanceof AiCardVariantContractError ? error.code : "failed");
        listener?.settled(card.id, false);
        // The command counts refusals on the card, which is left out after the third. Transient errors are retried in
        // the next session.
        const aboutCard = error instanceof AiCardVariantContractError && (error.code === "not_rephrasable" || AI_CARD_VARIANT_REJECTIONS.has(error.code));
        failuresInRow = aboutCard ? 0 : failuresInRow + 1;
        if (!aboutCard) failed.add(key);
        const quotaEmpty = error instanceof AiCardVariantContractError && error.code === AI_QUOTA_EXHAUSTED;
        if (!quotaEmpty && failuresInRow < FAILURES_BEFORE_PAUSE) return;
        failuresInRow = 0;
        pausedUntil = Date.now() + PAUSE_MS;
      }).finally(() => { active--; run(); if (!active) listener?.idle(); });
    }
  }

  return {
    prepare(sessionIndex: SessionIndex, remaining: readonly string[], current: string | null, sessionNotes: ReadonlyMap<string, Note>, now: string, dayStartHour: number, timeZone?: string) {
      index = sessionIndex;
      shown = current;
      notes = sessionNotes;
      upcoming = [];
      // The shown card comes last: its question stays, so its variant only serves the next review.
      for (const key of [...remaining.filter((candidate) => candidate !== current).slice(0, LOOKAHEAD), ...(current ? [current] : [])]) {
        const entry = index.entriesByKey.get(key);
        if (!entry) continue;
        const saved = prepared.get(entry.card.id);
        if (saved) attach(saved);
        if (isReviewDueByLearningDay(entry.card.study, now, { dayStartHour, timeZone }) && variantGapElapsed(entry.card, now)) upcoming.push(entry);
      }
      run();
    },
    answered(deck: Deck, card: Card) {
      if (created >= maxVariants || !isOnline()) return;
      waiting.push({ deck, card });
      run();
    },
    /** Puts the cards before those still waiting; one whose request failed may be asked for again. */
    refill(entries: Array<Required<Entry>>) {
      for (const key of failed) started.delete(key);
      failed.clear();
      const added = new Set(entries.map((entry) => entry.card.id));
      waiting.splice(0, waiting.length, ...entries, ...waiting.filter((entry) => !added.has(entry.card.id)));
      run();
      if (!active) listener?.idle();
    },
    /** Running requests finish, but no longer report. */
    close() {
      waiting.length = 0;
      listener = undefined;
    },
    /** Why a card has no variant yet, for feedback reports: `running`, `arrived-late`, an error code, `offline`, `paused` or `waiting`. */
    stateOf(cardId: string) {
      return states.get(cardId) ?? (!isOnline() ? "offline" : Date.now() < pausedUntil ? "paused" : "waiting");
    },
    /** Answered cards still waiting get their variant after the session as well. */
    stop() {
      upcoming = [];
      index = null;
    },
  };
}
