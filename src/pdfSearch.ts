/** A text item of a PDF page as pdf.js reads it; the text layer draws one element per item, in this order. */
export interface PdfTextItem {
  str: string;
  hasEOL?: boolean;
}

/** Characters `from` to `to` (exclusive) of one text item. */
export interface PdfItemRange {
  item: number;
  from: number;
  to: number;
}

/** A hit on page `page` (from 1), possibly spread over several items. */
export interface PdfMatch {
  page: number;
  ranges: PdfItemRange[];
}

function comparable(text: string) {
  const lower = text.toLocaleLowerCase("de");
  // Offsets into the lowered text must stay offsets into the items.
  return (lower.length === text.length ? lower : text).replace(/\s/g, " ");
}

/** Every hit of `query` in reading order, ignoring case; a line break in the PDF matches a space. */
export function findPdfMatches(pages: ReadonlyArray<ReadonlyArray<PdfTextItem>>, query: string): PdfMatch[] {
  const needle = comparable(query.trim().replace(/\s+/g, " "));
  if (!needle) return [];
  const matches: PdfMatch[] = [];
  pages.forEach((items, pageIndex) => {
    const starts: number[] = [];
    let text = "";
    for (const item of items) {
      starts.push(text.length);
      text += item.str + (item.hasEOL ? "\n" : "");
    }
    const haystack = comparable(text);
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) {
      const end = at + needle.length;
      const ranges = items.flatMap((item, index) => {
        const from = Math.max(at, starts[index]) - starts[index];
        const to = Math.min(end, starts[index] + item.str.length) - starts[index];
        return from < to ? [{ item: index, from, to }] : [];
      });
      if (ranges.length) matches.push({ page: pageIndex + 1, ranges });
    }
  });
  return matches;
}
