import type { Card, Deck, Note } from "./coreTypes.ts";
import { needsNextVariant, variantGapElapsed } from "./coreVariantService.ts";
import { isReviewDueByLearningDay, type createDailyReviewSessionIndex } from "./reviewService.ts";

type SessionIndex = ReturnType<typeof createDailyReviewSessionIndex>;
type Entry = { card: Card; deck: Deck };
type Generate = (card: Card, contentRevision: number) => Promise<Card | null>;
const LOOKAHEAD = 10;
const MAX_REQUESTS = 50;
const PARALLEL = 2;

export function createStudyVariantQueue(generate: Generate) {
  const started = new Set<string>();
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
    while (active < PARALLEL && started.size < MAX_REQUESTS) {
      const entry = afterAnswers.shift() ?? upcoming.shift();
      if (!entry) return;
      const { deck, card } = entry;
      const note = notes.get(card.noteId);
      const key = `${card.id}:${card.study.extra.variantStage ?? 0}`;
      if (!note || started.has(key) || !needsNextVariant(note, card, deck.deckSettings)) continue;
      started.add(key);
      active++;
      void generate(card, note.contentRevision).then((saved) => {
        if (!saved) return;
        prepared.set(saved.id, saved);
        attach(saved);
      }, () => {
        // The command records refusals. Transient errors are retried in the next session.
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
      if (started.size + afterAnswers.length >= MAX_REQUESTS || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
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
