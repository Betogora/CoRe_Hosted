import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CRATE = path.resolve(import.meta.dirname, "../packages/core/rust");
const OUTPUT = path.resolve(import.meta.dirname, "../packages/core/src/ankiCollectionBinary.ts");

/** Identifies the Rust sources a binary was built from, independent of the checkout's line endings. */
export function rustSourceHash(): string {
  const files = ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml", ...readdirSync(path.join(CRATE, "src")).sort().map((name) => `src/${name}`)];
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file}\0${readFileSync(path.join(CRATE, file), "utf8").replaceAll("\r\n", "\n")}\0`);
  return hash.digest("hex");
}

function build() {
  const target = path.resolve(import.meta.dirname, "../node_modules/.cache/anki-collection");
  const home = process.env.CARGO_HOME ?? path.join(os.homedir(), ".cargo");
  execFileSync(path.join(home, "bin", process.platform === "win32" ? "cargo.exe" : "cargo"), ["build", "--release", "--locked", "--lib", "--target", "wasm32-unknown-unknown", "--target-dir", target], {
    cwd: CRATE,
    stdio: "inherit",
    // Panic locations would otherwise carry this machine's paths.
    env: { ...process.env, RUSTFLAGS: `--remap-path-prefix=${home}=/cargo --remap-path-prefix=${CRATE}=/crate` },
  });
  const binary = readFileSync(path.join(target, "wasm32-unknown-unknown/release/anki_package.wasm"));
  writeFileSync(OUTPUT, `// Generated from packages/core/rust by \`npm run wasm:build\`; do not edit.\nexport const RUST_SOURCE_HASH = "${rustSourceHash()}";\nexport const ANKI_COLLECTION_WASM = "${binary.toString("base64")}";\n`);
  console.log(`${path.relative(process.cwd(), OUTPUT)}: ${(binary.length / 1024).toFixed(1)} KiB WebAssembly`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) build();
