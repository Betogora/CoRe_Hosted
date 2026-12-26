import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { harden, inspectEngine } from "../packages/core/engine/harden.ts";

/**
 * Builds `cardScriptEngine.wasm`. `npm run engine:build` renews the emulated document in it; with `--interpreter` it
 * compiles the interpreter as well, which needs zig 0.17.1 (`ZIG`, otherwise from the path).
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENGINE = path.join(ROOT, "packages/core/engine");
export const ENGINE_FILE = path.join(ROOT, "apps/web/src/cardScriptEngine.wasm");
const CACHE = path.join(ROOT, "node_modules/.cache/cardScriptEngine");
const ZIG_VERSION = "0.17.1";
const QUICKJS = { version: "0.18.0", sha256: "28bcd89aa3683fd2a946537e5ce3f11cc46b5cbf3383c7561aaef3df5ff9f1dd" };
const FLAGS = [
  "-target", "wasm32-wasi", "-mexec-model=reactor", "-O2", "-DNDEBUG", "-D_GNU_SOURCE", "-DQUICKJS_NG_BUILD", "-w",
  "-Wl,--no-entry", "-Wl,--strip-all", `-Wl,--max-memory=${128 * 1024 * 1024}`, "-Wl,-z,stack-size=524288",
];
const PATCHES = [
  // The page's global object ends in a proxy, which has no way to say "not defined".
  {
    marker: "JS_GetGlobalVar(JSContext *ctx, JSAtom prop,",
    lookup: "    return JS_GetPropertyInternal(ctx, ctx->global_obj, prop,",
    added: "    if (throw_ref_error && JS_HasProperty(ctx, ctx->global_obj, prop) == 0)\n        return JS_ThrowReferenceErrorNotDefined(ctx, prop);\n",
  },
  // A browser's stack holds several times as much: a script that ran on after this error would leave half a card.
  {
    marker: "static JSValue JS_ThrowStackOverflow(JSContext *ctx)\n{",
    lookup: "    return JS_ThrowRangeError(ctx, \"Maximum call stack size exceeded\");",
    added: "    __builtin_trap();\n",
  },
];
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The emulated document with jQuery as one expression: the function that sets a page up. */
export function bundleDocument() {
  const { outputFiles } = buildSync({
    entryPoints: [path.join(ENGINE, "document.ts")], bundle: true, write: false, minify: true,
    format: "iife", globalName: "__setup", target: "es2023", legalComments: "none", charset: "utf8",
  });
  return `(function(){${outputFiles[0].text.trim().replace(/;?$/, ";")}return __setup.default})()`;
}

/** What the interpreter was compiled from; the file carries it, so that a test finds an outdated one. */
export const interpreterSource = () => sha256(readFileSync(path.join(ENGINE, "engine.c"), "utf8").replaceAll("\r\n", "\n") + JSON.stringify([ZIG_VERSION, QUICKJS, FLAGS, PATCHES]));

function section(name: string, content: Uint8Array) {
  const size = (value: number) => {
    const bytes: number[] = [];
    do { bytes.push((value & 0x7f) | (value > 0x7f ? 0x80 : 0)); value >>>= 7; } while (value);
    return bytes;
  };
  return Buffer.concat([Buffer.from([0, ...size(name.length + 1 + content.length), name.length]), Buffer.from(name), content]);
}

async function compileInterpreter() {
  mkdirSync(CACHE, { recursive: true });
  const zig = process.env.ZIG ?? "zig";
  const version = execFileSync(zig, ["version"], { encoding: "utf8" }).trim();
  if (version !== ZIG_VERSION) throw new Error(`zig ${ZIG_VERSION} wird gebraucht, gefunden: ${version}`);
  const archive = path.join(CACHE, `quickjs-${QUICKJS.version}.tar.gz`);
  if (!existsSync(archive)) {
    const response = await fetch(`https://github.com/quickjs-ng/quickjs/archive/refs/tags/v${QUICKJS.version}.tar.gz`);
    if (!response.ok) throw new Error(`QuickJS-ng nicht ladbar: ${response.status}`);
    writeFileSync(archive, new Uint8Array(await response.arrayBuffer()));
  }
  if (sha256(readFileSync(archive)) !== QUICKJS.sha256) throw new Error(`Falsche Prüfsumme: ${archive}`);
  execFileSync("tar", ["-xzf", path.basename(archive)], { cwd: CACHE });
  const sources = path.join(CACHE, `quickjs-${QUICKJS.version}`);
  const main = path.join(sources, "quickjs.c");
  let code = readFileSync(main, "utf8");
  for (const { marker, lookup, added } of PATCHES) {
    const from = code.indexOf(marker);
    const at = code.indexOf(lookup, from);
    if (from < 0 || at < 0) throw new Error("Die Stelle für eine Anpassung von QuickJS-ng fehlt.");
    code = code.slice(0, at) + added + code.slice(at);
  }
  writeFileSync(main, code);
  const raw = path.join(CACHE, "raw.wasm");
  execFileSync(zig, ["cc", ...FLAGS, `-I${sources}`, path.join(ENGINE, "engine.c"), ...["quickjs.c", "libregexp.c", "libunicode.c", "dtoa.c"].map((file) => path.join(sources, file)), "-o", raw], {
    stdio: "inherit", env: { ...process.env, ZIG_GLOBAL_CACHE_DIR: path.join(CACHE, "zig"), ZIG_LOCAL_CACHE_DIR: path.join(CACHE, "zig") },
  });
  return Buffer.concat([harden(readFileSync(raw)), section("sources", Buffer.from(interpreterSource()))]);
}

/** The interpreter without its last section, the emulated document. */
function interpreterOf(file: Buffer) {
  const [document] = WebAssembly.Module.customSections(new WebAssembly.Module(new Uint8Array(file)), "document");
  return file.subarray(0, file.length - section("document", new Uint8Array(document)).length);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const interpreter = process.argv.includes("--interpreter") ? await compileInterpreter() : interpreterOf(readFileSync(ENGINE_FILE));
  const { problems } = inspectEngine(interpreter);
  if (problems.length) throw new Error(problems.join("\n"));
  const file = Buffer.concat([interpreter, section("document", Buffer.from(bundleDocument()))]);
  writeFileSync(ENGINE_FILE, file);
  console.log(`${path.relative(ROOT, ENGINE_FILE)}: ${file.length} Bytes`);
}
