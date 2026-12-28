import { isEmptyCardSearch, parseCardSearchQuery, type CardSearch, type CardSearchContext } from "#core/cardSearchQuery.ts";
import { createCatalogSearchIndex } from "#core/catalogSearchIndex.ts";
import { surplusDuplicateCardIds } from "#core/duplicateContents.ts";
import type { CardTableSort } from "#core/libraryModel.ts";
import { createMainThreadBudget } from "#core/mainThreadBudget.ts";
import type { CardCatalogEntry } from "#core/workspaceReplica.ts";
import type { CardPageRequest, CatalogCursor } from "../workspaceRepository.ts";
import { ENTRY_SELECT, entryFromRow, readEntries } from "./replicaRows.ts";
import { idList, type SqlDatabase, type SqlSession } from "./sqlDatabase.ts";

const PAGE_LIMIT = 50;
/** Rows read at once while the index loads; other reads and writes go in between. */
const INDEX_BATCH_SIZE = 1_000;
const BY_SORT_FIELD: CardTableSort = { field: "sortField", direction: "asc" };

/** One deck in the order of its due dates or sort fields, straight from the database. */
export async function readDeckPage(session: SqlSession, deckId: string, { cursor = null, offset = 0, limit = PAGE_LIMIT, sort = BY_SORT_FIELD }: { cursor?: CatalogCursor | null; offset?: number; limit?: number; sort?: CardTableSort }) {
  const [after, order] = sort.direction === "desc" ? ["<", "DESC"] : [">", "ASC"];
  const byDue = sort.field === "nextStudyDate";
  // The index on due dates starts with the reviewable flag, so both halves are read in order and merged.
  const half = (reviewable: 0 | 1) => `SELECT c.id AS id, c.due AS value FROM cards c WHERE c.deck_id = ? AND c.reviewable = ${reviewable}${cursor ? ` AND (c.due, c.id) ${after} (?, ?)` : ""}`;
  const params = cursor ? [deckId, cursor.sortValue, cursor.id] : [deckId];
  const source = byDue
    ? `${half(0)} UNION ALL ${half(1)}`
    : `SELECT c.id AS id, coalesce(n.sort_text, '') AS value FROM cards c LEFT JOIN notes n ON n.id = c.note_id WHERE c.deck_id = ?${cursor ? ` AND (coalesce(n.sort_text, ''), c.id) ${after} (?, ?)` : ""}`;
  const rows = await session.all(`${source} ORDER BY value ${order}, id ${order} LIMIT ? OFFSET ?`, [...params, ...(byDue ? params : []), limit + 1, offset]);
  const page = rows.slice(0, limit);
  const entries = await readEntries(session, page.map(([id]) => id as string));
  const last = page.at(-1);
  const hasMore = rows.length > limit;
  return {
    items: page.map(([id]) => entries.get(id as string)!),
    hasMore,
    nextCursor: hasMore && last ? { sortValue: last[1] as string, id: last[0] as string } : null,
  };
}

/**
 * Searches run over an in-memory copy of the catalog. Writes only name the changed cards and contents; the copy catches up
 * before the next search.
 */
export function createReplicaSearch(database: SqlDatabase) {
  let index = createCatalogSearchIndex();
  let ready = false;
  let resets = 0;
  let loading: Promise<void> | null = null;
  const changedCards = new Set<string>();
  const changedNotes = new Set<string>();

  const load = async () => {
    // A new index fills in slices and replaces the old one at once, as a half-filled index must not be read.
    const next = createCatalogSearchIndex();
    const startedAfter = resets;
    const pause = createMainThreadBudget();
    let after = 0;
    while (true) {
      const rows = await database.read((session) => session.all(`${ENTRY_SELECT.replace("SELECT ", "SELECT c.rid, ")} WHERE c.rid > ? ORDER BY c.rid LIMIT ?`, [after, INDEX_BATCH_SIZE]));
      for (const [, ...row] of rows) {
        await pause();
        next.put(entryFromRow(row));
      }
      if (rows.length < INDEX_BATCH_SIZE) break;
      after = rows.at(-1)![0] as number;
    }
    index = next;
    ready = resets === startedAfter;
  };
  const ensure = async () => {
    while (!ready) await (loading ??= load().finally(() => { loading = null; }));
    // Requested after every earlier write, so their changes are known when this read starts.
    await database.read(async (session) => {
      if (!changedCards.size && !changedNotes.size) return;
      const cardIds = [...changedCards];
      const noteIds = [...changedNotes];
      const rows = await session.all(`${ENTRY_SELECT} WHERE c.id IN (SELECT value FROM json_each(?)) OR c.note_id IN (SELECT value FROM json_each(?))`, [idList(cardIds), idList(noteIds)]);
      const known = new Set(rows.map((row) => row[0] as string));
      for (const id of cardIds) {
        if (!known.has(id)) index.remove(id);
        changedCards.delete(id);
      }
      for (const row of rows) index.put(entryFromRow(row));
      for (const id of noteIds) changedNotes.delete(id);
    });
  };
  const listAll = async (scope: readonly string[], query: CardSearch, sort: CardTableSort, context: CardSearchContext | undefined) => {
    await ensure();
    return (await index.slice(query, sort, context, scope, 0, Number.MAX_SAFE_INTEGER)).items;
  };

  return {
    changed(cardIds: Iterable<string>, noteIds: Iterable<string>) {
      for (const id of cardIds) changedCards.add(id);
      for (const id of noteIds) changedNotes.add(id);
    },
    /** Some changes are unknown; the next search loads the catalog again. */
    reset() {
      resets += 1;
      ready = false;
    },
    prepare: ensure,
    /** The index answers any page at once; a single deck without a search does not wait until it is loaded. */
    async listPage(deckIds: readonly string[], { page = 0, pageSize = PAGE_LIMIT, query = "", sort = BY_SORT_FIELD, searchContext }: CardPageRequest = {}): Promise<{ items: CardCatalogEntry[]; page: number; pageSize: number; totalCount: number; hasMore: boolean }> {
      const requestedPage = Math.max(0, Math.floor(page));
      const offset = requestedPage * pageSize;
      const result = async (items: CardCatalogEntry[], totalCount: number) => ({ items, page: requestedPage, pageSize, totalCount, hasMore: offset + pageSize < totalCount });
      if (deckIds.length === 1 && !ready && sort.field !== "variants" && isEmptyCardSearch(parseCardSearchQuery(query))) {
        return database.read(async (session) => {
          const [[totalCount]] = await session.all("SELECT count(*) FROM cards WHERE deck_id = ?", [deckIds[0]]);
          return result((await readDeckPage(session, deckIds[0], { offset, limit: pageSize, sort })).items, totalCount as number);
        });
      }
      await ensure();
      const slice = await index.slice(query, sort, searchContext, deckIds, offset, pageSize);
      return result(slice.items, slice.totalCount);
    },
    async listCardIds(scope: readonly string[], { query = "", searchContext, sort = BY_SORT_FIELD }: { query?: CardSearch; searchContext?: CardSearchContext; sort?: CardTableSort } = {}) {
      return (await listAll(scope, query, sort, searchContext)).map((entry) => entry.id);
    },
    async listSurplusDuplicateIds(scope: readonly string[], { query, searchContext }: { query: string; searchContext?: CardSearchContext }) {
      return surplusDuplicateCardIds(await listAll(scope, query, BY_SORT_FIELD, searchContext));
    },
  };
}
