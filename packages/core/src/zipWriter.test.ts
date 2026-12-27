import assert from "node:assert/strict";
import test from "node:test";
import { readZipArchive } from "./zipReader.ts";
import { createZipWriter } from "./zipWriter.ts";

const text = async (archive: Awaited<ReturnType<typeof readZipArchive>>, name: string) => new TextDecoder().decode(await archive.getEntry(name)!.readBytes());

test("files written side by side, compressed or not, are read back under their names", async () => {
  const zip = createZipWriter(), long = "Karte ".repeat(50_000);
  await Promise.all([
    zip.add("Daten/Übersicht.json", new Blob([long]), { compress: true }),
    zip.add("Medien/größe.txt", new Blob(["Bild"])),
    zip.add("Medien/leer.txt", new Blob([])),
  ]);
  const file = zip.finish(), archive = await readZipArchive(file);
  assert.ok(file.size < long.length / 10);
  assert.deepEqual([await text(archive, "Daten/Übersicht.json") === long, await text(archive, "Medien/größe.txt"), await text(archive, "Medien/leer.txt")], [true, "Bild", ""]);
});

test("more files than the classic directory counts use the ZIP64 one", async () => {
  const zip = createZipWriter(), content = new Blob(["x"]);
  await Promise.all(Array.from({ length: 65_536 }, (_, index) => zip.add(`${index}.txt`, content)));
  const archive = await readZipArchive(zip.finish());
  assert.equal(archive.listEntries().length, 65_536);
  assert.equal(await text(archive, "65535.txt"), "x");
});

test("few entries are unpacked at the same time, however small their compressed size", async () => {
  const zip = createZipWriter();
  for (let index = 0; index < 40; index += 1) await zip.add(String(index), new Blob([new Uint8Array(10_000)]), { compress: true });
  const archive = await readZipArchive(zip.finish());
  let active = 0, most = 0, read = 0;
  await archive.readEntries([...archive.entries.values()], async (_entry, bytes) => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active -= 1;
    read += bytes.length;
  });
  assert.equal(read, 400_000);
  assert.ok(most <= 6, `${most} gleichzeitig`);
});
