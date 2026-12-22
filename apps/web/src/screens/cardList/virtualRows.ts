import React from "react";

/** Offsets of `count` rows: row `index` starts at `offsets[index]`, the list is `offsets[count]` high. */
export function rowOffsets(count: number, heightAt: (index: number) => number): Float64Array {
  const offsets = new Float64Array(count + 1);
  for (let index = 0; index < count; index += 1) offsets[index + 1] = offsets[index] + heightAt(index);
  return offsets;
}

/** First and last row (inclusive) that touch `[top, bottom)`; an empty list gives `end < start`. */
export function visibleRange(offsets: Float64Array, top: number, bottom: number): { start: number; end: number } {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: -1 };
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (offsets[middle + 1] <= top) low = middle + 1;
    else high = middle;
  }
  const start = low;
  high = count - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle] < bottom) low = middle;
    else high = middle - 1;
  }
  return { start, end: Math.max(start, low) };
}

/**
 * Measured row heights; an unmeasured row assumes the first height measured for its estimate, so rows
 * that all differ from the estimate the same way recompute the offsets once instead of on every scroll.
 */
export function createRowHeights(tolerance: number) {
  // Only rows that differ from their calibrated estimate are kept, so a list of alike rows never looks up its keys.
  const sizes = new Map<string, number>();
  const calibrated = new Map<number, number>();
  const assumed = (key: string, estimate: number) => sizes.get(key) ?? calibrated.get(estimate) ?? estimate;
  return {
    assumed,
    heightAt: (keyAt: (index: number) => string, estimate: (index: number) => number) => (index: number) => {
      const estimated = estimate(index);
      return (sizes.size ? sizes.get(keyAt(index)) : undefined) ?? calibrated.get(estimated) ?? estimated;
    },
    /** `true` when the offsets must be recomputed. */
    record(key: string, estimate: number, height: number) {
      if (height <= 0 || Math.abs(assumed(key, estimate) - height) <= tolerance) return false;
      if (calibrated.has(estimate)) sizes.set(key, height);
      else calibrated.set(estimate, height);
      return true;
    },
  };
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
}

/** Window before the first layout: the screen's height covers the visible rows without laying the page out. */
const initialViewport = () => ({ top: 0, height: typeof window === "undefined" ? 900 : Math.max(900, window.screen.height) });
/** A measured height this close to the assumed one keeps the offsets: recomputing them costs a pass over every row. */
const MEASURE_TOLERANCE_PX = 0.75;

/**
 * Rendered rows carry `data-virtual-key` and are measured whenever their size changes; rows not measured yet count
 * with `estimate`.
 */
export function useVirtualRows({ count, keyAt, estimate, overscan = 800 }: {
  count: number;
  keyAt: (index: number) => string;
  estimate: (index: number) => number;
  overscan?: number;
}) {
  const listRef = React.useRef<HTMLElement | null>(null);
  const heights = React.useRef(createRowHeights(MEASURE_TOLERANCE_PX)).current;
  const [measureVersion, setMeasureVersion] = React.useState(0);
  const [viewport, setViewport] = React.useState(initialViewport);
  const offsets = React.useMemo(
    () => rowOffsets(count, heights.heightAt(keyAt, estimate)),
    // measureVersion stands for the measured heights, which live in a ref.
    [count, estimate, heights, keyAt, measureVersion],
  );

  React.useLayoutEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const list = listRef.current;
      if (!list) return;
      const parent = scrollParent(list);
      const area = parent ? parent.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const listTop = list.getBoundingClientRect().top;
      const top = Math.max(0, area.top - listTop);
      const height = Math.max(0, Math.min(area.bottom, window.innerHeight) - Math.max(area.top, 0));
      setViewport((current) => Math.abs(current.top - top) < 1 && Math.abs(current.height - height) < 1 ? current : { top, height });
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    // Reading the geometry right after the render would lay the new screen out inside its task; the frame lays it
    // out anyway.
    schedule();
    // Capturing scroll events of every element covers the page as well as the scrolling screen region.
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  // A new list first draws only the visible rows; laying out the rows around them in the same frame made it a long task.
  const [settledKeys, setSettledKeys] = React.useState<typeof keyAt | null>(null);
  React.useEffect(() => {
    if (settledKeys === keyAt) return undefined;
    const timer = window.setTimeout(() => setSettledKeys(() => keyAt), 0);
    return () => window.clearTimeout(timer);
  }, [keyAt, settledKeys]);
  const margin = settledKeys === keyAt ? overscan : 0;
  const { start, end } = visibleRange(offsets, viewport.top - margin, viewport.top + viewport.height + margin);
  const renderedEstimates = React.useRef(new Map<string, number>());
  renderedEstimates.current = new Map();
  for (let index = start; index <= Math.min(end, count - 1); index += 1) renderedEstimates.current.set(keyAt(index), estimate(index));

  // A ResizeObserver reports the sizes of the frame's own layout; measuring right after a render would force that
  // layout into the render's task.
  const observed = React.useRef<{ observer: ResizeObserver; rows: Set<Element> } | null>(null);
  React.useLayoutEffect(() => {
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.virtualKey!;
        const estimated = renderedEstimates.current.get(key);
        if (estimated !== undefined && heights.record(key, estimated, entry.borderBoxSize[0]?.blockSize ?? 0)) changed = true;
      }
      if (changed) setMeasureVersion((version) => version + 1);
    });
    observed.current = { observer, rows: new Set() };
    return () => observer.disconnect();
  }, [heights]);
  React.useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || !observed.current) return;
    const { observer, rows } = observed.current;
    const current = new Set<Element>(list.querySelectorAll("[data-virtual-key]"));
    for (const row of rows) if (!current.has(row)) observer.unobserve(row);
    for (const row of current) if (!rows.has(row)) observer.observe(row);
    observed.current.rows = current;
  });
  const total = offsets[count];
  const scrollToIndex = React.useCallback((index: number) => {
    const list = listRef.current;
    if (!list || index < 0 || index >= count) return;
    const parent = scrollParent(list);
    const rowTop = list.getBoundingClientRect().top + offsets[index];
    const rowBottom = rowTop + (offsets[index + 1] - offsets[index]);
    const area = parent ? parent.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    // A third of the area keeps the row clear of sticky headers above it.
    const margin = (area.bottom - area.top) / 3;
    if (rowTop >= area.top + margin && rowBottom <= area.bottom) return;
    const delta = rowTop - area.top - margin;
    if (parent) parent.scrollBy({ top: delta });
    else window.scrollBy({ top: delta });
  }, [count, offsets]);

  return {
    listRef,
    start,
    end: Math.min(end, count - 1),
    paddingTop: count ? offsets[start] : 0,
    paddingBottom: count ? total - offsets[Math.min(end, count - 1) + 1] : 0,
    scrollToIndex,
  };
}
