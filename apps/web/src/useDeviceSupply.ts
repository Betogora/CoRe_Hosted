import React from "react";
import type { DeviceSupplyScope } from "#data/deviceSupply.ts";
import type { Workspace } from "#data/workspace.ts";
import type { WorkspaceStore } from "#data/workspaceStore.ts";
import { platform } from "./platform.ts";

/** Until then the synced cards of other devices load when they are shown. */
const SUPPLY_AGAIN_MS = 30 * 60_000;
const RETRY_MS = 60_000;

/** Keeps the installed app filled for learning without a connection; the website supplies nothing. */
export function useDeviceSupply(workspace: Workspace | null, store: WorkspaceStore, ready: boolean) {
  React.useEffect(() => {
    if (!ready || !workspace || platform.supplyScope === null) return undefined;
    const { supplyScope } = platform;
    let active = true;
    let running = false;
    let supplied: DeviceSupplyScope = "none";
    let triedAt = 0;
    let again = 0;
    const run = async () => {
      const wanted = supplyScope();
      if (!active || running || document.hidden || wanted === "none") return;
      const enough = supplied === wanted || supplied === "media";
      const pause = triedAt + (enough ? SUPPLY_AGAIN_MS : RETRY_MS) - Date.now();
      window.clearTimeout(again);
      if (pause > 0) {
        again = window.setTimeout(follow, pause);
        return;
      }
      running = true;
      try {
        const completed = await workspace.supplyDevice(() => active && !document.hidden ? supplyScope() : "none");
        // The sync that completes the catalog changes the store.
        if (!completed) return;
        supplied = completed;
      } catch (error) {
        console.warn("Gerätevorrat nicht geladen.", error);
      } finally {
        running = false;
      }
      triedAt = Date.now();
      // Sets the next time, also when nothing else happens until then.
      follow();
    };
    const follow = () => void run();
    follow();
    const unsubscribe = store.subscribe(follow);
    window.addEventListener("online", follow);
    document.addEventListener("visibilitychange", follow);
    return () => {
      active = false;
      window.clearTimeout(again);
      unsubscribe();
      window.removeEventListener("online", follow);
      document.removeEventListener("visibilitychange", follow);
    };
  }, [ready, store, workspace]);
}
