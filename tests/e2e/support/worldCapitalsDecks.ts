import type { Page } from "@playwright/test";
import { stableId } from "../../../src/coreModel.ts";
import { readActiveAccountState } from "./appState.ts";

export const DECK_IDS = {
  root: stableId("deck_world_capitals"),
  africa: stableId("deck_world_capitals_afrika"),
  europe: stableId("deck_world_capitals_europa"),
};

export async function readAppState(page: any) {
  return readActiveAccountState(page);
}

export async function deckReviewEventCount(page: Page, deckId: string) {
  const state = await readAppState(page);
  return state.decks?.find((deck: { id: any; }) => deck.id === deckId)?.reviewEvents?.length ?? 0;
}

export function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmenü|Mobile Hauptnavigation/ }).filter({ visible: true });
}

export async function findOriginLeakBeforeReveal(page: Page) {
  return page.locator("body").evaluate((body: HTMLElement) => {
    const originTerms = /\b(?:Original(?:karte)?|Variante|Level|fsrs|Reifegrad)\b/i;
    const accessibleValues = [...body.querySelectorAll("*")].flatMap((element) => [
      element.getAttribute("aria-label"),
      element.getAttribute("title"),
      element.getAttribute("data-testid"),
    ]).filter(Boolean);
    return [body.innerText, ...accessibleValues].find((value) => originTerms.test(value ?? "")) ?? null;
  });
}
