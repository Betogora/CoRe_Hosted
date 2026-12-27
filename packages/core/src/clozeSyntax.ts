/** One Anki cloze deletion `{{c1,2::text::hint}}`; `end` is the index after its closing braces. */
export interface ClozeToken { text: string; hint: string; ordinals: number[]; end: number }

export const isClozeOpening = (value: string, cursor: number) => value.startsWith("{{", cursor) && /^\{\{c\d+(?:,\d+)*::/i.test(value.slice(cursor));

/** Index of the next opening from `cursor` on, or -1. */
export function nextCloze(value: string, cursor: number): number {
  let start = value.indexOf("{{", cursor);
  while (start >= 0 && !isClozeOpening(value, start)) start = value.indexOf("{{", start + 1);
  return start;
}

/** The deletion starting at `start`, nested deletions included in its text; null when no `}}` closes it. */
export function clozeAt(value: string, start: number): ClozeToken | null {
  const opening = value.slice(start).match(/^\{\{c(\d+(?:,\d+)*)::/i);
  if (!opening) return null;
  const textStart = start + opening[0].length;
  const ordinals = opening[1].split(",").map(Number);
  let braces = 0;
  let hintStart = -1;
  // A deletion inside the hint ends it and belongs to the text again.
  let hintEnd = -1;
  for (let cursor = textStart; cursor < value.length; cursor += 1) {
    // A backslash never hides an opening: cards are made for every one.
    if (value[cursor] === "\\" && !isClozeOpening(value, cursor + 1)) { cursor += 1; continue; }
    if (isClozeOpening(value, cursor)) {
      const child = clozeAt(value, cursor);
      if (!child) return null;
      if (hintStart >= 0 && hintEnd < 0) hintEnd = cursor;
      cursor = child.end - 1;
      continue;
    }
    if (braces === 0 && value.startsWith("}}", cursor)) {
      if (hintStart < 0) return { text: value.slice(textStart, cursor), hint: "", ordinals, end: cursor + 2 };
      const rest = hintEnd < 0 ? cursor : hintEnd;
      return { text: value.slice(textStart, hintStart) + value.slice(rest, cursor), hint: value.slice(hintStart + 2, rest), ordinals, end: cursor + 2 };
    }
    if (braces === 0 && hintStart < 0 && value.startsWith("::", cursor)) { hintStart = cursor; cursor += 1; }
    else if (value[cursor] === "{") braces += 1;
    else if (value[cursor] === "}" && braces > 0) braces -= 1;
  }
  // Cards are made by Anki's rule, which counts only openings and `}}` and knows neither escapes nor braces; a deletion
  // this reading leaves open closes by that rule, so the gap of its card is shown.
  let depth = 0;
  let hint = -1;
  for (let cursor = textStart; cursor < value.length; cursor += 1) {
    const nested = isClozeOpening(value, cursor) ? value.slice(cursor).match(/^\{\{c\d+(?:,\d+)*::/i) : null;
    if (nested) { depth += 1; cursor += nested[0].length - 1; continue; }
    if (value.startsWith("}}", cursor)) {
      if (depth === 0) return { text: value.slice(textStart, hint < 0 ? cursor : hint), hint: hint < 0 ? "" : value.slice(hint + 2, cursor), ordinals, end: cursor + 2 };
      depth -= 1;
      cursor += 1;
    } else if (depth === 0 && hint < 0 && value.startsWith("::", cursor)) {
      hint = cursor;
      cursor += 1;
    }
  }
  return null;
}

/**
 * Rewrites every deletion of `value` with `replace(token, inner)`, where `inner` is its already rewritten text.
 * Text outside deletions stays as it is; returns null when a deletion is not closed.
 */
export function mapClozes(value: string, replace: (token: ClozeToken, inner: string) => string): string | null {
  let output = "";
  let cursor = 0;
  for (let start = nextCloze(value, 0); start >= 0; start = nextCloze(value, cursor)) {
    const token = clozeAt(value, start);
    if (!token) return null;
    output += value.slice(cursor, start);
    const inner = mapClozes(token.text, replace);
    if (inner === null) return null;
    output += replace(token, inner);
    cursor = token.end;
  }
  return output + value.slice(cursor);
}

/**
 * Closes the deletions that Anki's rule finds open, as in `{{c8::word}`: at the single brace, otherwise before the next
 * tag or deletion. Without a text of its own the opening goes.
 */
export function closeClozes(value: string): string {
  if (!value.includes("{{")) return value;
  const open: { index: number; length: number }[] = [];
  for (const token of value.matchAll(/\{\{c\d+(?:,\d+)*::|\}\}/gi)) {
    if (token[0] === "}}") open.pop();
    else open.push({ index: token.index, length: token[0].length });
  }
  let closed = "";
  let cursor = 0;
  const limit = /\}|<|\{\{c\d|$/gi;
  for (const { index, length } of open) {
    const start = index + length;
    limit.lastIndex = start;
    const end = limit.exec(value)!.index;
    closed += end === start ? value.slice(cursor, index) : `${value.slice(cursor, end)}}}`;
    cursor = end > start && value[end] === "}" ? end + 1 : end;
  }
  return closed + value.slice(cursor);
}
