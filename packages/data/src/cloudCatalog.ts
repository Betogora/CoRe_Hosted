import type { Deck } from "#core/coreTypes.ts";
import type { TagDirectoryEntry } from "#core/tagDirectory.ts";
import type { CardCatalogEntry, DeckStudySummary, NoteIndexEntry } from "#core/workspaceReplica.ts";
import { catalogMayGoOn } from "./catalogPriority.ts";
import type { CloudClient } from "./cloudQueries.ts";
import { invalidCloudResponse, requireJsonRecord, validateAccountTagRows, validateCatalogDeltaRows, type ReplicatedNoteTypeSource } from "./cloudRepositoryValidation.ts";

// Contents come before cards, so the cards of a page find the contents of the same page.
const CATALOG_TABLES = ["decks", "note_type_sources", "notes", "cards", "deck_study_summaries"] as const;
type CatalogCloudTable = typeof CATALOG_TABLES[number];

export interface CloudCatalogPage {
  table: CatalogCloudTable;
  entities: Deck[] | CardCatalogEntry[] | DeckStudySummary[] | ReplicatedNoteTypeSource[] | NoteIndexEntry[];
  cursor: number;
}

function validateCatalogDeltaResponse(value: unknown) {
  const candidate = requireJsonRecord(value, "Katalog-Delta-Antwort ist ungültig.");
  const nextCursor = Number(candidate.nextCursor);
  if (!Number.isSafeInteger(nextCursor) || nextCursor < 0 || typeof candidate.hasMore !== "boolean") throw invalidCloudResponse("Katalog-Delta-Antwort ist unvollständig.");
  const rows = new Map(Object.entries(requireJsonRecord(candidate.tables, "Katalog-Delta-Antwort ist unvollständig.")).map(([table, value]) => {
    const { columns, rows: values } = requireJsonRecord(value, "Katalog-Delta-Tabelle ist ungültig.");
    if (!CATALOG_TABLES.includes(table as CatalogCloudTable) || !Array.isArray(columns) || !columns.every((column) => typeof column === "string")
      || !Array.isArray(values) || !values.every((row) => Array.isArray(row) && row.length === columns.length)) {
      throw invalidCloudResponse("Katalog-Delta-Tabelle ist unvollständig.");
    }
    return [table as CatalogCloudTable, { columns: columns as string[], values: values as unknown[][] }];
  }));
  return { rows, nextCursor, hasMore: candidate.hasMore };
}

/** Changes per step of `list_catalog_steps`. */
const CATALOG_STEP = 1_000;
/** The largest page: more cards would exceed its 4 MiB. */
const CATALOG_STEPS_PER_PAGE = 4;
/** Enough that neither the line nor the device waits for the server. */
const CATALOG_PAGES_AT_ONCE = 3;
/** Shorter pages waste round trips, longer ones hold back what a learner waits for on the same line. */
const CATALOG_PAGE_MS = { short: 700, long: 1_500 };

async function pullCatalogDelta(client: CloudClient, cursor: number, steps: number) {
  const { data, error } = await client.rpc("pull_account_catalog_delta", { p_cursor: cursor, p_limit: steps * CATALOG_STEP, p_max_bytes: 4 * 1024 * 1024 });
  if (error) throw error;
  const delta = validateCatalogDeltaResponse(data);
  if (delta.hasMore && delta.nextCursor <= cursor) throw invalidCloudResponse("Katalog-Delta-Cursor konnte nicht fortgesetzt werden.");
  return delta;
}

/** Where every 1,000th change after the cursor ends, and the last one: the start of pages that load side by side. */
async function listCatalogSteps(client: CloudClient, cursor: number): Promise<number[]> {
  const { data, error } = await client.rpc("list_catalog_steps", { p_cursor: cursor });
  if (error) throw error;
  if (!Array.isArray(data) || !data.every((step, index) => Number.isSafeInteger(step) && step > (index ? data[index - 1] : cursor))) throw invalidCloudResponse("Katalog-Schritte sind ungültig.");
  return data;
}

/** Pages load side by side and are applied in order, so the cursor of each one stays a valid start for the next sync. */
export async function streamAccountCatalogChanges(
  client: CloudClient,
  cursor: number,
  onPage: (pages: CloudCatalogPage[]) => Promise<void>,
): Promise<number> {
  const apply = async (delta: Awaited<ReturnType<typeof pullCatalogDelta>>, from: number) => {
    if (delta.rows.size === 0 && delta.nextCursor === from) return;
    const pages: CloudCatalogPage[] = [];
    for (const table of CATALOG_TABLES) {
      pages.push({ table, entities: await validateCatalogDeltaRows(table, delta.rows.get(table) ?? { columns: [], values: [] }), cursor: delta.nextCursor });
    }
    await catalogMayGoOn();
    await onPage(pages);
  };
  // A failed page or write ends the stream; what was loaded ahead is then dropped without an unhandled rejection.
  const ahead = <T>(request: Promise<T>) => { request.catch(() => undefined); return request; };

  let next = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
  let delta = await pullCatalogDelta(client, next, 1);
  while (true) {
    const following = delta.hasMore ? ahead(listCatalogSteps(client, delta.nextCursor)) : null;
    await apply(delta, next);
    next = delta.nextCursor;
    if (!following) return next;

    const steps = await following;
    const loading: Array<{ delta: ReturnType<typeof pullCatalogDelta>; end: number }> = [];
    let requested = 0;
    let stepsPerPage = 1;
    const request = () => {
      const from = requested ? steps[requested - 1] : next;
      const count = Math.min(stepsPerPage, steps.length - requested);
      requested += count;
      const startedAt = performance.now();
      const page = pullCatalogDelta(client, from, count).then((result) => {
        const duration = performance.now() - startedAt;
        if (duration < CATALOG_PAGE_MS.short) stepsPerPage = Math.min(CATALOG_STEPS_PER_PAGE, count + 1);
        else if (duration > CATALOG_PAGE_MS.long) stepsPerPage = Math.max(1, count - 1);
        return result;
      });
      loading.push({ delta: ahead(page), end: steps[requested - 1] });
    };
    const loadAhead = () => { while (loading.length < CATALOG_PAGES_AT_ONCE && requested < steps.length) request(); };
    loadAhead();
    while (loading.length) {
      const page = loading.shift()!;
      const loaded = await page.delta;
      await catalogMayGoOn();
      loadAhead();
      // A request made since may have brought this part already, and newer: the older rows must not replace it.
      if (loaded.nextCursor > next) {
        delta = loaded;
        await apply(delta, next);
        next = delta.nextCursor;
      }
      // Long contents can fill a page before its last change.
      while (delta.hasMore && next < page.end) {
        delta = await pullCatalogDelta(client, next, 1);
        await apply(delta, next);
        next = delta.nextCursor;
      }
    }
    if (!delta.hasMore) return next;
    // Changes that came in meanwhile.
    delta = await pullCatalogDelta(client, next, 1);
  }
}

/** The cards of these decks that come next in a session, with their contents, for a device whose catalog still loads. */
export async function listStudyCatalog(client: CloudClient, deckIds: string[], cursor: number): Promise<CloudCatalogPage[]> {
  const { data, error } = await client.rpc("list_study_catalog", { p_deck_ids: deckIds });
  if (error) throw error;
  const candidate = requireJsonRecord(data, "Lernkarten-Antwort ist ungültig.");
  return Promise.all((["notes", "cards"] as const).map(async (table) => {
    const rows = (candidate[table] as unknown[] | undefined ?? []).map((row) => requireJsonRecord(row, "Lernkarten-Antwort ist unvollständig."));
    const columns = Object.keys(rows[0] ?? {});
    return { table, entities: await validateCatalogDeltaRows(table, { columns, values: rows.map((row) => columns.map((column) => row[column])) }), cursor };
  }));
}

/** `max_rows` of the Data API: it cuts longer answers off without an error. */
const DATA_API_MAX_ROWS = 1_000;

export async function listAccountTags(client: CloudClient) {
  const tags: TagDirectoryEntry[] = [];
  for (;;) {
    const { data, error } = await client.rpc("list_account_tags").range(tags.length, tags.length + DATA_API_MAX_ROWS - 1);
    if (error) throw error;
    const page = validateAccountTagRows(data ?? []);
    tags.push(...page);
    if (page.length < DATA_API_MAX_ROWS) return tags;
  }
}
