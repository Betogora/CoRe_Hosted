import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { DEFAULT_CARD_TABLE_SORT } from "#core/libraryModel.ts";
import { openTestRepository } from "../../../tests/support/localReplica.ts";
import { createWorkspace } from "./workspace.ts";
import { createWorkspaceStore } from "./workspaceStore.ts";

const NOW = "2026-11-12T10:00:00.000Z";

test("Karten von einem anderen Gerät erneuern eine offene Kartenliste, zurückkommende eigene Änderungen nicht", async () => {
  const userId = randomUUID();
  const graphs = Array.from({ length: 51 }, (_, index) => createBasicNote("deck-a", `Frage ${index}`, "Antwort", { createdAt: NOW }));
  const repository = await openTestRepository({ userId, initialState: {
    version: 6,
    profile: { userId, uiPreferences: {} } as unknown as WorkspaceState["profile"],
    decks: [createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: graphs.flatMap(({ cards }) => cards) })],
    notes: graphs.map(({ note }) => note),
    updatedAt: NOW,
  } });
  await repository.completeCatalogReconciliation(1);
  const store = createWorkspaceStore();
  const workspace = createWorkspace({
    store, repository, cloud: null as never, mediaStore: () => null, syncEngine: () => null, now: () => NOW, bootRun: { current: 1 }, updateStudyDecks: () => undefined,
  } as Parameters<typeof createWorkspace>[0]);
  const showPage = (page: number) => workspace.cardCommands.requestCardPage({
    deckId: "liste", deckIds: ["deck-a"], page, pageSize: 50, query: "", sort: DEFAULT_CARD_TABLE_SORT, selectedCardId: null, searchContext: { todayStart: Date.parse(NOW) },
  });
  const list = () => store.get().cardPages.liste!;
  await showPage(0);
  const [entry] = list().pages[0];

  await repository.applyCloudCatalogPages([{ table: "cards", entities: [entry], cursor: 2 }], { keepComplete: true });
  workspace.sync.refresh({ preserveCardPages: true });
  assert.ok(!list().outdated);

  await repository.applyCloudCatalogPages([{ table: "cards", entities: [{ ...entry, id: "card-neu" }], cursor: 3 }], { keepComplete: true });
  workspace.sync.refresh({ preserveCardPages: true });
  assert.deepEqual([list().outdated, list().totalCount, list().pages[0].length], [true, 51, 50], "die Liste bleibt bis zur Antwort stehen");

  await showPage(1);
  assert.deepEqual([list().outdated, list().totalCount, Object.keys(list().pages)], [false, 52, ["1"]], "keine Seite des alten Stands bleibt neben der neuen");
  repository.close();
});
