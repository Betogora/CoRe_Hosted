import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { createApkgImportPreview } from "./apkgImport.ts";
import { planNoteContentChange } from "#core/coreModel.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createIndexedDbCoreRepository } from "./indexedDbCoreRepository.ts";

type Listener = ((event: { data: unknown }) => void) | null;
const STUBBED_GLOBALS = ["onmessage", "postMessage", "close", "indexedDB", "IDBKeyRange", "Worker"] as const;
const workerScope = globalThis as unknown as { onmessage: Listener };

/** Runs the real worker module in this thread; messages are cloned as between threads. */
class LoopbackWorker {
  static current: LoopbackWorker | null = null;
  onmessage: Listener = null;
  onerror: (() => void) | null = null;
  terminated = false;
  constructor() { LoopbackWorker.current = this; }
  postMessage(request: { type: string }) {
    const data = request.type === "parse" ? request : structuredClone(request);
    setTimeout(() => workerScope.onmessage?.({ data }));
  }
  terminate() { this.terminated = true; }
}

/** Test files share a process: the worker scope exists only while `run` runs. */
async function withWorkerScope(run: () => Promise<void>) {
  const savedGlobals = STUBBED_GLOBALS.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, {
    IDBKeyRange,
    indexedDB,
    Worker: LoopbackWorker,
    close() {},
    postMessage(message: unknown, transfer: Transferable[] = []) {
      const data = structuredClone(message, { transfer });
      const worker = LoopbackWorker.current!;
      setTimeout(() => { if (!worker.terminated) worker.onmessage?.({ data }); });
    },
  });
  try {
    await import("./apkgImportWorker.ts");
    await run();
  } finally {
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

function openReplica(userId: string) {
  const initialState = {
    version: 6,
    profile: {
      userId,
      timezone: "Europe/Berlin",
      schedulerPreferences: { settingsVersion: 2, dayStartHour: 0 },
      uiPreferences: { syncIntervalMinutes: 5, flagNames: ["", "", "", "", "", "", ""], savedSearches: [] },
    },
    decks: [],
    notes: [],
    updatedAt: "2026-11-01T00:00:00.000Z",
  } as unknown as WorkspaceState;
  return createIndexedDbCoreRepository({ userId, initialState, indexedDb: indexedDB as unknown as IDBFactory });
}

test("der Import-Worker schreibt Paket, Suchtexte und Outbox selbst ins Replikat; ein Reimport behält lokale Bearbeitungen", () => withWorkerScope(async () => {
  const userId = randomUUID();
  const file = new File([await readFile(new URL("../../../fixtures/apkg/world-capitals.apkg", import.meta.url))], "world-capitals.apkg");
  const repository = await openReplica(userId);

  const first = await repository.commitImportGraph((await createApkgImportPreview(file)).commitGraph, { deckSettings: {} });

  assert.equal(LoopbackWorker.current?.terminated, true);
  assert.equal(first.scope.cardIds.length, 245);
  assert.deepEqual(first.decks.map((deck) => deck.id).sort(), first.scope.deckIds);
  assert.deepEqual(repository.getShellState().decks.map((deck) => deck.id).sort(), first.scope.deckIds, "die Shell kennt die Stapel des Workers");
  assert.equal((await repository.listCardPage(first.scope.deckIds, { page: 0, pageSize: 500 })).totalCount, 245);
  assert.equal((await repository.listCardPage(first.scope.deckIds, { query: "Hauptstadt der Schweiz", pageSize: 10 })).totalCount, 1, "der Suchtext des Workers ist durchsuchbar");
  const pending = repository.outbox.listPending();
  assert.ok(pending.length >= 245);
  repository.close();

  const reopened = await openReplica(userId);
  assert.deepEqual(reopened.outbox.listPending(), pending, "der Worker schreibt genau die Mutationen, die der Hauptthread vorgemerkt hat");

  const graph = (await reopened.loadNoteGraph(first.scope.noteIds[0]))!;
  const plan = planNoteContentChange(graph, {
    ...graph.note.content,
    fields: graph.note.content.fields.map((field, index) => index === 0 ? { ...field, html: "Lokal bearbeitet" } : field),
  });
  await reopened.saveNoteGraphs([{ previous: graph, next: { note: plan.note, cards: [...plan.keptCards, ...plan.newCards] } }]);

  const second = await reopened.commitImportGraph((await createApkgImportPreview(file)).commitGraph, { deckSettings: {} });

  assert.equal(second.keptLocalEdits, 1);
  assert.equal((await reopened.loadNoteGraph(graph.note.id))?.note.content.fields[0].html, "Lokal bearbeitet");
  assert.equal((await reopened.listCardPage(first.scope.deckIds, { page: 0, pageSize: 500 })).totalCount, 245, "ein Reimport legt keine Karte doppelt an");
  reopened.close();
}));
