import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { MessageChannel } from "node:worker_threads";
import { createApkgImportPreview } from "./apkgImport.ts";
import { APKG_WORKER_PROTOCOL_VERSION, APKG_WORKER_VERSION_MESSAGE } from "./apkgImportWorkerProtocol.ts";
import { zstdCompressSync } from "node:zlib";
import { createImportGraphChunks, createImportMediaGroups, encodeTranslationPart } from "#core/apkgImportGraph.ts";
import { ANKI_PACKAGE_MAX_BYTES, attachPackageHead, decodeAnkiPackageRows, detachPackageHead, openAnkiPackage } from "#core/apkgImportInternal.ts";
import { createPackageTranslator, importIds } from "#core/apkgNoteTranslation.ts";
import { noteText } from "#data/replica/replicaRows.ts";
import { readZipArchive } from "#core/zipReader.ts";
import { createZipWriter } from "#core/zipWriter.ts";
import { translateFile } from "./apkgTranslation.ts";
import { readImportGraph, serveImportGraph } from "#data/replica/importGraphPort.ts";
import type { ImportGraph, ImportGraphPort, ImportMediaFile } from "#data/workspaceRepository.ts";

type Items<Stream> = Stream extends AsyncIterable<infer Item> ? Item : never;
type ImportChunk = Items<ReturnType<typeof createImportGraphChunks>>;

async function fixtureFile(path: string): Promise<File> {
  const bytes = await readFile(new URL(`../../../fixtures/apkg/${path}`, import.meta.url));
  return new File([bytes], path.split("/").at(-1)!);
}

/** The chunks a commit of this package writes, in their order. */
async function collectChunks(file: File): Promise<ImportChunk[]> {
  const chunks: ImportChunk[] = [];
  for await (const chunk of createImportGraphChunks(await translateFile(file, () => {}))) chunks.push(chunk);
  return chunks;
}

function chunksOf<K extends ImportChunk["kind"]>(chunks: ImportChunk[], kind: K) {
  return chunks.filter((chunk): chunk is Extract<ImportChunk, { kind: K }> => chunk.kind === kind);
}

const VALID_DESCRIPTOR = {
  rootDeckName: "Worker",
  ankiDeckIds: ["1"],
  report: { errors: [], warnings: [] },
  samples: [],
  sampleMedia: [],
  counts: { deckCount: 1, noteCount: 1, cardCount: 1, reviewEventCount: 0, mediaCount: 0, ankiGuids: ["guid-1"] },
};

type WorkerRequest = { type: string; requestId: string; version: number; port?: MessagePort; error?: string | null };
type WorkerScript = (worker: FakeWorker, request: WorkerRequest) => void;

class FakeWorker {
  static script: WorkerScript = () => undefined;
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  requests: WorkerRequest[] = [];
  terminated = false;
  constructor() { FakeWorker.instances.push(this); }
  postMessage(request: WorkerRequest) {
    this.requests.push(request);
    queueMicrotask(() => FakeWorker.script(this, request));
  }
  reply(data: object) { this.onmessage?.({ data: { version: APKG_WORKER_PROTOCOL_VERSION, ...data } }); }
  terminate() { this.terminated = true; }
}

async function withFakeWorker(script: WorkerScript, run: () => Promise<void>) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  FakeWorker.script = script;
  FakeWorker.instances = [];
  Object.defineProperty(globalThis, "Worker", { configurable: true, value: FakeWorker });
  try {
    await run();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "Worker", descriptor);
    else Reflect.deleteProperty(globalThis, "Worker");
  }
}

const workerFile = () => new File([new Uint8Array(1)], "worker.apkg");

const MEDIA = { name: "bild.png", sha1: "0".repeat(40), size: 1, mimeType: "image/png", bytes: new Uint8Array([1]) };

/** Parses, then answers every later request with `script`. */
const servingScript = (script: WorkerScript): WorkerScript => (worker, request) => (
  request.type === "parse" ? worker.reply({ type: "result", requestId: request.requestId, result: VALID_DESCRIPTOR }) : script(worker, request)
);

/** Serves the graph as the database's thread would read it. */
function serve(graph: ImportGraph, saveMedia: (files: ImportMediaFile[]) => Promise<void> = async () => {}) {
  const { port1, port2 } = new MessageChannel();
  const reader = readImportGraph(port1 as unknown as ImportGraphPort);
  const serving = graph.serve(port2 as unknown as ImportGraphPort, saveMedia);
  serving.catch(() => undefined);
  return { reader, serving, close: () => port1.close() };
}

test("die World-Capitals-APKG ergibt eine Vorschau mit Bericht, Beispielen und Commitgraph", async () => {
  const file = await fixtureFile("world-capitals.apkg");
  const steps: string[] = [];
  const preview = await createApkgImportPreview(file, { onStep: (step) => steps.push(step) });

  assert.deepEqual(steps, ["validate", "collection", "cards", "translate"]);
  assert.equal(preview.fileName, "world-capitals.apkg");
  assert.equal(preview.fileSize, file.size);
  assert.equal(preview.rootDeckName, "Welt-Hauptstädte");
  assert.deepEqual(preview.report.detected, { decks: 8, notes: 245, cards: 245, reviewEvents: 0 });
  assert.deepEqual(preview.report.imported, { decks: 8, notes: 245, cards: 245, mediaFiles: 0, reviewEvents: 0 });
  assert.deepEqual(preview.report.notetypes.map((report) => [report.name, report.notes, report.cards]), [["Basic", 245, 245]]);
  assert.deepEqual(preview.report.errors, []);
  assert.equal(preview.samples.length, 5);
  assert.equal(new Set(preview.samples.map((sample) => sample.note.id)).size, 5);
  for (const { note, card, noteTypeSource } of preview.samples) {
    assert.equal(card.noteId, note.id);
    assert.equal(note.source, "anki-apkg");
    assert.equal(noteTypeSource?.name, "Basic");
  }
  assert.deepEqual(preview.sampleMedia, []);
  const { deckCount, noteCount, cardCount, reviewEventCount, mediaCount, ankiGuids } = preview.commitGraph;
  assert.deepEqual({ deckCount, noteCount, cardCount, reviewEventCount, mediaCount }, { deckCount: 8, noteCount: 245, cardCount: 245, reviewEventCount: 0, mediaCount: 0 });
  assert.equal(new Set(ankiGuids).size, 245);
});

test("der Commitgraph streamt Stapel, Notiztypen und Inhalte mit ihren Quellen und Karten", async () => {
  const chunks = await collectChunks(await fixtureFile("world-capitals.apkg"));

  assert.deepEqual(chunks.map((chunk) => chunk.kind), ["decks", "note-type-sources", "notes"]);
  const [{ decks }] = chunksOf(chunks, "decks");
  const [{ values: sources }] = chunksOf(chunks, "note-type-sources");
  const notes = chunksOf(chunks, "notes").flatMap((chunk) => chunk.notes);
  const noteSources = chunksOf(chunks, "notes").flatMap((chunk) => chunk.noteSources);
  const cards = chunksOf(chunks, "notes").flatMap((chunk) => chunk.cards);
  const deckIds = new Set(decks.map((deck) => deck.id));
  const noteIds = new Set(notes.map((note) => note.id));

  assert.equal(decks.length, 8);
  assert.equal(decks.filter((deck) => deck.parentDeckId === null).length, 1);
  assert.deepEqual(sources.map((source) => source.name), ["Basic"]);
  assert.equal(notes.length, 245);
  assert.deepEqual(noteSources.map((source) => source.noteId), notes.map((note) => note.id));
  assert.ok(noteSources.every((source) => source.noteTypeSourceId === sources[0].id && source.fields.length > 0));
  assert.ok(notes.every((note) => note.noteTypeSourceId === sources[0].id && note.importedContentRevision === note.contentRevision));
  assert.equal(cards.length, 245);
  assert.ok(cards.every((card) => noteIds.has(card.noteId) && deckIds.has(card.deckId) && card.ankiCardId !== null && card.variants.length === 0));
  assert.equal(new Set(cards.map((card) => card.ankiCardId)).size, 245);
});

test("Stapelhierarchien bleiben mit direkten Eltern und vollständigen Pfaden erhalten", async () => {
  const preview = await createApkgImportPreview(await fixtureFile("matrix/standard-latest.apkg"));
  const chunks = await collectChunks(await fixtureFile("matrix/standard-latest.apkg"));
  const [{ decks }] = chunksOf(chunks, "decks");
  const byId = new Map(decks.map((deck) => [deck.id, deck]));

  assert.equal(decks.length, preview.commitGraph.deckCount);
  assert.ok(decks.some((deck) => deck.hierarchyPath.length > 2));
  for (const deck of decks) {
    assert.equal(deck.name, deck.hierarchyPath.at(-1));
    if (deck.parentDeckId === null) {
      assert.equal(deck.hierarchyPath.length, 1);
      continue;
    }
    assert.deepEqual(byId.get(deck.parentDeckId)?.hierarchyPath, deck.hierarchyPath.slice(0, -1));
  }
});

test("jede echte Anki-Karte bleibt eine eigene Karte desselben Inhalts", async () => {
  const chunks = await collectChunks(await fixtureFile("matrix/standard-latest.apkg"));
  const notes = chunksOf(chunks, "notes").flatMap((chunk) => chunk.notes);
  const cards = chunksOf(chunks, "notes").flatMap((chunk) => chunk.cards);
  const reversedSource = chunksOf(chunks, "note-type-sources")[0].values.find((source) => source.name === "Basic (and reversed card)")!;
  const reversedNote = notes.find((note) => note.noteTypeSourceId === reversedSource.id)!;
  const reversedCards = cards.filter((card) => card.noteId === reversedNote.id);

  assert.deepEqual(reversedCards.map((card) => card.promptKey), ["forward", "reverse"]);
  assert.notEqual(reversedCards[0].ankiCardId, reversedCards[1].ankiCardId);
  assert.notEqual(reversedCards[0].study, reversedCards[1].study);
  assert.ok(cards.some((card) => card.promptKey === "cloze:2"));
  assert.equal(cards.length, 16);
});

test("der KI-Varianten-Stapel trägt je Kartenart drei Karten in einem eigenen Unterstapel", async () => {
  const chunks = await collectChunks(await fixtureFile("ai-variant-card-kinds.apkg"));
  const [{ decks }] = chunksOf(chunks, "decks");
  const notes = new Map(chunksOf(chunks, "notes").flatMap((chunk) => chunk.notes).map((note) => [note.id, note]));
  const cardKinds: Record<string, string[]> = {};
  for (const card of chunksOf(chunks, "notes").flatMap((chunk) => chunk.cards)) {
    const deck = decks.find((candidate) => candidate.id === card.deckId)!.name;
    const { interaction } = notes.get(card.noteId)!.content;
    const kind = interaction.kind === "choice" ? interaction.mode
      : interaction.kind === "reveal" && interaction.prompts[0].typeInFieldId ? "type-in" : interaction.kind;
    (cardKinds[deck] ??= []).push(kind);
  }

  assert.deepEqual(cardKinds, {
    "1 Frage–Antwort": ["reveal", "reveal", "reveal"],
    "2 Eintippen": ["type-in", "type-in", "type-in"],
    "3 Lückentext": ["cloze", "cloze", "cloze"],
    "4 Single Choice": ["single", "single", "single"],
    "5 Multiple Choice": ["multiple", "multiple", "multiple"],
    "6 Kprim": ["kprim", "kprim", "kprim"],
  });
});

test("Lernstände und Wiederholungen werden übernommen und als eigener Abschnitt gestreamt", async () => {
  const preview = await createApkgImportPreview(await fixtureFile("matrix/learning-latest.apkg"));
  const chunks = await collectChunks(await fixtureFile("matrix/learning-latest.apkg"));
  const cards = chunksOf(chunks, "notes").flatMap((chunk) => chunk.cards);
  const reviews = chunksOf(chunks, "reviews").flatMap((chunk) => chunk.values);
  const cardIds = new Set(cards.map((card) => card.id));

  assert.deepEqual(chunks.map((chunk) => chunk.kind), ["decks", "note-type-sources", "notes", "reviews"]);
  assert.deepEqual(preview.report.notetypes[0].study, { "fsrs-memory-state": 1, "revlog-replay": 5, "classic-state": 0, new: 2 });
  assert.equal(preview.commitGraph.reviewEventCount, 10);
  assert.equal(reviews.length, 10);
  assert.ok(reviews.every((review) => cardIds.has(review.cardId)));
  assert.equal(cards.filter((card) => card.study.state !== "new").length, 6);
});

test("Medien werden mit geprüfter SHA-1 gestreamt; fehlende Medien stehen im Bericht", async () => {
  const preview = await createApkgImportPreview(await fixtureFile("matrix/media-latest.apkg"));
  const chunks = await collectChunks(await fixtureFile("matrix/media-latest.apkg"));
  const media: ImportMediaFile[] = [];
  for await (const files of createImportMediaGroups((await translateFile(await fixtureFile("matrix/media-latest.apkg"), () => {})).mediaFiles)) media.push(...files);
  const notes = chunksOf(chunks, "notes").flatMap((chunk) => chunk.notes);

  assert.deepEqual(chunks.map((chunk) => chunk.kind), ["decks", "note-type-sources", "notes"]);
  assert.deepEqual(media.map((file) => file.name).sort(), ["a&b.png", "mit leerzeichen.png", "Ä-Bild.png"].sort());
  for (const file of media) {
    assert.equal(createHash("sha1").update(file.bytes).digest("hex"), file.sha1, file.name);
    assert.equal(file.size, file.bytes.length);
    assert.equal(file.mimeType, "image/png");
  }
  const referenced = new Set(notes.flatMap((note) => Object.values(note.media)));
  assert.ok(media.every((file) => referenced.has(file.sha1)));
  assert.deepEqual(preview.report.missingMedia, ["fehlt.png"]);
  assert.equal(preview.report.missingMedia.length, 1);
  assert.deepEqual(preview.report.warnings, []);
  assert.equal(preview.commitGraph.mediaCount, 3);
  assert.ok(preview.sampleMedia.length > 0);
  for (const file of preview.sampleMedia) assert.equal(createHash("sha1").update(file.bytes).digest("hex"), file.sha1);
});

test("eine beschädigte Mediendatei bricht den Commit nach den Inhalten mit ihrem Namen ab", async () => {
  const damaged = {
    chunks: [{ kind: "decks" as const, decks: [] }, { kind: "note-type-sources" as const, values: [] }],
    media: createImportMediaGroups([{ name: "bild.png", entryName: "0", sha1: "0".repeat(40), size: 1, mimeType: "image/png", readBytes: async () => new Uint8Array([1]) }]),
  };
  const kinds: string[] = [];

  const { port1, port2 } = new MessageChannel();
  const reader = readImportGraph(port1 as unknown as ImportGraphPort);
  void serveImportGraph(port2 as unknown as ImportGraphPort, damaged, async () => {});

  await assert.rejects(async () => {
    for await (const chunk of reader.chunks) kinds.push(chunk.kind);
  }, { message: "Die Mediendatei „bild.png“ ist beschädigt." });
  assert.deepEqual(kinds, ["decks", "note-type-sources"]);
});

test("nicht speicherbare Medien beenden den Import erst nach dem letzten Notizblock", async () => {
  const notes = { kind: "notes" as const, notes: [], cards: [], noteSources: [] };
  const { port1, port2 } = new MessageChannel();
  const reader = readImportGraph(port1 as unknown as ImportGraphPort);
  void serveImportGraph(port2 as unknown as ImportGraphPort, { chunks: Array(6).fill(notes), media: [[], []] }, async () => { throw new Error("Speicher voll."); });

  let received = 0;
  await assert.rejects(async () => {
    for await (const _ of reader.chunks) received += 1;
  }, { message: "Speicher voll." });
  assert.equal(received, 6);
});

test("die gepackten Teile eines großen Pakets, auch aus einem anderen Thread, enthalten dasselbe wie ungepackte", async () => {
  const file = await fixtureFile("matrix/learning-latest.apkg");
  const { head, rowBatches } = await openAnkiPackage(file);
  const threadHead = attachPackageHead(structuredClone(detachPackageHead(head)), file);
  const [batch] = rowBatches();
  const part = await createPackageTranslator(threadHead, { importedAt: "2026-01-01T00:00:00.000Z", idOf: importIds("seed") })(decodeAnkiPackageRows(batch, threadHead));
  assert.ok(part.notes.length > 1 && part.reviewEvents.length > 1);
  const chunksOfPart = async (deflated: boolean) => {
    const encoded = structuredClone(await encodeTranslationPart(part, noteText, deflated));
    assert.equal(encoded.noteChunks[0] instanceof Uint8Array, deflated);
    const chunks: ImportChunk[] = [];
    for await (const chunk of createImportGraphChunks({ decks: [], noteTypeSources: [], parts: [encoded] })) chunks.push(chunk);
    return JSON.parse(JSON.stringify(chunks));
  };
  assert.deepEqual(await chunksOfPart(true), await chunksOfPart(false));
});

test("Pakete ohne importierbare Inhalte und kaputte Archive werden sichtbar abgelehnt", async () => {
  await assert.rejects(createApkgImportPreview(await fixtureFile("matrix/empty-latest.apkg")), { message: "Keine passenden Karten. Prüfe das Anki-Paket." });
  await assert.rejects(createApkgImportPreview(await fixtureFile("matrix/broken.apkg")), { message: "Die Anki-Datei ist beschädigt. Exportiere sie in Anki noch einmal. (Die APKG-Datei enthält kein gültiges ZIP-Verzeichnis)" });
  await assert.rejects(createApkgImportPreview(new File([], "stapel.zip")), /nur Anki-Pakete \(\.apkg, \.colpkg\)/);
});

test("beschädigte Datenbanken im Paket enden mit ihrer Ursache", async () => {
  const collection = await (await readZipArchive(await fixtureFile("world-capitals.apkg"))).getEntry("collection.anki2")!.readBytes();
  const preview = async (name: string, bytes: Uint8Array<ArrayBuffer>, patch?: (archive: Uint8Array<ArrayBuffer>) => void) => {
    const writer = createZipWriter();
    await writer.add(name, new Blob([bytes]), { compress: true });
    // Newer packages keep a readable stub beside the real collection, which must not take its place.
    if (name !== "collection.anki2") await writer.add("collection.anki2", new Blob([collection]));
    const archive = new Uint8Array(await writer.finish().arrayBuffer());
    patch?.(archive);
    return createApkgImportPreview(new File([archive], "stapel.apkg"));
  };
  const zstd = new Uint8Array(zstdCompressSync(collection));

  assert.equal((await preview("collection.anki21b", zstd)).commitGraph.noteCount, 245);
  await assert.rejects(preview("collection.anki2", collection.slice(0, collection.length / 2)), /Anki-Collection|SQLite|XX/);
  await assert.rejects(preview("collection.anki21b", zstd.slice(0, zstd.length / 2)), { message: "Die Anki-Datei ist beschädigt. Exportiere sie in Anki noch einmal. (Die Zstandard-Daten sind beschädigt)" });
  await assert.rejects(preview("collection.anki2", collection, (archive) => archive.fill(0xff, 200, 300)), { message: 'Die Anki-Datei ist beschädigt. Exportiere sie in Anki noch einmal. (ZIP-Eintrag "collection.anki2" ist beschädigt)' });
  // The declared size stands in the local header and again in the directory.
  await assert.rejects(preview("collection.anki2", collection, (archive) => {
    const view = new DataView(archive.buffer);
    view.setUint32(22, 1000, true);
    view.setUint32(view.getUint32(archive.length - 6, true) + 24, 1000, true);
  }), { message: 'Die Anki-Datei ist beschädigt. Exportiere sie in Anki noch einmal. (ZIP-Eintrag "collection.anki2" wurde mit unerwarteter Größe entpackt)' });
});

test("ohne Worker verweigert ein Browser den APKG-Import", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  try {
    await assert.rejects(createApkgImportPreview(await fixtureFile("world-capitals.apkg")), { message: "Der Import wurde unerwartet beendet. Lade die Seite neu und versuche es erneut." });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("ein zu großes Paket wird vor Worker und Lesen mit derselben Meldung abgelehnt, auch in einem Browser ohne Worker", async () => {
  const unread = () => assert.fail("Die Datei wurde gelesen.");
  const oversized = { name: "gross.apkg", size: ANKI_PACKAGE_MAX_BYTES + 1, arrayBuffer: unread, slice: unread, stream: unread } as unknown as File;
  const tooLarge = { message: "Die Datei ist zu groß (höchstens 2 GB). Exportiere in Anki einzelne Stapel." };
  await withFakeWorker(() => undefined, async () => {
    await assert.rejects(createApkgImportPreview(oversized), tooLarge);
    assert.equal(FakeWorker.instances.length, 0);
  });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
  try {
    await assert.rejects(createApkgImportPreview(oversized), tooLarge);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("APKG-Workerfehler beenden Vorschau und Commit sichtbar statt den Import hängen zu lassen", async () => {
  let phase: "parse" | "serve" = "parse";
  await withFakeWorker((worker, request) => {
    if (request.type === "serve" || phase === "parse") {
      worker.onerror?.();
      return;
    }
    worker.reply({ type: "result", requestId: request.requestId, result: VALID_DESCRIPTOR });
  }, async () => {
    await assert.rejects(createApkgImportPreview(workerFile()), { message: "Der Import wurde unerwartet beendet. Lade die Seite neu und versuche es erneut." });
    assert.equal(FakeWorker.instances[0].terminated, true);

    phase = "serve";
    const preview = await createApkgImportPreview(workerFile());
    const worker = FakeWorker.instances[1];
    assert.equal(worker.terminated, false);
    const { serving, close } = serve(preview.commitGraph);
    await assert.rejects(serving, { message: "Der Import wurde unerwartet beendet. Lade die Seite neu und versuche es erneut." });
    assert.equal(worker.terminated, true);
    close();
  });
});

test("Parserfehler und Berichtsfehler des Workers bleiben sichtbar", async () => {
  await withFakeWorker((worker, request) => {
    worker.reply({ type: "progress", requestId: request.requestId, step: "validate" });
    worker.reply({ type: "error", requestId: request.requestId, message: "Die APKG-Datei enthält kein gültiges ZIP-Verzeichnis." });
  }, async () => {
    const steps: string[] = [];
    await assert.rejects(createApkgImportPreview(workerFile(), { onStep: (step) => steps.push(step) }), { message: "Die APKG-Datei enthält kein gültiges ZIP-Verzeichnis." });
    assert.deepEqual(steps, ["validate"]);
    assert.equal(FakeWorker.instances[0].terminated, true);
  });

  await withFakeWorker((worker, request) => {
    worker.reply({ type: "result", requestId: request.requestId, result: { ...VALID_DESCRIPTOR, report: { errors: ["Keine passenden Karten. Prüfe das Anki-Paket."], warnings: [] } } });
  }, async () => {
    await assert.rejects(createApkgImportPreview(workerFile()), { message: "Keine passenden Karten. Prüfe das Anki-Paket." });
    assert.equal(FakeWorker.instances[0].terminated, true);
  });

  await withFakeWorker((worker) => {
    worker.reply({ type: "result", requestId: "fremd", result: VALID_DESCRIPTOR });
  }, async () => {
    await assert.rejects(createApkgImportPreview(workerFile()), { message: "Der Import wurde unerwartet beendet. Lade die Seite neu und versuche es erneut." });
  });
});

test("der Worker reicht die Inhalte über den Port weiter und wartet auf jede gespeicherte Mediendatei", async () => {
  await withFakeWorker(servingScript((worker, request) => {
    if (request.type === "serve") worker.reply({ type: "media", requestId: request.requestId, files: [MEDIA] });
    else worker.reply({ type: "served", requestId: request.requestId });
  }), async () => {
    const preview = await createApkgImportPreview(workerFile());
    const worker = FakeWorker.instances[0];
    assert.equal(preview.rootDeckName, "Worker");
    assert.equal(preview.fileName, "worker.apkg");
    assert.deepEqual(preview.commitGraph.ankiGuids, ["guid-1"]);
    assert.equal(preview.commitGraph.cardCount, 1);

    const saved: string[] = [];
    const { serving, close } = serve(preview.commitGraph, async (files) => {
      await new Promise((resolve) => setTimeout(resolve));
      assert.equal(worker.requests.length, 2, "der Worker wartet, bis die Datei gespeichert ist");
      saved.push(...files.map((file) => file.name));
    });
    await serving;

    assert.deepEqual(saved, ["bild.png"]);
    assert.deepEqual(worker.requests.map((item) => item.type), ["parse", "serve", "media-saved"]);
    assert.ok(worker.requests.every((item) => item.version === APKG_WORKER_PROTOCOL_VERSION));
    assert.equal(worker.terminated, true);
    close();
  });
});

test("eine nicht speicherbare Mediendatei meldet der Main Thread dem Worker, statt ihn vor den übrigen Karten zu beenden", async () => {
  await withFakeWorker(servingScript((worker, request) => {
    if (request.type === "serve") worker.reply({ type: "media", requestId: request.requestId, files: [MEDIA] });
    else {
      assert.equal(worker.terminated, false);
      assert.equal(request.error, "Speicher voll.");
      worker.reply({ type: "served", requestId: request.requestId });
    }
  }), async () => {
    const preview = await createApkgImportPreview(workerFile());
    const { serving, close } = serve(preview.commitGraph, async () => { throw new Error("Speicher voll."); });
    await serving;
    assert.equal(FakeWorker.instances[0].requests.at(-1)!.type, "media-saved");
    close();
  });
});

test("ein Abbruch während des Commits endet als AbortError", async () => {
  await withFakeWorker(servingScript(() => undefined), async () => {
    const preview = await createApkgImportPreview(workerFile());
    const { serving, close } = serve(preview.commitGraph);
    preview.commitGraph.dispose();
    await assert.rejects(serving, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
    assert.equal(FakeWorker.instances[0].terminated, true);
    close();
  });
});

test("ein Worker einer anderen App-Version wird sichtbar abgelehnt", async () => {
  await withFakeWorker((worker, request) => {
    worker.reply({ type: "result", requestId: request.requestId, result: VALID_DESCRIPTOR, version: APKG_WORKER_PROTOCOL_VERSION + 1 });
  }, async () => {
    await assert.rejects(createApkgImportPreview(workerFile()), { message: APKG_WORKER_VERSION_MESSAGE });
    assert.equal(FakeWorker.instances[0].terminated, true);
  });

  await withFakeWorker(servingScript((worker, request) => {
    worker.onmessage?.({ data: { type: "served", requestId: request.requestId } });
  }), async () => {
    const preview = await createApkgImportPreview(workerFile());
    const { serving, close } = serve(preview.commitGraph);
    await assert.rejects(serving, { message: APKG_WORKER_VERSION_MESSAGE });
    close();
  });
});

test("ein Abbruch beendet die Worker-Analyse als AbortError", async () => {
  await withFakeWorker(() => undefined, async () => {
    const controller = new AbortController();
    const pending = createApkgImportPreview(workerFile(), { signal: controller.signal });
    controller.abort();

    await assert.rejects(pending, (error: unknown) => error instanceof DOMException && error.name === "AbortError" && error.message === "APKG-Import wurde abgebrochen.");
    assert.equal(FakeWorker.instances[0].terminated, true);
  });
});
