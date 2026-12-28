import type { DeckContentTab } from "./appNavigation.ts";

/** The deck tab that starts the generation and shows its result. */
export type LearningGenerationTab = Extract<DeckContentTab, "summary" | "mind-map" | "quiz">;

export interface LearningGenerationPlace {
  userId: string;
  deckId: string;
  tab: LearningGenerationTab;
}

export interface LearningGeneration<Input = unknown, Result = unknown> extends LearningGenerationPlace {
  deckName: string;
  /** What was ordered; the reopened tab shows its settings again. */
  input: Input;
  status: "running" | "cancelling" | "done" | "failed";
  result?: Result;
  error?: string;
  /** It ended while its tab was closed, so a notice has already named it. */
  unattended?: boolean;
  /** The result reached its store. */
  stored?: boolean;
  /** Storing the result; resolves to the reason once it failed, else to null. */
  storing?: Promise<string | null>;
}

// A generation outlives the tab that started it, so it lives in the document instead of a component. It ends with the
// page; the account's change ends it too (`endLearningGenerations`).
let generations: ReadonlyMap<string, LearningGeneration> = new Map();
const controllers = new Map<string, AbortController>();
const shownTabs = new Map<string, number>();
const listeners = new Set<() => void>();
const unattendedListeners = new Set<(generation: LearningGeneration) => void>();

const keyOf = ({ userId, deckId, tab }: LearningGenerationPlace) => `${userId}\n${deckId}\n${tab}`;

function put(key: string, generation: LearningGeneration | null) {
  const next = new Map(generations);
  if (generation) next.set(key, generation);
  else next.delete(key);
  generations = next;
  for (const listener of listeners) listener();
}

export function subscribeLearningGenerations(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const learningGenerations = () => generations;
export const learningGeneration = (place: LearningGenerationPlace) => generations.get(keyOf(place)) ?? null;
export const isGenerating = (generation: LearningGeneration | null) => generation?.status === "running" || generation?.status === "cancelling";

/** Closing the page would lose it: the order itself, or a result that is not stored yet. */
export const hasUnsavedLearningGeneration = () =>
  [...generations.values()].some((generation) => isGenerating(generation) || generation.status === "done" && !generation.stored);

/** One generation per deck and tab; a second start is ignored while the first one runs. `store` keeps a result nobody has to accept first; the result does not wait for it. */
export async function startLearningGeneration<Input, Result>(
  place: LearningGenerationPlace & { deckName: string; input: Input }, run: (signal: AbortSignal) => Promise<Result>, fallbackError: string,
  store?: (result: Result) => Promise<unknown>,
) {
  const key = keyOf(place);
  if (controllers.has(key)) return;
  const controller = new AbortController();
  controllers.set(key, controller);
  put(key, { ...place, status: "running" });
  const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : fallbackError;
  let ended: LearningGeneration<Input, Result>;
  try {
    ended = { ...place, status: "done", result: await run(controller.signal) };
  } catch (cause: unknown) {
    ended = { ...place, status: "failed", error: messageOf(cause) };
  }
  if (controllers.get(key) !== controller) return;
  controllers.delete(key);
  // A late answer to a cancelled order is dropped.
  if (controller.signal.aborted) { put(key, null); return; }
  const unattended = !shownTabs.get(key);
  if (store && ended.status === "done") {
    const { result } = ended;
    ended.storing = store(result as Result).then(() => {
      const waiting = generations.get(key);
      if (waiting && waiting.result === result) put(key, { ...waiting, stored: true });
      return null;
    }, messageOf);
  }
  put(key, { ...ended, unattended });
  if (unattended) for (const listener of unattendedListeners) listener(ended);
}

export function cancelLearningGeneration(place: LearningGenerationPlace) {
  const key = keyOf(place), generation = generations.get(key);
  if (generation?.status !== "running") return;
  controllers.get(key)?.abort();
  put(key, { ...generation, status: "cancelling" });
}

/** Hands a finished generation to its tab, once. */
export function takeLearningGeneration(place: LearningGenerationPlace) {
  const key = keyOf(place), generation = generations.get(key);
  if (!generation || isGenerating(generation)) return null;
  put(key, null);
  return generation;
}

/** While its tab is open, a generation ends there without a notice. */
export function showLearningGenerationTab(place: LearningGenerationPlace) {
  const key = keyOf(place);
  shownTabs.set(key, (shownTabs.get(key) ?? 0) + 1);
  return () => { shownTabs.set(key, shownTabs.get(key)! - 1); };
}

/** Generations that end while their tab is closed. */
export function onUnattendedLearningGeneration(listener: (generation: LearningGeneration) => void) {
  unattendedListeners.add(listener);
  return () => { unattendedListeners.delete(listener); };
}

/** Ends the generations of decks that are gone; without `keep` all of them. */
export function endLearningGenerations(keep: (deckId: string) => boolean = () => false) {
  for (const [key, { deckId }] of generations) {
    if (keep(deckId)) continue;
    controllers.get(key)?.abort();
    controllers.delete(key);
    put(key, null);
  }
}
