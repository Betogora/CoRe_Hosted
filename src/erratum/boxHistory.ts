/** A marked rectangle in CSS pixels relative to the viewport; a type alias so it fits the generated `Json` type. */
export type ErratumBox = { x: number; y: number; width: number; height: number };

/** `box` is null while no place is marked: the report then concerns the whole view. */
export interface BoxHistory {
  box: ErratumBox | null;
  past: readonly (ErratumBox | null)[];
  future: readonly (ErratumBox | null)[];
}

export const EMPTY_BOX_HISTORY: BoxHistory = { box: null, past: [], future: [] };

/** A drag shorter than this on either side is a click, not a box. */
export const MIN_BOX_SIZE = 8;

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/** The box between two viewport points, cut to the viewport; null when it is too small to be meant as a box. */
export function boxBetween(start: { x: number; y: number }, end: { x: number; y: number }, viewport: { width: number; height: number }): ErratumBox | null {
  const left = Math.round(clamp(Math.min(start.x, end.x), viewport.width));
  const top = Math.round(clamp(Math.min(start.y, end.y), viewport.height));
  const right = Math.round(clamp(Math.max(start.x, end.x), viewport.width));
  const bottom = Math.round(clamp(Math.max(start.y, end.y), viewport.height));
  if (right - left < MIN_BOX_SIZE || bottom - top < MIN_BOX_SIZE) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A new box replaces the marked one; null removes it. */
export function setBox(history: BoxHistory, box: ErratumBox | null): BoxHistory {
  return box === history.box ? history : { box, past: [...history.past, history.box], future: [] };
}

export function undoBox(history: BoxHistory): BoxHistory {
  if (!history.past.length) return history;
  return { box: history.past.at(-1) ?? null, past: history.past.slice(0, -1), future: [...history.future, history.box] };
}

export function redoBox(history: BoxHistory): BoxHistory {
  if (!history.future.length) return history;
  return { box: history.future.at(-1) ?? null, past: [...history.past, history.box], future: history.future.slice(0, -1) };
}
