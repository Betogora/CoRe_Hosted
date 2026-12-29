import assert from "node:assert/strict";
import test from "node:test";
import { supplyDevice, type DeviceSupplyScope } from "./deviceSupply.ts";
import type { WorkspaceRepository } from "./workspaceRepository.ts";

function setup({ missing = 0, upcoming = ["a", "b"], complete = true } = {}) {
  const hydrated: string[] = [];
  const media: string[][] = [];
  const listed: unknown[] = [];
  const bodies: Record<string, { note: { media: Record<string, string> } } | null> = {
    a: { note: { media: { "eins.png": "1", "zwei.png": "2" } } }, b: { note: { media: { "kopie.png": "2", "drei.png": "3" } } }, fehlt: null,
  };
  const repository = {
    getReplicaStatus: () => ({ catalogCompleteness: complete ? "complete" : "partial" }),
    getShellState: () => ({ decks: [{ id: "deck", deckSettings: { newCardsPerDay: 20 } }] }),
    listCardIdsWithoutBody: async () => Array.from({ length: missing }, (_, index) => `card-${index}`),
    listUpcomingCardIds: async (...args: unknown[]) => { listed.push(args); return upcoming; },
    applyHydratedBodies: async () => undefined,
    loadCardBodies: async (ids: string[]) => ids.map((id) => bodies[id]),
  } as unknown as WorkspaceRepository;
  const client = { rpc: async (_name: string, { p_card_ids }: { p_card_ids: string[] }) => { hydrated.push(...p_card_ids); return { data: { cards: [], notes: [], variants: [] }, error: null }; } };
  const mediaStore = { supplyMedia: async (sha1s: readonly string[]) => { media.push([...sha1s]); } };
  const run = (scope: () => DeviceSupplyScope) => supplyDevice({ client, repository, mediaStore, now: "2026-12-24T10:00:00.000Z", scope });
  return { run, hydrated, media, listed };
}

test("lädt im WLAN alle fehlenden Texte und danach die Medien der nächsten Lerntage je Datei einmal", async () => {
  const { run, hydrated, media, listed } = setup({ missing: 230, upcoming: ["a", "fehlt", "b"] });
  assert.equal(await run(() => "media"), "media");
  assert.equal(new Set(hydrated).size, 230);
  assert.deepEqual(media, [["1", "2", "3"]]);
  assert.deepEqual(listed, [[[["deck", 60]], "2026-12-27T10:00:00.000Z"]]);
});

test("lädt über Mobilfunk nur Texte und hört auf, sobald nichts mehr laden darf", async () => {
  const mobile = setup({ missing: 10 });
  assert.equal(await mobile.run(() => "texts"), "texts");
  assert.deepEqual([mobile.hydrated.length, mobile.media.length], [10, 0]);

  const stopped = setup({ missing: 1_000 });
  assert.equal(await stopped.run(() => stopped.hydrated.length ? "none" : "texts"), "none");
  assert.ok(stopped.hydrated.length > 0 && stopped.hydrated.length < 1_000);
});

test("wartet, bis das Gerät alle Karten kennt", async () => {
  const { run, hydrated } = setup({ missing: 5, complete: false });
  assert.equal(await run(() => "media"), null);
  assert.equal(hydrated.length, 0);
});
