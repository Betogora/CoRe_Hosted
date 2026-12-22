import { AI_CARD_VARIANT_REJECTIONS, AiCardVariantContractError } from "./aiCardVariantContract.ts";
import type { Card, Deck, Note } from "./coreTypes.ts";
import { needsNextVariant, variantGapElapsed } from "./coreVariantService.ts";
import { isReviewDueByLearningDay, type createDailyReviewSessionIndex } from "./reviewService.ts";

type SessionIndex = ReturnType<typeof createDailyReviewSessionIndex>;
type Entry = { card: Card; deck: Deck };
type Generate = (card: Card, contentRevision: number) => Promise<Card | null>;
const LOOKAHEAD = 10;
/** Variants a session may create on its own; failed requests do not count. */
const MAX_VARIANTS = 200;
const PARALLEL = 2;
/** Failures in a row point to the provider or the connection, not to the cards. */
const FAILURES_BEFORE_PAUSE = 5;
const PAUSE_MS = 5 * 60_000;

export function createStudyVariantQueue(generate: Generate) {
  /** Each card is asked for at most once per stage, so a failing one never comes back within the session. */
  const started = new Set<string>();
  let created = 0;
  let failuresInRow = 0;
  let pausedUntil = 0;
  const prepared = new Map<string, Card>();
  const afterAnswers: Entry[] = [];
  let upcoming: Entry[] = [];
  let notes: ReadonlyMap<string, Note> = new Map();
  let active = 0;
  let index: SessionIndex | null = null;
  let shown: string | null = null;

  function attach(card: Card) {
    const key = `${card.deckId}:${card.id}`;
    const entry = index?.entriesByKey.get(key);
    if (!entry || key === shown || entry.card.studyRevision !== card.studyRevision || entry.card.revision > card.revision || entry.card.variants === card.variants) return;
    entry.card = { ...entry.card, variants: card.variants, revision: card.revision, variantRefusal: card.variantRefusal };
  }

  function run() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    while (active < PARALLEL && created + active < MAX_VARIANTS && Date.now() >= pausedUntil) {
      const entry = afterAnswers.shift() ?? upcoming.shift();
      if (!entry) return;
      const { deck, card } = entry;
      const note = notes.get(card.noteId);
      const key = `${card.id}:${card.study.extra.variantStage ?? 0}`;
      if (!note || started.has(key) || !needsNextVariant(note, card, deck.deckSettings)) continue;
      started.add(key);
      active++;
      void generate(card, note.contentRevision).then((saved) => {
        failuresInRow = 0;
        if (!saved) return;
        created++;
        prepared.set(saved.id, saved);
        attach(saved);
      }, (error: unknown) => {
        // The command counts refusals on the card, which is left out after the third. Transient errors are retried in
        // the next session.
        const aboutCard = error instanceof AiCardVariantContractError && (error.code === "not_rephrasable" || AI_CARD_VARIANT_REJECTIONS.has(error.code));
        failuresInRow = aboutCard ? 0 : failuresInRow + 1;
        if (failuresInRow < FAILURES_BEFORE_PAUSE) return;
        failuresInRow = 0;
        pausedUntil = Date.now() + PAUSE_MS;
      }).finally(() => { active--; run(); });
    }
  }

  return {
    prepare(sessionIndex: SessionIndex, remaining: readonly string[], current: string | null, sessionNotes: ReadonlyMap<string, Note>, now: string, dayStartHour: number, timeZone?: string) {
      index = sessionIndex;
      shown = current;
      notes = sessionNotes;
      upcoming = [];
      let seen = 0;
      for (const key of remaining) {
        if (key === current) continue;
        if (++seen > LOOKAHEAD) break;
        const entry = index.entriesByKey.get(key);
        if (!entry) continue;
        const saved = prepared.get(entry.card.id);
        if (saved) attach(saved);
        if (isReviewDueByLearningDay(entry.card.study, now, { dayStartHour, timeZone }) && variantGapElapsed(entry.card, now)) upcoming.push(entry);
      }
      run();
    },
    answered(deck: Deck, card: Card) {
      if (created >= MAX_VARIANTS || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      afterAnswers.push({ deck, card });
      run();
    },
    stop() {
      upcoming = [];
      afterAnswers.length = 0;
      index = null;
    },
  };
}
