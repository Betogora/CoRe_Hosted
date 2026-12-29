import type { Deck } from "#core/coreTypes.ts";
import { hitStudyQuery } from "#core/hitStudySession.ts";
import { createCardSearchContext, type LibraryOptions } from "#core/libraryModel.ts";
import type { WorkspaceHydrationService } from "#data/workspaceHydrationService.ts";

/** Often forgotten and not yet safe; cards answered today wait until tomorrow. Imported cards may lack a durability, so it only rules out. */
export const HARD_CARDS_QUERY = hitStudyQuery("prop:lapses>=3 prop:ivl<21 -prop:s>=21 -rated:1");

/** Card ids, earliest due first. */
export function listHardCards(hydration: Pick<WorkspaceHydrationService, "listCardIds">, decks: Deck[], options: LibraryOptions): Promise<string[]> {
  return hydration.listCardIds({ deckIds: decks.map((deck) => deck.id), query: HARD_CARDS_QUERY, searchContext: createCardSearchContext(HARD_CARDS_QUERY, decks, options), sort: { field: "nextStudyDate", direction: "asc" } });
}
