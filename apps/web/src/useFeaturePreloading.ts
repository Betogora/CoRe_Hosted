import React from "react";
import type { WorkspaceStore } from "#data/workspaceStore.ts";
import { prefetchAppView } from "./appFeatureLoading.tsx";
import { allowsBrowserSpeculativePreloading, startAdaptiveFeaturePreloading } from "./appFeaturePreload.ts";

/** Preloads the screens and tells whether hovering a control may preload what it opens. */
export function useFeaturePreloading(store: WorkspaceStore, ready: boolean) {
  const syncing = React.useCallback(() => ["saving", "pending"].includes(store.get().syncStatus.status), [store]);
  // Preloading pauses while a sync runs; following the store directly spares the app a render per status.
  React.useEffect(() => {
    if (!ready) return undefined;
    let stop: (() => void) | null = null;
    const follow = () => {
      if (syncing()) {
        stop?.();
        stop = null;
      } else stop ??= startAdaptiveFeaturePreloading({ preload: prefetchAppView });
    };
    follow();
    const unsubscribe = store.subscribe(follow);
    return () => { unsubscribe(); stop?.(); };
  }, [ready, store, syncing]);
  return () => !syncing() && allowsBrowserSpeculativePreloading();
}
