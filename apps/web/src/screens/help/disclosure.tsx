import React from "react";
import { flushSync } from "react-dom";
import { scrollParent } from "../../ui/scrollParent.ts";

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** As long as the panels take to unfold in help.css. */
const UNFOLD_MS = 300;

/** The questions below „Nachschlagen“; the first two have an address of their own. */
export type EntryId = "pruefungssitzung" | "kartenverwaltung" | "aendern" | "ueben" | "tasten";
export const headId = (id: EntryId) => `core-help-${id}`;
const panelId = (id: EntryId) => `core-help-${id}-answer`;

export const shellHeight = () => Number.parseFloat(document.documentElement.style.getPropertyValue("--shell-height")) || 0;

/** How far below the top edge an element has to stay to be clear of the bars above it. */
export function clearance(element: HTMLElement) {
  return shellHeight() + Number.parseFloat(getComputedStyle(element).scrollMarginTop);
}

/** Applies a change while `anchor` stays where it is on screen, however much closes above it. */
export function keepInPlace(anchor: HTMLElement, change: () => void) {
  const before = anchor.getBoundingClientRect().top;
  flushSync(change);
  (scrollParent(anchor) ?? window).scrollBy({ top: anchor.getBoundingClientRect().top - before, behavior: "instant" });
}

/** Movements the reader takes over end at once; so does one whose view is gone. */
let running: AbortController | null = null;
export const stopGlide = () => running?.abort();

/** Scrolls to `end`, which may still move on the way. `tail` keeps it there a little longer. */
export function glide(region: Element, end: () => number, duration: number, tail = 0) {
  stopGlide();
  const own = running = new AbortController();
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) window.addEventListener(type, stopGlide, { capture: true, passive: true, signal: own.signal });
  const start = region.scrollTop;
  const began = performance.now();
  const length = reducedMotion() ? 0 : duration;
  const step = (now: number) => {
    if (own.signal.aborted) return;
    const share = length ? Math.min(1, Math.max(0, now - began) / length) : 1;
    region.scrollTop = start + (end() - start) * (1 - (1 - share) ** 3);
    if (share < 1 || now - began < length + tail) requestAnimationFrame(step);
    else own.abort();
  };
  requestAnimationFrame(step);
}

/** Moves a head up while its answer unfolds: as far as the answer needs, at most to the top. */
export function bringUp(head: HTMLElement) {
  const region = scrollParent(head) ?? document.scrollingElement!;
  const { top, bottom } = head.getBoundingClientRect();
  const answer = document.getElementById(`${head.id}-answer`)?.firstElementChild?.scrollHeight ?? 0;
  /** 96 px keep the answer clear of the navigation at the bottom of the phone. */
  const room = top - clearance(head);
  /** On a longer way down the bar of the app leaves, and the head may take its place below the tabs. */
  const hides = room > 96 ? shellHeight() : 0;
  const margin = Math.min(room + hides, bottom + answer + 96 - window.innerHeight);
  if (margin <= 0) return;
  const end = region.scrollTop + margin;
  /** A little longer: only the fully unfolded page is long enough for the last entries. */
  glide(region, () => end, UNFOLD_MS, 60);
}

export interface Opener { open: EntryId | null; toggle: (id: EntryId) => void }

export function headProps(id: EntryId, { open, toggle }: Opener) {
  return { id: headId(id), type: "button" as const, "aria-expanded": open === id, "aria-controls": panelId(id), onClick: () => toggle(id) };
}

/** Unfolds by its height alone. When another panel opens instead, this one is gone at once, so two answers never show through each other. */
export function Panel({ id, opener, children }: { id: EntryId; opener: Opener; children: React.ReactNode }) {
  const open = opener.open === id;
  const [previous, setPrevious] = React.useState(opener.open);
  const [leaving, setLeaving] = React.useState(false);
  const [swapped, setSwapped] = React.useState(false);
  if (previous !== opener.open) {
    setPrevious(opener.open);
    setLeaving(previous === id && opener.open === null && !reducedMotion());
    setSwapped(open && previous !== null);
  }
  React.useEffect(() => {
    if (!leaving) return undefined;
    const timer = window.setTimeout(() => setLeaving(false), UNFOLD_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  return (
    <div id={panelId(id)} role="region" aria-labelledby={headId(id)} className="core-help-fold" data-open={open ? "" : undefined} data-swapped={swapped ? "" : undefined} inert={!open}>
      <div>
        {open || leaving ? (
          <div className="core-help-panel">{children}</div>
        ) : null}
      </div>
    </div>
  );
}

/** Question on the left, answer on the right; on the phone one after the other. */
export function Answer({ question, children }: { question: React.ReactNode; children: React.ReactNode }) {
  return <div className="core-help-answer">{typeof question === "string" ? <h5 className="core-help-subtitle">{question}</h5> : question}<div className="core-help-answer-body">{children}</div></div>;
}
