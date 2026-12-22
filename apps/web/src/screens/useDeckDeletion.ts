import { createViewRoute } from "../appNavigation.ts";
import { useAppServices } from "../useAppServices.ts";

/** Resolves false when nothing was deleted; a view focused on a deleted deck loses that focus. */
export function useDeckDeletion() {
  const { navigation, deckCommands } = useAppServices();
  return async (deckId: string) => {
    const result = await deckCommands.deleteDeck(deckId);
    if (!result) return false;
    const current = navigation.getCurrentRoute();
    if (current.mode !== "study" && current.focusedDeckId && result.deletedDeckIds.includes(current.focusedDeckId)) {
      navigation.navigateToRoute(createViewRoute(current.viewId, { ...current, focusedDeckId: undefined, selectedCardId: undefined }), { replace: true });
    }
    return true;
  };
}
