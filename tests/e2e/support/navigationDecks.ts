import { expect, type Page } from "@playwright/test";
import { addCardVariant, cardStudyFromReviewState, createBasicNote, createCoreDeck, createReviewState, setNoteMarked } from "../../../src/coreModel.ts";
import { stableId } from "../../../src/ids.ts";
import { createCoreRepository } from "../../../src/coreRepository.ts";
import type { Deck, Note } from "../../../src/coreTypes.ts";
import { seedAccountState } from "../../support/seedAccountState.ts";
import { resetToFreshLocalState, signedInTestClient } from "./appState.ts";
import { loadE2EEnvironment } from "./e2eEnvironment.ts";

export const DECK_IDS = {
  rootA: stableId("navigation-root-a"),
  childA: stableId("navigation-child-a"),
  rootB: stableId("navigation-root-b"),
  childB: stableId("navigation-child-b"),
};

export const CARD_IDS = {
  a: stableId("navigation-card-a"),
  b1: stableId("navigation-card-b-1"),
  b2: stableId("navigation-card-b-2"),
};

const SEEDED_NOTES = new Map<string, Note>();

export function card(id: string, deckId: string, front: string, back: string, options: { dueAt?: string; hasActiveVariant?: boolean; marked?: boolean } = {}) {
  const { note, cards: [created] } = createBasicNote(deckId, `<p>${front}</p>`, `<p>${back}</p>`);
  SEEDED_NOTES.set(note.id, options.marked ? setNoteMarked(note, true) : note);
  const seeded = {
    ...created,
    id,
    study: options.dueAt ? cardStudyFromReviewState(createReviewState({ state: "review", dueAt: options.dueAt, reps: 1 })) : created.study,
  };
  return options.hasActiveVariant
    ? addCardVariant(seeded, { id: stableId(`${id}-variant`), front: `${front} Variante`, back, qualityStatus: "active" })
    : seeded;
}

export function seedDecks(): Deck[] {
  return [
    createCoreDeck({ id: DECK_IDS.rootA, name: "Bereich A", hierarchyPath: ["Bereich A"], source: "manual", cards: [] }),
    createCoreDeck({
      id: DECK_IDS.childA,
      parentDeckId: DECK_IDS.rootA,
      name: "Gemeinsam",
      hierarchyPath: ["Bereich A", "Gemeinsam"],
      source: "manual",
      cards: [card(CARD_IDS.a, DECK_IDS.childA, "Karte A", "Antwort A")],
    }),
    createCoreDeck({ id: DECK_IDS.rootB, name: "Bereich B", hierarchyPath: ["Bereich B"], source: "manual", cards: [] }),
    createCoreDeck({
      id: DECK_IDS.childB,
      parentDeckId: DECK_IDS.rootB,
      name: "Gemeinsam",
      hierarchyPath: ["Bereich B", "Gemeinsam"],
      source: "manual",
      cards: [
        card(CARD_IDS.b1, DECK_IDS.childB, "Karte B1", "Antwort B1", { dueAt: "2026-08-23T12:00:00.000Z", marked: true }),
        card(CARD_IDS.b2, DECK_IDS.childB, "Karte B2", "Antwort B2", { hasActiveVariant: true }),
      ],
    }),
  ];
}

export async function seedAccount(decks: Deck[] = seedDecks(), account?: { email: string; password: string }) {
  const environment = { ...loadE2EEnvironment(), ...account };
  const { client } = await signedInTestClient(environment);
  const state = createCoreRepository().getState();
  const noteIds = new Set(decks.flatMap((deck) => deck.cards.map((seededCard) => seededCard.noteId)));
  await seedAccountState(client, {
    ...state,
    decks,
    notes: [...SEEDED_NOTES.values()].filter((note) => noteIds.has(note.id)),
    profile: { ...state.profile, email: environment.email, displayName: "CoRe E2E", onboardingComplete: true },
  }, stableId("e2e-navigation-context-reset"));
}

export async function resetToNavigationDecks(page: Page) {
  await seedAccount();
  await resetToFreshLocalState(page, { resetCloud: false });
}

export function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmenü/ });
}

export async function waitForApp(page: Page) {
  await page.getByRole("navigation", { name: /Hauptmenü/ }).waitFor({ state: "visible" });
}

export async function startDeckFromCards(page: Page, deckId: string) {
  const returnCard = new URL(page.url()).searchParams.get("card");
  const query = new URLSearchParams({ returnView: "decks", returnDeck: deckId });
  if (returnCard) query.set("returnCard", returnCard);
  await page.goto(`/decks/${encodeURIComponent(deckId)}/review?${query}`);
  await expect(page).toHaveURL(new RegExp(`/decks/${deckId}/review\\?`));
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
}
