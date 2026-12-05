/** A marked rectangle in CSS pixels relative to the viewport; a type alias so it fits the generated `Json` type. */
export type ErratumBox = { x: number; y: number; width: number; height: number };

export interface BoxHistory {
  boxes: readonly ErratumBox[];
  past: readonly (readonly ErratumBox[])[];
  future: readonly (readonly ErratumBox[])[];
}

export const EMPTY_BOX_HISTORY: BoxHistory = { boxes: [], past: [], future: [] };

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

function commit(history: BoxHistory, boxes: readonly ErratumBox[]): BoxHistory {
  return { boxes, past: [...history.past, history.boxes], future: [] };
}

export function addBox(history: BoxHistory, box: ErratumBox): BoxHistory {
  return commit(history, [...history.boxes, box]);
}

/** Boxes are told apart by identity, which undo and redo keep. */
export function removeBox(history: BoxHistory, box: ErratumBox): BoxHistory {
  return history.boxes.includes(box) ? commit(history, history.boxes.filter((candidate) => candidate !== box)) : history;
}

export function undoBoxes(history: BoxHistory): BoxHistory {
  const previous = history.past.at(-1);
  return previous ? { boxes: previous, past: history.past.slice(0, -1), future: [...history.future, history.boxes] } : history;
}

export function redoBoxes(history: BoxHistory): BoxHistory {
  const next = history.future.at(-1);
  return next ? { boxes: next, past: [...history.past, history.boxes], future: history.future.slice(0, -1) } : history;
}
