import assert from "node:assert/strict";
import test from "node:test";
import { sharedFileTarget, takeSharedFile } from "./sharedFile.ts";

function cacheStorage(entries: Map<string, Map<string, Response>>) {
  return {
    has: async (name: string) => entries.has(name),
    open: async (name: string) => ({ match: async (url: string) => entries.get(name)?.get(url) }) as unknown as Cache,
    delete: async (name: string) => entries.delete(name),
  };
}

test("Anki packages go to the import and PDFs to the source creation", () => {
  assert.equal(sharedFileTarget("Anatomie.apkg"), "import");
  assert.equal(sharedFileTarget("Sammlung.COLPKG"), "import");
  assert.equal(sharedFileTarget("Skript.pdf"), "ai-source");
  assert.equal(sharedFileTarget("Notizen.txt"), null);
});

test("the shared file is taken once, with its name and type", async () => {
  const entries = new Map([["core-shared-file", new Map([["/__core-shared-file", new Response("PDF", { headers: { "Content-Type": "application/pdf", "X-Core-File-Name": encodeURIComponent("Herz & Kreislauf.pdf") } })]])]]);
  const storage = cacheStorage(entries);
  const file = await takeSharedFile(storage);
  assert.equal(file?.name, "Herz & Kreislauf.pdf");
  assert.equal(file?.type, "application/pdf");
  assert.equal(await file?.text(), "PDF");
  assert.equal(await takeSharedFile(storage), null);
});

test("without Cache Storage or a shared file there is nothing to take", async () => {
  assert.equal(await takeSharedFile(undefined), null);
  assert.equal(await takeSharedFile(cacheStorage(new Map())), null);
});
