import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import * as stub from "./supabaseStorageStub.ts";

test("der Storage-Ersatz bietet alles, was das installierte supabase-js aus storage-js importiert", () => {
  const packageJson = createRequire(import.meta.url).resolve("@supabase/supabase-js/package.json");
  const source = readFileSync(path.join(path.dirname(packageJson), "dist", "index.mjs"), "utf8");
  const imported = [...source.matchAll(/import \{([^}]+)\} from "@supabase\/storage-js"/g)].flatMap((match) => match[1].split(",").map((name) => name.trim()));
  assert.ok(imported.includes("StorageClient"));
  assert.deepEqual(imported.filter((name) => !(name in stub)), []);
  // The stub imports storage-js itself; it must be the copy supabase-js uses, not one npm nested for another version.
  assert.equal(createRequire(import.meta.url).resolve("@supabase/storage-js/package.json"), createRequire(packageJson).resolve("@supabase/storage-js/package.json"));
});

test("ein Bucket des Storage-Ersatzes ist kein Thenable und reicht Aufrufe an den echten Client durch", async () => {
  const requests: string[] = [];
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(`${init?.method} ${String(input)}`);
    return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const bucket = new stub.StorageClient("http://localhost/storage/v1", {}, fetchStub).from("media") as unknown as { remove(paths: string[]): Promise<unknown> };
  assert.equal(await Promise.resolve(bucket), bucket);
  assert.deepEqual(await bucket.remove(["karte.png"]), { data: [], error: null });
  assert.deepEqual(requests, ["DELETE http://localhost/storage/v1/object/media"]);
});
