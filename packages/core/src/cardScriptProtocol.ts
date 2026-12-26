/** What renders a card hands to its scripts; whoever runs them adds what the package holds. */
export type CardScriptSides = Pick<CardScriptInput, "question" | "answer" | "css" | "ordinal" | "night" | "packaged">;

/** Runs the scripts of one card for a seed, its media and the clicks so far. Null leaves the card to CoRe's design without scripts. */
export interface CardScripts {
  /** Names of the package's files; a script can show no other address. */
  media: ReadonlySet<string>;
  run(sides: CardScriptSides): Promise<CardScriptResult | null>;
}

/** A click on, or an entry into, the element that a page numbered `target`. */
export interface CardScriptEvent { side: "question" | "answer"; target: number; value?: string }

/** Everything that a card's scripts can know. */
export interface CardScriptInput {
  question: string;
  answer: string;
  css: string;
  /** Anki's card number, from 1. */
  ordinal: number;
  night: boolean;
  seed: string;
  /** Names of the package's files that the card may show. */
  media: string[];
  /** Text of the package's own scripts and stylesheets by name. */
  files: Record<string, string>;
  /** Files of the package that a script could ask for, whether or not the card has them; null if the import did not record them. */
  packaged: string[] | null;
  events: CardScriptEvent[];
}
/** A side after its scripts: untrusted text like every field. `body` and `root` are the attributes of the two elements around the card, `late` says that its scripts would show more later. */
export interface CardScriptPage { html: string; styles: string[]; body: Record<string, string>; root: Record<string, string>; late?: boolean }
/**
 * What the machine gets one after the other: a front cannot find the back, because it is not there yet. A page that `waits`
 * has timers left; after `wait` it says what they would change.
 */
export type CardScriptTurn = Omit<CardScriptInput, "answer" | "events"> | Pick<CardScriptInput, "answer"> | { event: CardScriptEvent } | { wait: true };
export interface CardScriptResult { question: CardScriptPage; answer: CardScriptPage; errors: string[] }

/** Attributes by which `document.ts` hands the parts of Anki's page back that CoRe replaces by its own. */
export const SOUND_ATTRIBUTE = "data-core-sound";
export const TYPE_IN_ATTRIBUTE = "data-core-type-in";
/** Numbers what a click or an entry reaches. */
export const TARGET_ATTRIBUTE = "data-core-target";
/** Holds the address of a link that opens only after a question, because it carries text of the card. */
export const LINK_ATTRIBUTE = "data-core-link";

/** 1 January 2026, noon UTC: what every card takes for now. */
export const scriptEpoch = Date.UTC(2026, 0, 1, 12);

/** The numbers behind `Math.random`: the same for the same seed on every device (sfc32, seeded by FNV-1a). */
export function createRandom(seed: string): () => number {
  let hash = 0x811c9dc5;
  const next = (salt: number) => {
    for (const character of `${salt}${seed}`) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193);
    return hash >>> 0;
  };
  let [a, b, c, counter] = [next(1), next(2), next(3), 1];
  const word = () => {
    const sum = (a + b + counter) | 0;
    counter = (counter + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = ((c << 21) | (c >>> 11)) + sum | 0;
    return sum >>> 0;
  };
  for (let round = 0; round < 12; round += 1) word();
  return () => (word() * 0x200000 + (word() >>> 11)) / 0x20000000000000;
}
