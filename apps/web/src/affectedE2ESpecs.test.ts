import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { affectedE2ESpecs, shardSelection, SUPABASE_SHARDS } from "../../../scripts/affectedE2ESpecs.ts";
import { CATALOG_SHARDS, CATALOG_SPECS } from "../../../tests/e2e/support/catalogSpecs.ts";

test("affected browser gate runs changed Supabase specs and the Supabase specs mapped to changed screens", () => {
  assert.deepEqual(affectedE2ESpecs(["tests/e2e/card-lifecycle.spec.ts", "tests/e2e/mindmaps.spec.ts", "apps/web/src/screens/SummaryDocumentEditor.tsx"]), {
    full: false,
    supabase: ["card-lifecycle", "learning-content", "navigation-context"],
    rls: false,
  });
});

test("affected browser gate leaves docs, unit tests and catalog sources to other jobs", () => {
  for (const file of ["docs/todo.md", "packages/core/src/coreModel.test.ts", "docs/ui-elements.html", "scripts/uiCatalogDemos.tsx", "tests/e2e/mindmaps.spec.ts"]) {
    assert.deepEqual(affectedE2ESpecs([file]), { full: false, supabase: [], rls: false }, file);
  }
});

test("affected browser gate keeps frequent shared sources out of the full suite", () => {
  assert.deepEqual(affectedE2ESpecs(["apps/web/src/styles.css"]), { full: false, supabase: ["app-navigation", "card-content", "core-stabilization", "feedback", "learning-content", "navigation-context", "product-surfaces", "world-capitals-hierarchy"], rls: false });
  assert.deepEqual(affectedE2ESpecs(["apps/web/src/screens/cardList/CardHitTable.tsx"]), { full: false, supabase: ["app-navigation", "card-content", "card-lifecycle", "feedback", "learning-content", "navigation-context"], rls: false });
  assert.deepEqual(affectedE2ESpecs(["apps/web/src/erratum/ErratumMode.tsx"]), { full: false, supabase: ["feedback"], rls: false });
  assert.deepEqual(affectedE2ESpecs(["apps/web/src/appScreenProps.ts"]), { full: false, supabase: [], rls: false });
  const repository = affectedE2ESpecs(["packages/data/src/replica/replicaRepository.ts"]);
  assert.ok(!repository.full && repository.supabase.includes("auth-lifecycle"));
  const guard = affectedE2ESpecs(["apps/web/src/useNavigationGuard.ts"]);
  assert.ok(!guard.full && ["exam-planning", "batch-resilience"].every((name) => guard.supabase.includes(name)));
});

test("affected browser gate does not take example or preview names for exams or reviews", () => {
  assert.deepEqual(affectedE2ESpecs([".env.example"]), { full: false, supabase: [], rls: false });
  assert.deepEqual(affectedE2ESpecs(["apps/web/src/ui/CardPreviewDialog.tsx"]), { full: false, supabase: ["card-lifecycle"], rls: false });
});

test("affected browser gate runs the full RLS suite for changed RLS tests", () => {
  assert.deepEqual(affectedE2ESpecs(["tests/rls/ownership-smoke.test.ts"]), { full: false, supabase: [], rls: true });
});

test("affected browser gate falls back to the full suite for shared infrastructure and unmapped product code", () => {
  for (const file of ["tests/e2e/support/appState.ts", "tests/support/seedAccountState.ts", "library/world-capitals/world-capitals.source.json", "apps/web/postcss.config.ts", "playwright.config.ts", "package-lock.json", "supabase/migrations/x.sql", "apps/web/src/App.tsx", "packages/data/src/workspaceStorage.ts"]) {
    assert.deepEqual(affectedE2ESpecs(["tests/e2e/mindmaps.spec.ts", file]), { full: true }, file);
  }
});

test("every selected spec exists and every Supabase spec is reachable from a product source", () => {
  const specs = readdirSync("tests/e2e").filter((name) => name.endsWith(".spec.ts")).map((name) => name.replace(/\.spec\.ts$/, "")).filter((name) => !CATALOG_SPECS.includes(name));
  const reached = new Set<string>();
  for (const file of ["apps/web/src", "packages/core/src", "packages/data/src"].flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).map((name) => `${root}/${name.replaceAll("\\", "/")}`))) {
    const affected = affectedE2ESpecs([file]);
    if (affected.full) continue;
    for (const name of affected.supabase) {
      assert.ok(specs.includes(name), `${file} selects the missing spec ${name}`);
      reached.add(name);
    }
  }
  assert.deepEqual(specs.filter((name) => !reached.has(name)), []);
});

test("every Supabase spec runs in exactly one CI shard", () => {
  const specs = readdirSync("tests/e2e").filter((name) => name.endsWith(".spec.ts")).map((name) => name.replace(/\.spec\.ts$/, "")).filter((name) => !CATALOG_SPECS.includes(name));
  assert.deepEqual(SUPABASE_SHARDS.flat().sort(), specs.sort());
});

test("CI runs every catalog list in both browsers and every Supabase shard", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const all = (lists: readonly unknown[]) => lists.map((_, index) => index + 1);
  for (const browser of ["chromium", "webkit"]) {
    const shards = [...workflow.matchAll(new RegExp(`browser: ${browser}, shard: "?([\\d,]+)`, "g"))].flatMap((match) => match[1].split(",").map(Number));
    assert.deepEqual(shards.sort(), all(CATALOG_SHARDS), browser);
  }
  assert.deepEqual(JSON.parse(workflow.match(/^ +shard: (\[.+\])$/m)?.[1] ?? "[]"), all(SUPABASE_SHARDS));
});

test("a shard runs its part of the selection and only the first shard adds RLS and the checks", () => {
  const partial = affectedE2ESpecs(["apps/web/src/screens/cardList/CardHitTable.tsx", "tests/rls/ownership-smoke.test.ts"]);
  assert.deepEqual(shardSelection(partial, 1), { full: false, specs: ["learning-content"], rls: true, primary: true });
  assert.deepEqual(shardSelection(partial, 2), { full: false, specs: ["feedback", "navigation-context"], rls: false, primary: false });
  assert.deepEqual(shardSelection(partial, 3), { full: false, specs: ["card-lifecycle"], rls: false, primary: false });
  assert.deepEqual(shardSelection(partial, 4), { full: false, specs: ["app-navigation"], rls: false, primary: false });
  assert.deepEqual(shardSelection(partial, 5), { full: false, specs: ["card-content"], rls: false, primary: false });
  assert.deepEqual(shardSelection({ full: true }, 4), { full: true, specs: SUPABASE_SHARDS[3], rls: false, primary: false });
  assert.deepEqual(shardSelection({ full: true }, null), { full: true, specs: null, rls: true, primary: true });
  assert.throws(() => shardSelection({ full: true }, 6), /Shard 6/);
});
