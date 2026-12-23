import assert from "node:assert/strict";
import test from "node:test";
import { checkImportRules, checkModuleLimits, checkServerChain, collectImports } from "./verifyModuleBoundaries.ts";

function importViolations(files: Record<string, string>, exceptions: Parameters<typeof checkImportRules>[1] = []) {
  const importsByFile = new Map(Object.entries(files).map(([file, text]) => [file, collectImports(file, text)] as const));
  return checkImportRules(importsByFile, exceptions);
}

test("Importe werden mit der Compiler-API gelesen und Typimporte von Wertimporten getrennt", () => {
  const text = [
    'import { a } from "./a.ts";',
    'import type { B } from "./b.ts";',
    'import { type C } from "./c.ts";',
    'import { d, type D } from "./d.js";',
    'export { e } from "./e.ts";',
    'export type { F } from "./f.ts";',
    'const g = () => import("./g.ts");',
    'type H = import("./h.ts").H;',
    'import React from "react";',
    'import { i } from "#core/i.ts";',
    '// import { kommentar } from "./kommentar.ts";',
  ].join("\n");
  assert.deepEqual(collectImports("apps/web/src/x.ts", text), [
    { specifier: "./a.ts", target: "apps/web/src/a.ts", typeOnly: false },
    { specifier: "./b.ts", target: "apps/web/src/b.ts", typeOnly: true },
    { specifier: "./c.ts", target: "apps/web/src/c.ts", typeOnly: true },
    { specifier: "./d.js", target: "apps/web/src/d.ts", typeOnly: false },
    { specifier: "./e.ts", target: "apps/web/src/e.ts", typeOnly: false },
    { specifier: "./f.ts", target: "apps/web/src/f.ts", typeOnly: true },
    { specifier: "./g.ts", target: "apps/web/src/g.ts", typeOnly: false },
    { specifier: "./h.ts", target: "apps/web/src/h.ts", typeOnly: true },
    { specifier: "react", target: "react", typeOnly: false },
    { specifier: "#core/i.ts", target: "packages/core/src/i.ts", typeOnly: false },
  ]);
});

test("Regel 1: Screens und UI importieren Persistenz nur als Typ", () => {
  const violations = importViolations({
    "apps/web/src/screens/Liste.tsx": 'import { pushCards } from "#data/syncEngine.ts";\nimport type { Row } from "#data/cloudRepositoryValidation.ts";',
    "apps/web/src/ui/Knopf.tsx": 'import type { SupabaseClient } from "@supabase/supabase-js";',
    "apps/web/src/ui/Ablage.tsx": 'const store = await import("../replicaConnection.ts");',
    "apps/web/src/screens/Liste.test.tsx": 'import { pushCards } from "#data/syncEngine.ts";',
  });
  assert.deepEqual(violations, [
    "apps/web/src/screens/Liste.tsx: Regel „1 Persistenz nicht in UI“ – importiert packages/data/src/syncEngine.ts als Wert; Daten und Befehle über App.tsx oder einen use*-Hook hereinreichen; erlaubt ist nur `import type`.",
    "apps/web/src/ui/Ablage.tsx: Regel „1 Persistenz nicht in UI“ – importiert apps/web/src/replicaConnection.ts als Wert; Daten und Befehle über App.tsx oder einen use*-Hook hereinreichen; erlaubt ist nur `import type`.",
  ]);
});

test("Regel 2: APKG-Interna bleiben auch als Typ hinter apkgImport.ts", () => {
  const violations = importViolations({
    "apps/web/src/App.tsx": 'import type { WorkerMessage } from "./apkgImportWorkerProtocol.ts";\nimport { readApkg } from "./apkgImport.ts";',
    "apps/web/src/screens/Import.tsx": 'import { readApkg } from "../apkgImport.ts";',
  });
  assert.deepEqual(violations, [
    "apps/web/src/App.tsx: Regel „2 APKG-Interna privat“ – importiert apps/web/src/apkgImportWorkerProtocol.ts als Typ; nur die öffentliche Grenze apps/web/src/apkgImport.ts verwenden, auch für Typen.",
  ]);
});

test("Regel 3: coreModel/ ist nur über coreModel.ts erreichbar, auch für Tests", () => {
  const violations = importViolations({
    "packages/core/src/coreModel.ts": 'export { createNote } from "./coreModel/notes.ts";',
    "packages/core/src/coreModel/batch.ts": 'import { createNote } from "./notes.ts";',
    "packages/core/src/coreModel/notes.ts": "",
    "packages/core/src/review.test.ts": 'import { createNote } from "./coreModel/notes.ts";',
    "packages/core/src/review.ts": 'import { createNote } from "./coreModel.ts";',
  });
  assert.deepEqual(violations, [
    "packages/core/src/review.test.ts: Regel „3 coreModel/ nur über coreModel.ts“ – importiert packages/core/src/coreModel/notes.ts als Wert; über packages/core/src/coreModel.ts importieren und den Export dort ergänzen.",
  ]);
});

test("Regel 4: ui/ importiert nichts aus screens/", () => {
  const violations = importViolations({
    "apps/web/src/ui/Kachel.tsx": 'import type { ScreenProps } from "../screens/Start.tsx";',
    "apps/web/src/screens/Start.tsx": 'import { Kachel } from "../ui/Kachel.tsx";',
  });
  assert.deepEqual(violations, [
    "apps/web/src/ui/Kachel.tsx: Regel „4 ui/ ohne screens/“ – importiert apps/web/src/screens/Start.tsx als Typ; Gemeinsames nach apps/web/src/ui/ oder in ein Domänenmodul verschieben.",
  ]);
});

test("Regel 5: Domänenmodule direkt unter src/ bleiben frei von React und UI", () => {
  const violations = importViolations({
    "apps/web/src/planung.ts": 'import type { ReactNode } from "react";\nimport { farbe } from "./ui/farbe.ts";',
    "apps/web/src/useplanung.ts": 'import { useState } from "react";',
    "apps/web/src/usePlanung.ts": 'import { useState } from "react";',
    "apps/web/src/appScreenProps.ts": 'import type { ReactNode } from "react";',
    "apps/web/src/Planung.tsx": 'import { useState } from "react";',
    "apps/web/src/planung.test.ts": 'import { render } from "react";',
    "apps/web/src/ui/farbe.ts": "",
  });
  assert.deepEqual(violations, [
    "apps/web/src/planung.ts: Regel „5 Domänenmodule ohne React“ – importiert react als Typ; React- und UI-Code in .tsx, einen use*-Hook oder ein Domänenmodul verschieben.",
    "apps/web/src/planung.ts: Regel „5 Domänenmodule ohne React“ – importiert apps/web/src/ui/farbe.ts als Wert; React- und UI-Code in .tsx, einen use*-Hook oder ein Domänenmodul verschieben.",
    "apps/web/src/useplanung.ts: Regel „5 Domänenmodule ohne React“ – importiert react als Wert; React- und UI-Code in .tsx, einen use*-Hook oder ein Domänenmodul verschieben.",
  ]);
});

test("Regel 6: erratum/ lädt nur appFeatureLoading.tsx; das Startpaket kennt allein das Tastenkürzel", () => {
  const violations = importViolations({
    "apps/web/src/appFeatureLoading.tsx": 'import type { ErratumModeProps } from "./erratum/ErratumMode.tsx";\nconst load = () => import("./erratum/ErratumMode.tsx");',
    "apps/web/src/ui/AppNavigation.tsx": 'import { erratumShortcutKeys } from "../erratum/erratumShortcut.ts";',
    "apps/web/src/erratum/ErratumMode.tsx": 'import { addBox } from "./boxHistory.ts";',
    "apps/web/src/App.tsx": 'import { ErratumMode } from "./erratum/ErratumMode.tsx";',
    "apps/web/src/screens/StudyMode.tsx": 'import type { ErratumBox } from "../erratum/boxHistory.ts";',
  });
  const remedy = "den Modus nur über apps/web/src/appFeatureLoading.tsx nachladen; im Startpaket ist allein apps/web/src/erratum/erratumShortcut.ts erlaubt.";
  assert.deepEqual(violations, [
    `apps/web/src/App.tsx: Regel „6 erratum/ nur über appFeatureLoading.tsx“ – importiert apps/web/src/erratum/ErratumMode.tsx als Wert; ${remedy}`,
    `apps/web/src/screens/StudyMode.tsx: Regel „6 erratum/ nur über appFeatureLoading.tsx“ – importiert apps/web/src/erratum/boxHistory.ts als Typ; ${remedy}`,
  ]);
});

test("Regeln 7 bis 9: Pakete kennen die App nicht, der Server nur packages/core; Tests dürfen weiter greifen", () => {
  const violations = importViolations({
    "packages/core/src/planung.ts": 'import type { Row } from "#data/cloudRows.ts";',
    "packages/data/src/laden.ts": 'import { planen } from "#core/planung.ts";\nimport { oeffnen } from "#web/ablage.ts";',
    "packages/data/src/laden.test.ts": 'import { oeffnen } from "#web/ablage.ts";',
    "server/route.ts": 'import type { Database } from "../packages/data/src/database.types.js";\nimport { laden } from "../packages/data/src/laden.js";',
  });
  assert.deepEqual(violations.map((violation) => violation.split(";")[0]), [
    "packages/core/src/planung.ts: Regel „7 packages/core ohne höhere Schicht“ – importiert packages/data/src/cloudRows.ts als Typ",
    "packages/data/src/laden.ts: Regel „8 packages/data ohne App“ – importiert apps/web/src/ablage.ts als Wert",
    "server/route.ts: Regel „9 Server nur mit packages/core“ – importiert packages/data/src/laden.ts als Wert",
  ]);
});

test("Serverfunktionen importieren in der ganzen Kette relativ mit .js; Typen und Module außerhalb bleiben frei", () => {
  const files = {
    "api/frage.ts": 'import { route } from "../server/route.js";\nimport type { A } from "../packages/core/src/a.ts";\nimport { b } from "#core/b.js";',
    "server/route.ts": 'import { vertrag } from "../packages/core/src/vertrag.js";\nimport { get } from "node:http";',
    "packages/core/src/vertrag.ts": 'import { host } from "./host.ts";\nimport { b } from "./b";',
    "packages/core/src/host.ts": "",
    "packages/core/src/a.ts": 'import { host } from "./host.ts";',
    "packages/core/src/b.ts": "",
  };
  const importsByFile = new Map(Object.entries(files).map(([file, text]) => [file, collectImports(file, text)] as const));
  assert.deepEqual(checkServerChain(importsByFile).map((message) => message.split(" läuft")[0] + message.match(/importiert [^;]+/)![0]), [
    "api/frage.ts:importiert #core/b.js",
    "packages/core/src/vertrag.ts:importiert ./host.ts",
    "packages/core/src/vertrag.ts:importiert ./b",
  ]);
});

test("Eingetragene Ausnahmen werden geduldet, veraltete zum Streichen gemeldet", () => {
  const files = { "packages/core/src/render.ts": 'import { refs } from "./coreModel/noteContent.ts";', "packages/core/src/coreModel/noteContent.ts": "" };
  const rule = "3 coreModel/ nur über coreModel.ts";
  const known = { rule, file: "packages/core/src/render.ts", target: "packages/core/src/coreModel/noteContent.ts", reason: "bekannt" };
  const stale = { rule, file: "packages/core/src/render.ts", target: "packages/core/src/coreModel/notes.ts", reason: "behoben" };
  assert.deepEqual(importViolations(files, [known]), []);
  assert.deepEqual(importViolations(files, [known, stale]), [
    "packages/core/src/render.ts: Ausnahme zu Regel „3 coreModel/ nur über coreModel.ts“ für packages/core/src/coreModel/notes.ts trifft nicht mehr zu; aus IMPORT_EXCEPTIONS in scripts/verifyModuleBoundaries.ts streichen.",
  ]);
});

test("Obergrenzen melden Wachstum, verlangen bei Rückgang das Senken und schweigen bei Gleichstand", () => {
  const textByFile = new Map([
    ["apps/web/src/App.tsx", "a\nb\nc\n"],
    ["apps/web/src/sync.ts", "const a: any = 1 as any; // any\nlet b: Array<any> = [] as any[]; const any = 'any';\n"],
  ]);
  assert.deepEqual(checkModuleLimits(textByFile, [
    { file: "apps/web/src/App.tsx", measure: "Zeilen", max: 3 },
    { file: "apps/web/src/sync.ts", measure: "any-Typen", max: 4 },
  ]), []);
  assert.deepEqual(checkModuleLimits(textByFile, [
    { file: "apps/web/src/App.tsx", measure: "Zeilen", max: 2 },
    { file: "apps/web/src/sync.ts", measure: "any-Typen", max: 5 },
  ]), [
    "apps/web/src/App.tsx: Zeilen auf 3 gewachsen, Obergrenze 2; den Zuwachs abbauen statt die Grenze anzuheben.",
    "apps/web/src/sync.ts: any-Typen auf 4 gesunken; Obergrenze in MODULE_LIMITS in scripts/verifyModuleBoundaries.ts von 5 auf 4 senken.",
  ]);
});
