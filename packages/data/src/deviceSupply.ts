import { host, isOnline } from "#core/host.ts";
import { catalogMayGoOn } from "./catalogPriority.ts";
import type { WorkspaceRepository } from "./workspaceRepository.ts";

/** `texts`: every card of the account; `media`: also the files of the cards coming up. */
export type DeviceSupplyScope = "none" | "texts" | "media";

export interface SupplyMediaStore {
  /** Loads what the device lacks and marks the rest as used, so that both outlast older files when room gets scarce. */
  supplyMedia(sha1s: readonly string[]): Promise<void>;
}

const MEDIA_AHEAD_DAYS = 3;
const CARDS_PER_REQUEST = 50;
const PARALLEL_REQUESTS = 4;
/** Below the share at which the device starts to evict, or both would undo each other's work. */
const HIGHEST_STORAGE_SHARE = 0.7;

function chunk<T>(values: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size));
}

async function hasRoom() {
  const estimate = await host.navigator?.storage?.estimate?.();
  return !estimate?.usage || !estimate.quota || estimate.usage / estimate.quota < HIGHEST_STORAGE_SHARE;
}

/**
 * Fills the installed app in the background, so that learning needs no connection. Asks for the scope before every
 * step and ends early when it shrinks. Returns the scope it completed, null while the device does not know all cards yet.
 */
export async function supplyDevice({ client, repository, mediaStore, now, scope }: {
  client: any;
  repository: WorkspaceRepository;
  mediaStore: SupplyMediaStore | null;
  now: string;
  scope: () => DeviceSupplyScope;
}): Promise<DeviceSupplyScope | null> {
  if (repository.getReplicaStatus().catalogCompleteness !== "complete") return null;
  const mayGoOn = async (needed: DeviceSupplyScope) => {
    await catalogMayGoOn();
    return isOnline() && (scope() === "media" || scope() === needed) && await hasRoom();
  };
  // Before the list of all cards, which takes time on a phone.
  if (!await mayGoOn("texts")) return "none";
  const { hydrateAccountCards } = await import("./cloudRepository.ts");
  for (const group of chunk(chunk(await repository.listCardIdsWithoutBody(), CARDS_PER_REQUEST), PARALLEL_REQUESTS)) {
    if (!await mayGoOn("texts")) return "none";
    // A card deleted in the meantime is missing from the answer and leaves with the next sync.
    await Promise.all(group.map(async (ids) => repository.applyHydratedBodies(await hydrateAccountCards(client, ids), "cached")));
  }
  if (!mediaStore) return "texts";
  const until = new Date(Date.parse(now) + MEDIA_AHEAD_DAYS * 86_400_000).toISOString();
  const newCards = repository.getShellState().decks.map((deck): [string, number] => [deck.id, deck.deckSettings.newCardsPerDay * MEDIA_AHEAD_DAYS]);
  const supplied = new Set<string>();
  for (const ids of chunk(await repository.listUpcomingCardIds(newCards, until), CARDS_PER_REQUEST)) {
    if (!await mayGoOn("media")) return "texts";
    const sha1s = (await repository.loadCardBodies(ids)).flatMap((body) => body ? Object.values(body.note.media) : []).filter((sha1) => !supplied.has(sha1));
    for (const sha1 of sha1s) supplied.add(sha1);
    if (sha1s.length) await mediaStore.supplyMedia([...new Set(sha1s)]);
  }
  return "media";
}
