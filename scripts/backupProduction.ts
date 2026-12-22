import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip, createGunzip } from "node:zlib";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Outside the repository and outside synchronized folders: a backup holds real learning data and password hashes. */
const BACKUPS = path.join(os.homedir(), "CoRe-Sicherungen");
const MEDIA = path.join(BACKUPS, "medien");
const PARALLEL_FILES = 6;
const PROBE_ID = "core-restore-probe";
const ROOT = path.join(import.meta.dirname, "..");
const SUPABASE = path.join(ROOT, "node_modules", "supabase", "dist", "supabase.js");

interface Manifest {
  project: string;
  createdAt: string;
  /** Rows per table in the dump, `schema.table`. */
  rows: Record<string, number>;
  /** The path starts with the bucket. */
  media: Array<{ path: string; size: number; type: string }>;
}

const argument = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const supabase = (args: string[], quiet = false) => execFileSync(process.execPath, [SUPABASE, ...args], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", quiet ? "pipe" : "inherit"], maxBuffer: 64 * 1_024 * 1_024 });

function privileged(url: string, secret: string) {
  return createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
}

async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL_FILES }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

/** The storage client of a path's bucket and the path inside it. */
function stored(client: SupabaseClient, file: string) {
  const [bucket, ...rest] = file.split("/");
  return { files: client.storage.from(bucket), name: rest.join("/") };
}

/** `core-media` names a file by the hash of its content; other names pass. */
function assertContent(file: string, content: Buffer) {
  const name = path.posix.basename(file);
  if (/^[0-9a-f]{40}$/.test(name) && createHash("sha1").update(content).digest("hex") !== name) throw new Error(`Inhalt passt nicht zum Hash: ${file}`);
}

async function listMedia(client: SupabaseClient, folder: string): Promise<Manifest["media"]> {
  const { files: bucket, name: prefix } = stored(client, folder);
  const files: Manifest["media"] = [];
  const folders: string[] = [];
  for (let offset = 0; ; offset += 1_000) {
    const { data, error } = await bucket.list(prefix, { limit: 1_000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    for (const entry of data) {
      const name = `${folder}/${entry.name}`;
      if (entry.id) files.push({ path: name, size: Number(entry.metadata?.size), type: String(entry.metadata?.mimetype) });
      else folders.push(name);
    }
    if (data.length < 1_000) break;
  }
  for (const inner of folders) files.push(...await listMedia(client, inner));
  return files;
}

/** Each line of a dump with the table it fills. Not `node:readline`, which also splits at U+2028 inside card texts. */
async function* dumpLines(dump: string) {
  let table: string | null = null;
  let rest = "";
  for await (const chunk of createReadStream(dump).pipe(createGunzip()).setEncoding("utf8")) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const copied: RegExpExecArray | null = table === null ? /^COPY "?(\w+)"?\."?(\w+)"? .*FROM stdin;$/.exec(line) : null;
      if (copied) table = `${copied[1]}.${copied[2]}`;
      const end = table !== null && line === "\\.";
      yield { line, table, isRow: table !== null && !copied && !end };
      if (end) table = null;
    }
  }
  if (rest) yield { line: rest, table, isRow: false };
}

async function rowsPerTable(dump: string) {
  const rows: Manifest["rows"] = {};
  for await (const { table, isRow } of dumpLines(dump)) if (table !== null) rows[table] = (rows[table] ?? 0) + (isRow ? 1 : 0);
  return rows;
}

async function backup(project: string) {
  const createdAt = new Date().toISOString();
  const directory = path.join(BACKUPS, createdAt.slice(0, 16).replaceAll(":", "-"));
  mkdirSync(directory, { recursive: true });
  const plain = path.join(directory, "daten.sql");
  supabase(["db", "dump", "--project-ref", project, "--data-only", "--use-copy", "--file", plain]);
  await pipeline(createReadStream(plain), createGzip(), createWriteStream(`${plain}.gz`));
  rmSync(plain);

  const keys = JSON.parse(supabase(["projects", "api-keys", "--project-ref", project, "--output", "json"], true)) as Array<{ name: string; api_key: string }>;
  const client = privileged(`https://${project}.supabase.co`, keys.find(({ name }) => name === "service_role")!.api_key);
  const { data: buckets, error: noBuckets } = await client.storage.listBuckets();
  if (noBuckets) throw noBuckets;
  const media = (await Promise.all(buckets.map((bucket) => listMedia(client, bucket.id)))).flat();
  let loaded = 0;
  // The app never overwrites a stored file, so one fetched before stays valid.
  await inParallel(media.filter((file) => !existsSync(path.join(MEDIA, file.path)) || statSync(path.join(MEDIA, file.path)).size !== file.size), async (file) => {
    const target = path.join(MEDIA, file.path);
    const { files, name } = stored(client, file.path);
    const { data, error } = await files.download(name);
    if (error) throw error;
    if (data.size !== file.size) throw new Error(`Unvollständig geladen: ${file.path}`);
    const content = Buffer.from(await data.arrayBuffer());
    assertContent(file.path, content);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(`${target}.teil`, content);
    renameSync(`${target}.teil`, target);
    loaded += 1;
  });
  const manifest: Manifest = { project, createdAt, rows: await rowsPerTable(`${plain}.gz`), media };
  writeFileSync(path.join(directory, "inhalt.json"), JSON.stringify(manifest, null, 2));
  console.log(`Sicherung ${directory}: ${Object.values(manifest.rows).reduce((sum, count) => sum + count, 0)} Zeilen in ${Object.keys(manifest.rows).length} Tabellen, ${media.length} Medien (${loaded} neu geladen, ${Math.round(media.reduce((sum, file) => sum + file.size, 0) / 1e6)} MB).`);
}

function psql(sql: string) {
  return execFileSync("docker", ["exec", "-i", `supabase_db_${PROBE_ID}`, "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
}

/**
 * Accounts and everything of CoRe. Sessions, one-time tokens and logs stay out: people sign in again anyway, and
 * production runs newer versions of Auth and Storage than the local images. The upload writes the storage tables.
 */
const isRestored = (table: string) => table.startsWith("public.") || table === "auth.users" || table === "auth.identities";

/** Restores a backup into a stack of its own beside the development stack, compares it and removes the stack again. */
async function probe(directory: string) {
  const manifest = JSON.parse(readFileSync(path.join(directory, "inhalt.json"), "utf8")) as Manifest;
  const workdir = mkdtempSync(path.join(os.tmpdir(), "core-restore-"));
  cpSync(path.join(ROOT, "supabase"), path.join(workdir, "supabase"), { recursive: true, filter: (source) => !source.includes(`${path.sep}.temp`) });
  const config = path.join(workdir, "supabase", "config.toml");
  writeFileSync(config, readFileSync(config, "utf8").replace(/^project_id = .*$/m, `project_id = "${PROBE_ID}"`).replace(/^(\w*port = )543(\d\d)$/gm, "$1553$2"));
  const removeStack = () => {
    try {
      supabase(["stop", "--workdir", workdir, "--no-backup"], true);
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  };
  // The stack holds real learning data; an interrupted rehearsal must not leave it behind.
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { removeStack(); process.exit(1); });
  try {
    supabase(["stop", "--workdir", workdir, "--no-backup"], true);
    supabase(["start", "--workdir", workdir, "--exclude", "edge-runtime,imgproxy,logflare,postgres-meta,realtime,studio,supavisor,vector,mailpit"], true);
    const tables = Object.keys(manifest.rows).filter(isRestored);
    psql(`set session_replication_role = replica; truncate ${tables.map((table) => table.split(".").map((name) => `"${name}"`).join(".")).join(", ")} cascade;`);
    const load = spawn("docker", ["exec", "-i", `supabase_db_${PROBE_ID}`, "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=terse", "--single-transaction", "-q"], { stdio: ["pipe", "ignore", "inherit"] });
    const loaded = new Promise<void>((resolve, reject) => { load.once("close", (code) => code === 0 ? resolve() : reject(new Error("Die Daten ließen sich nicht einspielen."))); });
    await Promise.all([loaded, pipeline(async function* () {
      for await (const { line, table } of dumpLines(path.join(directory, "daten.sql.gz"))) if (table === null || isRestored(table)) yield `${line}\n`;
    }, load.stdin)]);
    const counted = Object.fromEntries(psql(tables.map((table) => `select '${table}', count(*) from ${table.split(".").map((name) => `"${name}"`).join(".")};`).join("\n")).trim().split(/\r?\n/).map((line) => line.split("|")));
    const wrong = tables.filter((table) => Number(counted[table]) !== manifest.rows[table]);
    if (wrong.length) throw new Error(`Andere Zeilenzahl als in der Sicherung: ${wrong.join(", ")}`);

    const status = JSON.parse(supabase(["status", "--workdir", workdir, "--output", "json"], true)) as { API_URL: string; SERVICE_ROLE_KEY: string };
    const client = privileged(status.API_URL, status.SERVICE_ROLE_KEY);
    await inParallel(manifest.media, async (file) => {
      const content = readFileSync(path.join(MEDIA, file.path));
      assertContent(file.path, content);
      const { files, name } = stored(client, file.path);
      const { error } = await files.upload(name, content, { contentType: file.type, upsert: true });
      if (error) throw new Error(`${file.path}: ${error.message}`);
      const { data, error: unreadable } = await files.download(name);
      if (unreadable || !content.equals(Buffer.from(await data.arrayBuffer()))) throw new Error(`Nach dem Einspielen verändert: ${file.path}`);
    });
    const missing = Number(psql("select count(*) from public.media_files media where not exists (select 1 from storage.objects object where object.bucket_id = 'core-media' and object.name = media.storage_path);"));
    if (missing) throw new Error(`${missing} Medienverweise ohne Datei.`);
    console.log(`Rückspielung geprüft: ${tables.length} Tabellen mit gleicher Zeilenzahl, ${manifest.media.length} Medien mit gleichem Inhalt, kein Medienverweis ohne Datei.`);
  } finally {
    removeStack();
  }
}

const restored = argument("probe");
if (restored) await probe(path.resolve(restored));
else {
  const project = argument("projekt");
  if (!project) throw new Error("Aufruf: npm run backup:production -- --projekt=<Projekt-Ref> oder --probe=<Ordner einer Sicherung>");
  await backup(project);
}
