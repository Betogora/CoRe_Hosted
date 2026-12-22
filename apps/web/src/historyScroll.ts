/** Scroll offsets of the page: the window below xl, the screen region from xl on; the other one stays 0. */
export interface ScrollOffsets {
  window: number;
  region: number;
}

export interface ScrollPage {
  read(): ScrollOffsets;
  write(offsets: ScrollOffsets): void;
  /** Runs `callback` before the next paint; returns the cancel. */
  frame(callback: () => void): () => void;
  now(): number;
  /** Calls back on the user's own scrolling input; returns the unsubscribe. */
  onUserScroll(callback: () => void): () => void;
}

/** Frames in a row the offsets have to hold before the view counts as restored. */
const HELD_FRAMES = 10;
const GIVE_UP_MS = 3000;

/**
 * Scrolls back to `target` while the view behind a history entry renders, also a list that loads late: every frame sets
 * the offsets, until they held for a few frames, the time runs out or the user scrolls. Returns the cancel.
 */
export function restoreScroll(target: ScrollOffsets, page: ScrollPage) {
  const start = page.now();
  let held = 0;
  let cancelFrame = () => {};
  let stopListening = () => {};
  const stop = () => {
    cancelFrame();
    stopListening();
  };
  const step = () => {
    page.write(target);
    const current = page.read();
    held = Math.abs(current.window - target.window) < 1 && Math.abs(current.region - target.region) < 1 ? held + 1 : 0;
    if (held >= HELD_FRAMES || page.now() - start > GIVE_UP_MS) stop();
    else cancelFrame = page.frame(step);
  };
  stopListening = page.onUserScroll(stop);
  cancelFrame = page.frame(step);
  return stop;
}

const USER_SCROLL_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** The app's page: the window, and the screen region `region` returns while it is mounted. */
export function browserScrollPage(region: () => HTMLElement | null): ScrollPage {
  return {
    read: () => ({ window: window.scrollY, region: region()?.scrollTop ?? 0 }),
    write: (offsets) => {
      window.scrollTo({ top: offsets.window, behavior: "instant" });
      const element = region();
      if (element) element.scrollTop = offsets.region;
    },
    frame: (callback) => {
      const id = window.requestAnimationFrame(callback);
      return () => window.cancelAnimationFrame(id);
    },
    now: () => performance.now(),
    onUserScroll: (callback) => {
      for (const type of USER_SCROLL_EVENTS) window.addEventListener(type, callback, { capture: true, passive: true });
      return () => {
        for (const type of USER_SCROLL_EVENTS) window.removeEventListener(type, callback, { capture: true });
      };
    },
  };
}
