import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as ts from "typescript/ast";
import { API } from "typescript/sync";

const SCRIPT = "scripts/verifyModuleBoundaries.ts";

type ImportReference = { specifier: string; target: string; typeOnly: boolean };
type ImportRule = {
  id: string;
  appliesTo: (file: string) => boolean;
  forbids: (target: string) => boolean;
  typeImportsAllowed: boolean;
  remedy: string;
};
type ImportException = { rule: string; file: string; target: string; reason: string };
type ModuleLimit = { file: string; measure: keyof typeof MEASURES; max: number };

const isTest = (file: string) => /\.test\.tsx?$/.test(file);
const inUiLayer = (file: string) => /^apps\/web\/src\/(?:screens|ui)\//.test(file);

const IMPORT_RULES: readonly ImportRule[] = [
  {
    id: "1 Persistenz nicht in UI",
    appliesTo: (file) => inUiLayer(file) && !isTest(file),
    forbids: (target) =>
      /^packages\/data\/src\/(?:replica\/[^/]*|cloudRepository|cloudRepositoryValidation|cloudQueries|cloudRows|cloudConflicts|cloudRevisionedWrites|cloudImportVerification|cloudMediaStore|syncEngine)\.ts$/.test(target)
      || /^apps\/web\/src\/(?:supabaseClient|replica[^/]*)\.ts$/.test(target)
      || target.startsWith("@supabase/"),
    typeImportsAllowed: true,
    remedy: "Daten und Befehle über App.tsx oder einen use*-Hook hereinreichen; erlaubt ist nur `import type`",
  },
  {
    id: "2 APKG-Interna privat",
    appliesTo: (file) => (inUiLayer(file) || file === "apps/web/src/App.tsx") && !isTest(file),
    forbids: (target) =>
      /\/src\/(?:apkgImportWorker|apkgImportWorkerProtocol|apkgTranslation|apkgTranslationWorker|apkgImportInternal|apkgImportGraph|zipReader|ankiCollection|ankiCollectionBinary)\.ts$/.test(target),
    typeImportsAllowed: false,
    remedy: "nur die öffentliche Grenze apps/web/src/apkgImport.ts verwenden, auch für Typen",
  },
  {
    id: "3 coreModel/ nur über coreModel.ts",
    appliesTo: (file) => file !== "packages/core/src/coreModel.ts" && !file.startsWith("packages/core/src/coreModel/"),
    forbids: (target) => target.startsWith("packages/core/src/coreModel/"),
    typeImportsAllowed: false,
    remedy: "über packages/core/src/coreModel.ts importieren und den Export dort ergänzen",
  },
  {
    id: "4 ui/ ohne screens/",
    appliesTo: (file) => file.startsWith("apps/web/src/ui/") && !isTest(file),
    forbids: (target) => target.startsWith("apps/web/src/screens/"),
    typeImportsAllowed: false,
    remedy: "Gemeinsames nach apps/web/src/ui/ oder in ein Domänenmodul verschieben",
  },
  {
    id: "5 Domänenmodule ohne React",
    appliesTo: (file) =>
      /^(?:packages\/|apps\/web\/src\/(?!use[A-Z])[^/]+\.ts$)/.test(file) && !isTest(file)
      && file !== "apps/web/src/appScreenProps.ts",
    forbids: (target) => target === "react" || target.startsWith("react/") || inUiLayer(target),
    typeImportsAllowed: false,
    remedy: "React- und UI-Code in .tsx, einen use*-Hook oder ein Domänenmodul verschieben",
  },
  {
    id: "6 erratum/ nur über appFeatureLoading.tsx",
    appliesTo: (file) => !file.startsWith("apps/web/src/erratum/") && file !== "apps/web/src/appFeatureLoading.tsx",
    // The shortcut module is the mode's only part of the start graph; the app shell and the menu read the shortcut from it.
    forbids: (target) => target.startsWith("apps/web/src/erratum/") && target !== "apps/web/src/erratum/erratumShortcut.ts",
    typeImportsAllowed: false,
    remedy: "den Modus nur über apps/web/src/appFeatureLoading.tsx nachladen; im Startpaket ist allein apps/web/src/erratum/erratumShortcut.ts erlaubt",
  },
  {
    id: "7 packages/core ohne höhere Schicht",
    appliesTo: (file) => file.startsWith("packages/core/") && !isTest(file),
    forbids: (target) => /^(?:packages\/data|apps|api|server)\//.test(target),
    typeImportsAllowed: false,
    remedy: "Lernregeln kennen weder Datenzugriff noch App; den Bedarf als Parameter oder Typ in packages/core ausdrücken",
  },
  {
    id: "8 packages/data ohne App",
    appliesTo: (file) => file.startsWith("packages/data/") && !isTest(file),
    forbids: (target) => /^(?:apps|api|server)\//.test(target),
    typeImportsAllowed: false,
    remedy: "die App reicht Browserdienste herein; Verträge wie workspaceRepository.ts gehören in packages/data",
  },
  {
    id: "9 Server nur mit packages/core",
    appliesTo: (file) => /^(?:api|server)\//.test(file) && !isTest(file),
    forbids: (target) => /^(?:packages\/data|apps)\//.test(target),
    typeImportsAllowed: true,
    remedy: "Gemeinsames nach packages/core verschieben; erlaubt ist nur `import type`",
  },
  {
    id: "10 Capacitor nur in nativeApp.ts",
    appliesTo: (file) => file !== "apps/web/src/nativeApp.ts",
    forbids: (target) => target.startsWith("@capacitor/"),
    typeImportsAllowed: false,
    remedy: "Unterschiede zwischen Website und App über apps/web/src/platform.ts lösen",
  },
];

/** Bekannte Verstöße; die Liste darf nur schrumpfen. */
const IMPORT_EXCEPTIONS: readonly ImportException[] = [];

/** Obergrenzen, die nur sinken dürfen: Istwert darüber oder darunter bricht ab. */
const MODULE_LIMITS: readonly ModuleLimit[] = [
  { file: "apps/web/src/App.tsx", measure: "Zeilen", max: 377 },
  { file: "apps/web/src/appScreenProps.ts", measure: "Zeilen", max: 119 },
  { file: "apps/web/src/screens/cardList/CardLibrary.tsx", measure: "Zeilen", max: 543 },
  { file: "packages/data/src/cloudRepository.ts", measure: "Zeilen", max: 252 },
  { file: "packages/data/src/cloudRepository.ts", measure: "any-Typen", max: 0 },
  { file: "packages/data/src/cloudRevisionedWrites.ts", measure: "any-Typen", max: 1 },
  { file: "packages/data/src/syncEngine.ts", measure: "any-Typen", max: 3 },
  { file: "packages/core/src/apkgImportInternal.ts", measure: "any-Typen", max: 3 },
  { file: "packages/data/src/cloudAuth.ts", measure: "any-Typen", max: 3 },
  { file: "apps/web/src/documentModel.ts", measure: "any-Typen", max: 0 },
];

const MEASURES = {
  Zeilen: (_file: string, text: string) => text.split("\n").length - 1,
  "any-Typen": (file: string, text: string) => {
    let count = 0;
    const visit = (node: ts.Node) => {
      if (node.kind === ts.SyntaxKind.AnyKeyword) count += 1;
      node.forEachChild(visit);
    };
    visit(parseSource(file, text));
    return count;
  },
} satisfies Record<string, (file: string, text: string) => number>;

const compiler = new API();

function parseSource(file: string, text: string) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return compiler.createSourceFile(file, text, { scriptKind: kind }).sourceFile;
}

const PACKAGE_DIRECTORIES = { core: "packages/core", data: "packages/data", web: "apps/web" };

/** `.js`-Endungen meinen die gleichnamige TypeScript-Datei. */
function resolveTarget(file: string, specifier: string) {
  const packageImport = specifier.match(/^#(core|data|web)\/(.+)$/);
  if (packageImport) return `${PACKAGE_DIRECTORIES[packageImport[1] as keyof typeof PACKAGE_DIRECTORIES]}/src/${packageImport[2]}`;
  if (!specifier.startsWith(".")) return specifier;
  return path.posix.join(path.posix.dirname(file), specifier).replace(/\.js$/, ".ts");
}

export function collectImports(file: string, text: string): ImportReference[] {
  const references: ImportReference[] = [];
  const add = (specifier: ts.Node | undefined, typeOnly: boolean) => {
    if (specifier && (ts.isStringLiteral(specifier) || ts.isNoSubstitutionTemplateLiteral(specifier))) {
      references.push({ specifier: specifier.text, target: resolveTarget(file, specifier.text), typeOnly });
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const onlyTypeElements = !clause?.name && bindings !== undefined && ts.isNamedImports(bindings)
        && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
      add(node.moduleSpecifier, clause?.phaseModifier === ts.SyntaxKind.TypeKeyword || onlyTypeElements);
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      const onlyTypeElements = clause !== undefined && ts.isNamedExports(clause)
        && clause.elements.length > 0 && clause.elements.every((element) => element.isTypeOnly);
      add(node.moduleSpecifier, node.isTypeOnly || onlyTypeElements);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      add(node.arguments[0], false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    }
    node.forEachChild(visit);
  };
  visit(parseSource(file, text));
  return references;
}

export function checkImportRules(
  importsByFile: ReadonlyMap<string, readonly ImportReference[]>,
  exceptions: readonly ImportException[] = IMPORT_EXCEPTIONS,
): string[] {
  const findings = new Map<string, { rule: ImportRule; file: string; target: string; typeOnly: boolean }>();
  for (const [file, references] of importsByFile) {
    for (const rule of IMPORT_RULES) {
      if (!rule.appliesTo(file)) continue;
      for (const { target, typeOnly } of references) {
        if (!rule.forbids(target) || (typeOnly && rule.typeImportsAllowed)) continue;
        const key = `${rule.id}\0${file}\0${target}`;
        const known = findings.get(key);
        findings.set(key, { rule, file, target, typeOnly: typeOnly && (known?.typeOnly ?? true) });
      }
    }
  }
  const messages: string[] = [];
  const usedExceptions = new Set<ImportException>();
  for (const { rule, file, target, typeOnly } of findings.values()) {
    const exception = exceptions.find((entry) => entry.rule === rule.id && entry.file === file && entry.target === target);
    if (exception) {
      usedExceptions.add(exception);
      continue;
    }
    messages.push(`${file}: Regel „${rule.id}“ – importiert ${target} ${typeOnly ? "als Typ" : "als Wert"}; ${rule.remedy}.`);
  }
  for (const exception of exceptions) {
    if (!usedExceptions.has(exception)) {
      messages.push(`${exception.file}: Ausnahme zu Regel „${exception.rule}“ für ${exception.target} trifft nicht mehr zu; aus IMPORT_EXCEPTIONS in ${SCRIPT} streichen.`);
    }
  }
  return messages;
}

/**
 * Vercel übersetzt jede Datei einer Serverfunktion einzeln, ohne die Importpfade anzupassen: Ein `.ts` oder `#core/…` in
 * der Kette stürzt erst in der ausgelieferten Funktion ab.
 */
export function checkServerChain(importsByFile: ReadonlyMap<string, readonly ImportReference[]>): string[] {
  const messages: string[] = [];
  const queue = [...importsByFile.keys()].filter((file) => file.startsWith("api/"));
  const seen = new Set(queue);
  for (const file of queue) {
    for (const { specifier, target, typeOnly } of importsByFile.get(file) ?? []) {
      if (typeOnly || !/^[.#]/.test(specifier)) continue;
      if (!/^\..+\.js$/.test(specifier)) messages.push(`${file}: läuft in einer Serverfunktion und importiert ${specifier}; dort relativ und mit der Endung .js importieren.`);
      if (importsByFile.has(target) && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return messages;
}

export function checkModuleLimits(
  textByFile: ReadonlyMap<string, string>,
  limits: readonly ModuleLimit[] = MODULE_LIMITS,
): string[] {
  return limits.flatMap(({ file, measure, max }) => {
    const text = textByFile.get(file);
    if (text === undefined) return [`${file}: Datei für die Obergrenze „${measure}“ fehlt; Eintrag in MODULE_LIMITS in ${SCRIPT} anpassen.`];
    const actual = MEASURES[measure](file, text);
    if (actual > max) return [`${file}: ${measure} auf ${actual} gewachsen, Obergrenze ${max}; den Zuwachs abbauen statt die Grenze anzuheben.`];
    if (actual < max) return [`${file}: ${measure} auf ${actual} gesunken; Obergrenze in MODULE_LIMITS in ${SCRIPT} von ${max} auf ${actual} senken.`];
    return [];
  });
}

async function listSourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const entryPath = path.posix.join(directory, entry.name);
    return entry.isDirectory() ? listSourceFiles(entryPath) : /\.tsx?$/.test(entry.name) ? [entryPath] : [];
  }));
  return nested.flat();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = (await Promise.all([...Object.values(PACKAGE_DIRECTORIES), "api", "server"].map(listSourceFiles))).flat();
  const textByFile = new Map(await Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const)));
  const importsByFile = new Map([...textByFile].map(([file, text]) => [file, collectImports(file, text)] as const));
  const violations = [...checkImportRules(importsByFile), ...checkServerChain(importsByFile), ...checkModuleLimits(textByFile)];
  if (violations.length > 0) {
    console.error("Modulgrenzen oder Obergrenzen verletzt:");
    violations.forEach((violation) => console.error(`- ${violation}`));
    process.exitCode = 1;
  }
}
