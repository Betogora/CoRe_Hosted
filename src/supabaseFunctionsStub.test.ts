import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import * as stub from "./supabaseFunctionsStub.ts";

test("der Functions-Ersatz bietet alles, was das installierte supabase-js aus functions-js importiert, und verweigert Aufrufe", () => {
  const packageJson = createRequire(import.meta.url).resolve("@supabase/supabase-js/package.json");
  const source = readFileSync(path.join(path.dirname(packageJson), "dist", "index.mjs"), "utf8");
  const imported = [...source.matchAll(/import \{([^}]+)\} from "@supabase\/functions-js"/g)].flatMap((match) => match[1].split(",").map((name) => name.trim()));
  assert.ok(imported.includes("FunctionsClient"));
  assert.deepEqual(imported.filter((name) => !(name in stub)), []);
  assert.throws(() => new stub.FunctionsClient().invoke(), /nicht eingebunden/);
});
