import type { CardScriptEvent, CardScriptInput, CardScriptResult, CardScripts, CardScriptSides } from "#core/cardScriptProtocol.ts";
import type { Card } from "#core/coreTypes.ts";

/** For the start and for each card. The steps are counted in the engine; this ends a card on a device far slower than any that was measured. */
const TIME_LIMIT = 15_000;
const TEXT_FILE = /^_.*\.(?:js|css|json)$/i;

let engine: Promise<Worker> | null = null;
const waiting: Array<() => Promise<void>> = [];
let working = false;

const startEngine = () => new Promise<Worker>((resolve, reject) => {
  const worker = new Worker(new URL("./cardScriptWorker.ts", import.meta.url), { type: "module" });
  const fail = () => {
    clearTimeout(timer);
    worker.terminate();
    reject(new Error("Der Script-Interpreter konnte nicht geladen werden."));
  };
  const timer = setTimeout(fail, TIME_LIMIT);
  worker.onmessage = ({ data }: MessageEvent<boolean>) => {
    clearTimeout(timer);
    if (data) resolve(worker); else fail();
  };
  worker.onerror = fail;
});

// Without a connection the next card tries again.
const openEngine = () => engine ??= startEngine().catch((error) => {
  engine = null;
  throw error;
});

/** Has the service worker keep the engine for decks that are studied offline. */
export const prepareCardScripts = () => { openEngine().catch(() => undefined); };

/** Null for a card that the engine refuses; throws where the engine itself is missing or fails. */
async function runCard(input: CardScriptInput): Promise<CardScriptResult | null> {
  const worker = await openEngine();
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      worker.terminate();
      engine = null;
    };
    const timer = setTimeout(() => { stop(); resolve(null); }, TIME_LIMIT);
    worker.onerror = () => { stop(); reject(new Error("Der Script-Interpreter ist ausgefallen.")); };
    worker.onmessage = ({ data }: MessageEvent<CardScriptResult | null>) => {
      clearTimeout(timer);
      resolve(data);
    };
    worker.postMessage(input);
  });
}

async function work() {
  if (working) return;
  working = true;
  for (let job = waiting.shift(); job; job = waiting.shift()) await job();
  working = false;
}

/** One card at a time, so that the time limit counts for the card it belongs to. A click goes before the cards that are only prepared. */
const runInWorker = (input: CardScriptInput) => new Promise<CardScriptResult | null>((resolve, reject) => {
  waiting[input.events.length ? "unshift" : "push"](() => runCard(input).then(resolve, reject));
  void work();
});

/**
 * The scripts of one card, `after` the clicks so far. The random numbers follow the card and its number of answers: both
 * sides of a showing agree and a reload changes nothing, while the next showing mixes options anew.
 */
export function createCardScripts(sha1ByName: Record<string, string>, card: Card, loadMediaText: (sha1: string) => Promise<string | null>) {
  const results = new Map<string, Promise<CardScriptResult | null>>();
  let texts: Promise<Record<string, string>> | null = null;
  let unavailable = false;
  const loadTexts = async () => Object.fromEntries(await Promise.all(media.filter((name) => TEXT_FILE.test(name)).map(async (name) => {
    const text = await loadMediaText(sha1ByName[name]);
    if (text === null) throw new Error(`Die Datei ${name} fehlt.`);
    return [name, text] as const;
  })));
  // The database keeps no order of its own: names that differ only in case must mean the same file on every device.
  const media = Object.keys(sha1ByName).sort();
  const start = async (sides: CardScriptSides, events: CardScriptEvent[]) =>
    runInWorker({ ...sides, seed: `${card.id}:${card.study.reps}`, media, files: await (texts ??= loadTexts()), events });
  return {
    /** Whether a run lacked the engine or a file, as without a connection: what was rendered then must not be kept. */
    unavailable: () => unavailable,
    after: (events: CardScriptEvent[]): CardScripts => ({
      media: new Set(media),
      run(sides) {
        const key = JSON.stringify([sides, events]);
        let result = results.get(key);
        if (!result) results.set(key, result = start(sides, events).catch(() => {
          unavailable = true;
          texts = null;
          results.delete(key);
          return null;
        }));
        return result;
      },
    }),
  };
}
