import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { rustSourceHash } from "../../../scripts/buildAnkiCollection.ts";
import { decodeAnkiRowBatch, openAnkiCollection } from "./ankiCollection.ts";

const open = (bytes: Uint8Array) => openAnkiCollection(async (file) => {
  // Uneven pieces, as the ZIP reader hands them over.
  for (let offset = 0; offset < bytes.length; offset += 70_001) file.append(bytes.subarray(offset, offset + 70_001));
});

/** The file that native SQLite writes. */
function databaseFile(create: (native: DatabaseSync) => void): Uint8Array {
  const directory = mkdtempSync(path.join(tmpdir(), "core-sqlite-"));
  try {
    const file = path.join(directory, "collection.db");
    const native = new DatabaseSync(file);
    create(native);
    native.close();
    return new Uint8Array(readFileSync(file));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function createRandom(seed: number) {
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  return { next, below: (limit: number) => Math.floor(next() * limit) };
}

function randomValue({ next, below }: ReturnType<typeof createRandom>) {
  switch (below(8)) {
    case 0: return null;
    case 1: return below(2);
    case 2: return below(2 ** 31) * (below(2) ? 1 : -1);
    case 3: return Math.trunc((next() - 0.5) * 2 ** 53);
    case 4: return (next() - 0.5) * 10 ** below(12);
    case 5: return "ä🙂\u001f<b>x</b>".repeat(below(3000));
    case 6: return "";
    default: return Uint8Array.from({ length: below(9000) }, () => below(256));
  }
}

test("das eingecheckte WebAssembly stammt aus den Rust-Quellen daneben", () => {
  const binary = readFileSync(new URL("./ankiCollectionBinary.ts", import.meta.url), "utf8");
  assert.equal(/Rust sources: (\w+)/.exec(binary)?.[1], rustSourceHash(), "Nach einer Änderung unter packages/core/rust `npm run wasm:build` ausführen.");
});

test("zufällige Datenbanken liest der Import wie das native SQLite: Seitengrößen, Überlaufseiten, große IDs, Löschungen", async () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const random = createRandom(seed);
    let expected: object[] = [];
    const bytes = databaseFile((native) => {
      native.exec(`PRAGMA page_size=${[512, 1024, 4096, 65536][seed % 4]}; CREATE TABLE notes (id integer primary key, flds text, mod integer, sfld, data blob); BEGIN`);
      const insert = native.prepare("INSERT OR IGNORE INTO notes VALUES (?, ?, ?, ?, ?)");
      for (let row = 0; row < 150; row += 1) {
        const id = random.below(2) ? random.below(1e6) : 1.6e12 + random.below(1e9);
        insert.run(id, randomValue(random), randomValue(random), randomValue(random), randomValue(random));
      }
      native.exec("COMMIT");
      if (seed % 3 === 0) native.exec("DELETE FROM notes WHERE id % 5 = 0");
      expected = native.prepare("SELECT id AS rowid, * FROM notes ORDER BY id").all();
    });
    const actual = (await open(bytes)).readTable("notes");
    assert.deepEqual(actual, expected.map((row) => ({ ...row })), `Startwert ${seed}`);
  }
});

/** A collection of `notes` notes with two cards each and three answers per card, in no useful order. */
const collectionFile = (notes: number) => databaseFile((native) => {
  native.exec(`PRAGMA page_size=1024;
    CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, usn integer, tags text, flds text, sfld text, csum integer, flags integer, data text);
    CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, mod integer, usn integer, type integer, queue integer, due integer, ivl integer, factor integer, reps integer, lapses integer, left integer, odue integer, odid integer, flags integer, data text);
    CREATE TABLE revlog (id integer primary key, cid integer, usn integer, ease integer, ivl integer, lastIvl integer, factor integer, time integer, type integer); BEGIN`);
  const note = native.prepare("INSERT INTO notes VALUES (?, ?, 1, 2, 0, ' a::b ', ?, '', 0, 0, '')");
  const card = native.prepare("INSERT INTO cards VALUES (?, ?, 1, ?, 0, 0, 2, 2, 5, 6, 2500, 7, 0, 0, 0, 0, 0, '{}')");
  const answer = native.prepare("INSERT INTO revlog VALUES (?, ?, 0, 3, 1, 1, 2500, 900, 1)");
  for (let index = 0; index < notes; index += 1) {
    note.run(index + 1, `g${index}`, `Frage ${index}\u001f${"Antwort ".repeat(index % 300)}`);
    for (const ord of [0, 1]) {
      const id = 1_000_000 + ((index * 2 + ord) * 7919) % (notes * 2 + 1);
      card.run(id, index + 1, ord);
      for (let repetition = 0; repetition < 3; repetition += 1) answer.run(10_000_000 + ((index * 6 + ord * 3 + repetition) * 104_729) % 15_485_863, id);
    }
  }
  native.exec("COMMIT; INSERT INTO notes VALUES (999999, 'ohne Karte', 1, 2, 0, '', 'x', '', 0, 0, '')");
});

test("jede Notiz kommt genau einmal, im selben Stapel wie ihre Karten und deren Bewertungen", async () => {
  const collection = await open(collectionFile(1_300));
  const batches = [...collection.rowBatches()].map(decodeAnkiRowBatch);

  assert.ok(batches.length >= 3 && batches.every(({ notes }) => notes.length <= 500));
  assert.deepEqual(batches.flatMap(({ notes }) => notes.map(({ id }) => id)), Array.from({ length: 1_300 }, (_, index) => index + 1));
  for (const { notes, cards, reviews } of batches) {
    const noteIds = new Set(notes.map(({ id }) => id));
    const cardIds = new Set(cards.map(({ id }) => id));
    assert.equal(cards.length, notes.length * 2);
    assert.ok(cards.every(({ nid }) => noteIds.has(nid)));
    assert.equal(reviews.length, cards.length * 3);
    assert.ok(reviews.every(({ cid }) => cardIds.has(cid)));
  }
  assert.deepEqual(collection.counts(), { notes: 1_301, cards: 2_600, reviews: 7_800 });
});

test("abgeschnittene, zyklische und falsch bemaßte Datenbanken enden mit einer Meldung", async () => {
  const valid = collectionFile(300);
  const changed = (change: (view: DataView) => void) => {
    const copy = valid.slice();
    change(new DataView(copy.buffer));
    return copy;
  };
  const rootPage = Number((await open(valid)).readTable("notes").length && 2);
  const pageStart = (rootPage - 1) * 1024;
  const read = async (bytes: Uint8Array) => {
    for (const _batch of (await open(bytes)).rowBatches());
  };

  await assert.rejects(read(new Uint8Array(40)), /abgeschnitten/);
  await assert.rejects(read(new Uint8Array(2048)), /keine gültige SQLite-Datenbank/);
  await assert.rejects(read(valid.slice(0, valid.length - 10)), /Dateigröße passt nicht zur Seitengröße/);
  await assert.rejects(read(valid.slice(0, 30 * 1024)), /Seitenreferenz \d+ ist ungültig/);
  await assert.rejects(read(changed((view) => view.setUint16(16, 1000))), /Seitengröße ist ungültig/);
  // The right child of the notes' root page is the root page itself.
  await assert.rejects(read(changed((view) => view.setUint32(pageStart + 8, rootPage))), /zyklische Seitenreferenz/);
  await assert.rejects(read(changed((view) => view.setUint16(pageStart + 12, 0xffff))), /Zelloffset ist ungültig/);
});

test("zufällig beschädigte Datenbanken liefern Zeilen oder eine Meldung, aber stürzen nie ab", async () => {
  const valid = collectionFile(60);
  const random = createRandom(20_261_225);
  for (let round = 0; round < 400; round += 1) {
    const bytes = valid.slice(0, random.below(10) ? undefined : 1024 * random.below(valid.length / 1024));
    for (let change = random.below(12); change >= 0 && bytes.length; change -= 1) bytes[random.below(4) ? random.below(bytes.length) : random.below(200) % bytes.length] = random.below(256);
    try {
      const collection = await open(bytes);
      for (const table of ["notes", "cards", "revlog"]) collection.readTable(table);
      for (const batch of collection.rowBatches()) decodeAnkiRowBatch(batch);
    } catch (error) {
      // A crash of the module would arrive as a lack of memory.
      assert.match((error as Error).message, /SQLite|Collection|Anki-Format/, `Runde ${round}`);
    }
  }
});
