import type { CardScriptEvent, CardScriptInput, CardScriptResult, CardScripts, CardScriptSides } from "#core/cardScriptProtocol.ts";
import type { Card, Note } from "#core/coreTypes.ts";

/** For the start and for each card. The steps are counted in the engine; this ends a card on a device far slower than any that was measured. */
const TIME_LIMIT = 15_000;
const TEXT_FILE = /^_.*\.(?:js|css|json)$/i;

let engine: Promise<Worker> | null = null;
let last: Promise<unknown> = Promise.resolve();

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

async function runCard(input: CardScriptInput): Promise<CardScriptResult | null> {
  const starting = engine ??= startEngine();
  const worker = await starting.catch(() => {
    // Without a connection the next card tries again.
    engine = null;
    return null;
  });
  if (!worker) return null;
  return new Promise((resolve) => {
    const giveUp = () => {
      worker.terminate();
      engine = null;
      resolve(null);
    };
    const timer = setTimeout(giveUp, TIME_LIMIT);
    worker.onerror = () => {
      clearTimeout(timer);
      giveUp();
    };
    worker.onmessage = ({ data }: MessageEvent<CardScriptResult | null>) => {
      clearTimeout(timer);
      resolve(data);
    };
    worker.postMessage(input);
  });
}

/** One card at a time, so that the time limit counts for the card it belongs to. */
function runInWorker(input: CardScriptInput) {
  const result = last.then(() => runCard(input));
  last = result;
  return result;
}

/**
 * The scripts of one card for the clicks so far. The random numbers follow the card and its number of answers: both
 * sides of a showing agree and a reload changes nothing, while the next showing mixes options anew.
 */
export function createCardScripts(note: Note, card: Card, loadMediaText: (sha1: string) => Promise<string | null>): (events: CardScriptEvent[]) => CardScripts {
  const results = new Map<string, Promise<CardScriptResult | null>>();
  let texts: Promise<Record<string, string>> | null = null;
  const loadTexts = async () => {
    const files = await Promise.all(Object.entries(note.media).filter(([name]) => TEXT_FILE.test(name))
      .map(async ([name, sha1]) => [name, await loadMediaText(sha1).catch(() => null)] as const));
    return Object.fromEntries(files.flatMap(([name, text]) => text === null ? [] : [[name, text]]));
  };
  const media = Object.keys(note.media);
  const start = async (sides: CardScriptSides, events: CardScriptEvent[]) =>
    runInWorker({ ...sides, seed: `${card.id}:${card.study.reps}`, media, files: await (texts ??= loadTexts()), events });
  return (events) => ({
    media: new Set(media),
    run(sides) {
      const key = JSON.stringify([sides, events]);
      let result = results.get(key);
      if (!result) results.set(key, result = start(sides, events));
      return result;
    },
  });
}
