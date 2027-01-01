import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createCoreDeck } from "#core/coreModel.ts";
import { createCreationWorkflow, createImportCloudSyncTask, type CommitImport } from "./creationWorkflow.ts";
import { importWithDefaults } from "./onboardingImport.ts";

const packageFile = async () => new File([await readFile(new URL("../../../fixtures/apkg/world-capitals.apkg", import.meta.url))], "world-capitals.apkg");
const rootDeck = createCoreDeck({ id: "deck-root", name: "Welt-Hauptstädte", source: "anki-apkg" });

function workflowWith(commitImport: CommitImport) {
  const committed: Parameters<CommitImport>[1][] = [];
  return { committed, workflow: createCreationWorkflow({ commitImport: async (graph, options) => { committed.push(options); return commitImport(graph, options); } }) };
}

const stored: CommitImport = async () => ({
  decks: [rootDeck], rootDeck, rootDeckIds: [rootDeck.id], createdCount: 245, keptLocalEdits: 0, olderInPackage: 0, missingInPackage: 0,
  cloudTask: createImportCloudSyncTask(async () => ({ status: "cloud-ready", message: "Synchronisiert." })),
});

test("der Import im Onboarding übernimmt mit den Vorgaben, der Balken läuft nie zurück", async () => {
  const { committed, workflow } = workflowWith(stored);
  const progress: [number, boolean][] = [];
  const imported = await importWithDefaults(workflow, await packageFile(), { signal: new AbortController().signal, onProgress: (percent, committing) => progress.push([percent, committing]) });

  assert.ok(imported && "deck" in imported);
  assert.deepEqual([imported.deck, imported.cards, imported.notices], [rootDeck, 245, []]);
  assert.deepEqual(committed.map(({ coreMode }) => coreMode), [{ value: "on", chosen: false }]);
  assert.deepEqual(progress.map(([percent]) => percent), progress.map(([percent]) => percent).sort((a, b) => a - b));
  assert.deepEqual([progress[0], progress.at(-1)], [[2, false], [100, true]]);
});

test("Abbrechen während des Lesens übernimmt nichts", async () => {
  const { committed, workflow } = workflowWith(stored);
  const abort = new AbortController();
  assert.equal(await importWithDefaults(workflow, await packageFile(), { signal: abort.signal, onProgress: () => abort.abort() }), null);
  assert.equal(committed.length, 0);
});

test("eine kaputte Datei und eine gescheiterte Übernahme nennen den Grund", async () => {
  const options = { signal: new AbortController().signal, onProgress: () => undefined };
  const broken = await importWithDefaults(workflowWith(stored).workflow, new File([new Uint8Array(12)], "kaputt.apkg"), options);
  assert.match(broken && "message" in broken && broken.message || "", /^Die Anki-Datei ist beschädigt/);
  const full = workflowWith(async () => { throw new Error("Der Speicher ist voll."); });
  assert.deepEqual(await importWithDefaults(full.workflow, await packageFile(), options), { message: "Der Speicher ist voll." });
});
