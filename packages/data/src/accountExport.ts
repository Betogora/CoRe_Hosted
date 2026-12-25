import type { SupabaseClient } from "@supabase/supabase-js";
import { createZipWriter } from "#core/zipWriter.ts";
import { mapWithConcurrency } from "./cloudMediaStore.ts";
import { cloudTable } from "./cloudQueries.ts";
import type { Database } from "./database.types.ts";

/** What the account holds, by the file it goes into; derived counters and the anonymous feedback are not part of it. */
const TABLES = [
  ["Profil", "profiles"], ["Stapel", "decks"], ["Inhalte", "notes"], ["Karten", "cards"], ["Varianten", "card_variants"],
  ["Bewertungen", "review_events"], ["Zusammenfassungen", "learning_summaries"], ["Mindmaps", "learning_mind_maps"], ["Quizze", "learning_quizzes"],
  ["Anki-Notiztypen", "note_type_sources"], ["Anki-Felder", "note_sources"], ["Konflikte", "sync_conflicts"], ["Geräte", "sync_devices"],
] as const;
/** Columns that only repeat other ones for search and synchronization. */
const TECHNICAL_COLUMNS = ["user_id", "search_text", "search_fields", "sort_text", "prompt_keys", "sync_change_id", "revised_change_id"];
const PAGE_SIZE = 1_000;
const DOWNLOAD_CONCURRENCY = 8;
const LOCAL_BATCH = 100;

export interface AccountExportProgress { loadedBytes: number; totalBytes: number }
export interface AccountExport {
  file: Blob;
  /** Media the account lists but the cloud no longer holds. */
  missingMedia: number;
}

/** Rows as JSON text, a blob per page: the browser may keep blobs on disk, so a large account never stands in memory. */
async function readTable(client: SupabaseClient<Database>, table: string, key: "id" | "sha1", signal: AbortSignal, onRow?: (row: Record<string, unknown>) => object) {
  const pages: Blob[] = [];
  for (let cursor: unknown = null; ;) {
    const query = cloudTable(client, table).select("*").order(key).limit(PAGE_SIZE);
    const { data, error } = await (cursor === null ? query : query.gt(key, cursor)).abortSignal(signal);
    if (error) throw error;
    const rows = data as Record<string, unknown>[], lines = rows.map((row) => {
      for (const column of TECHNICAL_COLUMNS) delete row[column];
      return JSON.stringify(onRow?.(row) ?? row);
    });
    if (lines.length) pages.push(new Blob([pages.length ? ",\n" : "", lines.join(",\n")]));
    if (rows.length < PAGE_SIZE) return new Blob(["[\n", ...pages, "\n]\n"]);
    cursor = rows.at(-1)![key];
  }
}

/** Unique path for a name from the account; Windows ignores case and forbids some characters. */
function createPathNames(folder: string) {
  const taken = new Set<string>();
  return (name: string, sha1: string) => {
    const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/, "") || sha1;
    const path = taken.has(safe.toLowerCase()) ? `${sha1}-${safe}` : safe;
    taken.add(path.toLowerCase());
    return `${folder}/${path}`;
  };
}

/**
 * Everything stored in the account as one ZIP archive: the tables as JSON and all media as files. Reads the cloud, which
 * holds more than this device; `localMedia` spares downloading what is here anyway.
 */
export async function exportAccount(client: SupabaseClient<Database>, userId: string, { localMedia, onProgress, signal }: {
  localMedia: (sha1s: string[]) => Promise<Map<string, Blob>>;
  onProgress: (progress: AccountExportProgress) => void;
  signal: AbortSignal;
}): Promise<AccountExport> {
  const zip = createZipWriter(), media: Array<{ sha1: string; size: number; path: string }> = [], mediaPath = createPathNames("Medien");
  await Promise.all([
    ...TABLES.map(async ([name, table]) => zip.add(`Daten/${name}.json`, await readTable(client, table, "id", signal), { compress: true })),
    readTable(client, "media_files", "sha1", signal, ({ sha1, size, original_name, mime_type }) => {
      const entry = { sha1: String(sha1), size: Number(size), path: mediaPath(String(original_name), String(sha1)) };
      media.push(entry);
      return { sha1, original_name, mime_type, size, file: entry.path };
    }).then((list) => zip.add("Daten/Medien.json", list, { compress: true })),
  ]);

  let loadedBytes = 0, missingMedia = 0;
  const totalBytes = media.reduce((sum, entry) => sum + entry.size, 0);
  const report = (bytes: number) => onProgress({ loadedBytes: loadedBytes += bytes, totalBytes });
  report(0);
  async function download(bucket: string, name: string): Promise<Blob | null> {
    for (let attempt = 1; ; attempt += 1) {
      signal.throwIfAborted();
      // A connection lost amid the file rejects instead of returning an error.
      const { data, error } = await Promise.resolve(client.storage.from(bucket).download(`${userId}/${name}`, {}, { signal })).catch((error: Error) => ({ data: null, error }));
      if (data) return data;
      signal.throwIfAborted();
      if (/not.?found/i.test(error.message)) return null;
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
    }
  }
  for (let start = 0; start < media.length; start += LOCAL_BATCH) {
    const batch = media.slice(start, start + LOCAL_BATCH), stored = await localMedia(batch.map((entry) => entry.sha1));
    await mapWithConcurrency(batch, DOWNLOAD_CONCURRENCY, async ({ sha1, size, path }) => {
      const local = stored.get(sha1), content = local?.size === size ? local : await download("core-media", sha1);
      if (content) await zip.add(path, content);
      else missingMedia += 1;
      report(size);
    });
  }

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data: images, error } = await client.storage.from("learning-mind-map-images").list(userId, { limit: PAGE_SIZE, offset }, { signal });
    if (error) throw error;
    await mapWithConcurrency(images, DOWNLOAD_CONCURRENCY, async ({ name }) => {
      const content = await download("learning-mind-map-images", name);
      if (content) await zip.add(`Mindmap-Bilder/${name}.${content.type.split("/")[1] || "bin"}`, content);
    });
    if (images.length < PAGE_SIZE) break;
  }
  return { file: zip.finish(), missingMedia };
}
