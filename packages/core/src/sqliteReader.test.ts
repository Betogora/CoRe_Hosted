import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { readSqliteDatabase } from "./sqliteReader.ts";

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

test("zufällige Datenbanken liest der Import wie das native SQLite: Seitengrößen, Überlaufseiten, große IDs, Löschungen", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "core-sqlite-"));
  try {
    for (let seed = 1; seed <= 12; seed += 1) {
      const random = createRandom(seed);
      const file = path.join(directory, `${seed}.db`);
      const native = new DatabaseSync(file);
      native.exec(`PRAGMA page_size=${[512, 1024, 4096, 65536][seed % 4]}; CREATE TABLE notes (id integer primary key, flds text, mod integer, sfld, data blob); BEGIN`);
      const insert = native.prepare("INSERT OR IGNORE INTO notes VALUES (?, ?, ?, ?, ?)");
      for (let row = 0; row < 150; row += 1) {
        const id = random.below(2) ? random.below(1e6) : 1.6e12 + random.below(1e9);
        insert.run(id, randomValue(random), randomValue(random), randomValue(random), randomValue(random));
      }
      native.exec("COMMIT");
      if (seed % 3 === 0) native.exec("DELETE FROM notes WHERE id % 5 = 0");
      const expected = native.prepare("SELECT id AS rowid, * FROM notes ORDER BY id").all();
      native.close();
      const actual = readSqliteDatabase(new Uint8Array(readFileSync(file))).readTable("notes");
      assert.deepEqual(actual.map((row: object) => ({ ...row })), expected.map((row) => ({ ...row })), `Startwert ${seed}`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
