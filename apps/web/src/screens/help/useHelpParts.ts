import React from "react";
import { scrollParent } from "../../ui/scrollParent.ts";
import { clearance, glide, shellHeight, stopGlide } from "./disclosure.tsx";
import { PARTS, type PartId } from "./HelpNav.tsx";

const TRAVEL_MS = 320;
/** A part is reached once its heading has come up this far, in shares of the window. */
const READING_LINE = 0.35;
const FIRST = PARTS[0].id;
export const regionOf = (element: HTMLElement) => scrollParent(element) ?? document.scrollingElement as HTMLElement;
const topOf = (element: HTMLElement) => element.getBoundingClientRect().top;

/** Scrolls until the target lies clear of the bars, for the first part to the very top; it follows a target that still moves while an answer unfolds. */
function travelTo(target: HTMLElement) {
  const region = regionOf(target);
  /** On the way down the bar of the app leaves, so the target may take its place. */
  const hides = topOf(target) > window.innerHeight * 0.4 ? shellHeight() : 0;
  glide(region, () => target.id === FIRST ? 0 : region.scrollTop + topOf(target) - clearance(target) + hides, TRAVEL_MS);
}

/** Which part the reader is in, and the way to another one. `shown` is false while a page takes the place of the parts. */
export function useHelpParts(root: React.RefObject<HTMLElement | null>, shown: boolean) {
  const [current, setCurrent] = React.useState<PartId>(FIRST);
  /** A chosen part stays marked until the reader scrolls on. */
  const chosen = React.useRef<{ at: number; until: number } | null>(null);

  function mark(id: PartId) {
    chosen.current = { at: regionOf(root.current!).scrollTop, until: performance.now() + TRAVEL_MS + 100 };
    setCurrent(id);
  }

  React.useEffect(() => {
    if (!shown) return undefined;
    chosen.current = null;
    const region = regionOf(root.current!);
    const read = () => {
      if (chosen.current) {
        if (performance.now() < chosen.current.until) { chosen.current.at = region.scrollTop; return; }
        if (Math.abs(region.scrollTop - chosen.current.at) < 24) return;
        chosen.current = null;
      }
      const line = window.innerHeight * READING_LINE;
      setCurrent(PARTS.map(({ id }) => id).filter((id) => topOf(document.getElementById(id)!) < line).at(-1) ?? FIRST);
    };
    read();
    /** Capture: the page scrolls in its own region on wide screens and with the window on the phone. */
    document.addEventListener("scroll", read, { capture: true, passive: true });
    return () => { stopGlide(); document.removeEventListener("scroll", read, { capture: true }); };
  }, [root, shown]);

  function jump(id: PartId) {
    const target = document.getElementById(id)!;
    mark(id);
    target.focus({ preventScroll: true });
    travelTo(target);
  }
  return { current, jump, mark };
}
