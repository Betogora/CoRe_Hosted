import type { Card, Deck, Note } from "#core/coreTypes.ts";

/** Kept here so the local repository does not pull the cloud sync engine into the start bundle. */
export const SYNC_MUTATION_TYPES = Object.freeze({
  profilePatch: "profile-patch",
  entityMutation: "entity-mutation",
  reviewAtomic: "review-atomic",
  reviewUndo: "review-undo",
  deckCommand: "deck-command",
});

interface RevisionedEntity {
  id: string;
  revision?: number;
  updatedAt?: string;
  deletedAt?: string | null;
}

interface EntityMutationGraph {
  decks?: Deck[];
  notes?: Note[];
  cards?: Card[];
}

function changed(previous: RevisionedEntity | undefined, next: RevisionedEntity) {
  return !previous || previous !== next && (
    previous.revision !== next.revision
    || previous.updatedAt !== next.updatedAt
    || previous.deletedAt !== next.deletedAt
  );
}

/**
 * An entity mutation names its entity only; the sync reads the current values from the replica when it sends them. A
 * removal carries its time, as the removed entity leaves the replica.
 */
export interface EntityMutationPayload {
  tombstone?: true;
  deletedAt?: string;
}

function entityMutation(table: string, entity: RevisionedEntity, previous?: RevisionedEntity) {
  if (entity.deletedAt) return tombstoneMutation(table, entity, entity.deletedAt, previous?.revision ?? null);
  return {
    type: SYNC_MUTATION_TYPES.entityMutation,
    table,
    entityId: entity.id,
    baseRevision: previous?.revision ?? null,
    payload: {} as EntityMutationPayload,
  };
}

export function insertEntityMutation(table: string, entityId: string) {
  return {
    type: SYNC_MUTATION_TYPES.entityMutation,
    table,
    entityId,
    baseRevision: null,
    payload: {} as EntityMutationPayload,
  };
}

export function tombstoneMutation(table: string, entity: RevisionedEntity, deletedAt = new Date().toISOString(), baseRevision: number | null = entity.revision ?? 1) {
  return {
    type: SYNC_MUTATION_TYPES.entityMutation,
    table,
    entityId: entity.id,
    baseRevision,
    payload: { tombstone: true, deletedAt } as EntityMutationPayload,
  };
}

function deckEntity(deck: Deck) {
  const { cards: _cards, reviewEvents: _events, ...entity } = deck;
  return entity;
}

function cardEntity(card: Card) {
  const { variants: _variants, ...entity } = card;
  return entity;
}

function byId<T extends { id: string }>(items: T[] = []) {
  return new Map(items.map((item) => [item.id, item]));
}

export function planEntityMutations(previous: EntityMutationGraph = {}, next: EntityMutationGraph = {}) {
  const mutations: any[] = [];
  const plan = <T extends RevisionedEntity>(table: string, before: T[], after: T[], project: (item: T) => RevisionedEntity = (item) => item) => {
    const beforeById = byId(before);
    const afterIds = new Set(after.map((item) => item.id));
    for (const item of before) if (!afterIds.has(item.id)) mutations.push(tombstoneMutation(table, item));
    for (const item of after) {
      const old = beforeById.has(item.id) ? project(beforeById.get(item.id)!) : undefined;
      const entity = project(item);
      if (changed(old, entity)) mutations.push(entityMutation(table, entity, old));
    }
  };

  plan("decks", previous.decks ?? [], next.decks ?? [], (deck) => deckEntity(deck as Deck));
  plan("notes", previous.notes ?? [], next.notes ?? []);
  plan("cards", previous.cards ?? [], next.cards ?? [], (card) => cardEntity(card as Card));
  plan(
    "card_variants",
    (previous.cards ?? []).flatMap((card) => card.variants),
    (next.cards ?? []).flatMap((card) => card.variants),
  );
  return mutations;
}

export function planNoteGraphMutations(changes: ReadonlyArray<{ previous: { note: Note; cards: Card[] } | null; next: { note: Note; cards: Card[] } }>) {
  return planEntityMutations(
    { notes: changes.flatMap(({ previous }) => previous ? [previous.note] : []), cards: changes.flatMap(({ previous }) => previous?.cards ?? []) },
    { notes: changes.map(({ next }) => next.note), cards: changes.flatMap(({ next }) => next.cards) },
  );
}
