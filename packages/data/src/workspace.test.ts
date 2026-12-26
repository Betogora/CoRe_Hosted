import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { addCardVariant, createBasicNote, createCoreDeck } from "#core/coreModel.ts";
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
  const pageSizes = () => Object.entries(list().pages).map(([page, items]) => [page, items.length]);
  const pull = async (pages: Parameters<typeof repository.applyCloudCatalogPages>[0], renews: boolean) => {
    const before = list();
    if (pages.length) await repository.applyCloudCatalogPages(pages, { keepComplete: true });
    workspace.sync.refresh({ preserveCardPages: true });
    assert.equal(list(), before, "die Liste bleibt stehen, bis alle ihre Seiten neu gelesen sind");
    for (const end = Date.now() + (renews ? 5_000 : 50); list() === before && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(list() !== before, renews);
  };
  await showPage(0);
  await showPage(1);
  const [entry] = list().pages[0];
  const body = (await repository.loadCardBody(entry.id))!;

  await workspace.cardCommands.setCardStudyState("deck-a", entry.id, { marked: true });
  const own = (await repository.loadCatalogEntries([entry.id])).get(entry.id)!;
  const sent = repository.outbox.listPending();
  repository.outbox.remove(sent.map(({ id }) => id));
  await repository.flush();
  const noteRow = (revision: number, preview: string) => ({
    noteId: own.noteId, revision, contentRevision: 1, preview, tagKeys: [], contentKind: "reveal" as const, marked: true, noteTypeId: null,
    editedAt: NOW, searchText: preview, searchFields: [], deletedAt: null,
  });
  await pull([{ table: "notes", entities: [noteRow(own.noteRevision!, own.frontPreview)], cursor: 2 }, { table: "cards", entities: [own], cursor: 2 }], false);

  await pull([{ table: "notes", entities: [noteRow(own.noteRevision! + 1, "Neuer Text")], cursor: 3 }], true);
  assert.ok(Object.values(list().pages).flat().some((item) => item.id === entry.id && item.frontPreview === "Neuer Text"));

  await repository.applyHydratedBodies({ notes: [], cards: [addCardVariant(body.card, { id: randomUUID(), front: "Anders gefragt", back: "Antwort", qualityStatus: "active" })] });
  await pull([], true);
  assert.equal(Object.values(list().pages).flat().find((item) => item.id === entry.id)?.activeVariantCount, 1, "eine vor dem Abgleich geöffnete Karte erneuert die Liste auch");

  await pull([{ table: "cards", entities: [{ ...own, id: "card-neu" }], cursor: 4 }], true);
  assert.deepEqual([list().totalCount, pageSizes()], [52, [["0", 50], ["1", 2]]]);

  const others = list().pages[0].filter((item) => item.id !== entry.id).slice(0, 5);
  await pull([{ table: "cards", entities: others.map((item) => ({ ...item, deletedAt: NOW })), cursor: 5 }], true);
  assert.deepEqual([list().totalCount, pageSizes()], [47, [["0", 47], ["1", 0]]], "keine gelöschte Karte bleibt als Zeile stehen");
  repository.close();
});
