import { withClass } from "./cardTypography.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";

/**
 * How the CoRe design sets the tables of a card: fine lines between the rows instead of a grid, a clear head and columns
 * of numbers to the right. Every inline style of the author's wins, and a table with lines or grounds of its own keeps
 * its inner space all around. What is wider than the card scrolls and fades out at its end while more follows.
 */

const HEAD = "core-table-head";
const NUMBER = "core-table-number";
const FRAMED = ':is([style*="border"],[style*="background"])';
/** Its first and last cells stand at its edges: below a cell over several rows the first one of a row does not. */
const PLAIN = `table:not(${FRAMED},:has(${FRAMED}:is(tr,td,th),[rowspan]))`;

export const CORE_TABLE_CSS = `
  table{display:block;width:fit-content;max-width:100%;margin:1rem 0;overflow-x:auto;border-collapse:collapse;font-size:min(1em,1.0625rem);line-height:1.45;overflow-wrap:normal}
  caption{padding-bottom:.5rem;color:var(--core-text-muted);font-size:.875rem;font-weight:600;text-align:left}
  td,th{padding:.5rem .75rem;text-align:left;vertical-align:top}
  th{font-weight:600}
  tr:not(:first-child)>:is(td,th),:is(thead,tbody)~:is(tbody,tfoot)>tr>:is(td,th){border-top:1px solid var(--core-border)}
  .${HEAD}{border-bottom:2px solid var(--core-border-interactive);font-weight:700;vertical-align:bottom}
  .${HEAD} :is(b,strong){font-weight:inherit}
  .${NUMBER}{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
  .${HEAD}.${NUMBER}{white-space:normal}
  :is(table,thead,tbody,tfoot,tr)[style*="text-align"] :is(td,th){text-align:inherit}
  ${PLAIN}>*>tr>:first-child{padding-inline-start:0}
  ${PLAIN}>*>tr>:last-child{padding-inline-end:0}
  :is(td,th)>:first-child{margin-top:0}
  :is(td,th)>:last-child{margin-bottom:0}
  :is(td,th)>:is(ul,ol){padding-inline-start:1.25rem}
  @supports (animation-timeline:scroll()){
    table:not([dir="rtl"],[dir="rtl"] *){animation:core-table-more linear;animation-timeline:scroll(self inline)}
    @keyframes core-table-more{0%,90%{mask-image:linear-gradient(to right,#000 calc(100% - 1.25rem),transparent)}100%{mask-image:linear-gradient(to right,#000 100%,transparent)}}
  }
`;

const TABLE_TAG = /<(\/?)(table|thead|tbody|tfoot|tr|t[dh])\b((?:"[^"]*"|[^<>"])*)>/gi;
const TAG = /<(?:"[^"]*"|[^<>"])*>/g;
/** `60`, `3.600`, `0,5`, `< 5 %`; neither `007` nor `120/80`, which are no amounts to compare digit by digit. */
const AMOUNT = /^(?:[<>≤≥≈~±+−–-]\s*)?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:[.,'’\s]\d{3})+)(?:[.,]\d+)?\s*[%‰°]?$/;
/** Shown without text, and what a deletion hides must not tell by the place of its column. */
const SHOWS = /<(?:img|svg|math|audio|video|table)\b/i;
const DELETION = "core-active-cloze";
const BOLD = /<(b|strong)\b[^<>]*>[^]*?<\/\1>/gi;
/** Wider than any table to read; a card may ask for millions of columns. */
const MOST_COLUMNS = 100;

interface Cell { at: number; from: number; to: number; tag: string; attributes: string; column: number; span: number; nested?: boolean }
interface Row { head: boolean; cells: Cell[] }
interface Table { aligned: boolean; head: boolean; rows: Row[]; open: Cell | null; /** The row up to which a cell from above fills a column. */ filled: number[] }

const cellText = (html: string) => decodeHtmlEntities(html.replace(TAG, "").replace(/&nbsp;/g, " ")).trim();

function headRows(html: string, { rows }: Table): Row[] {
  const marked = rows.filter((row) => row.head);
  const [first, second] = rows;
  if (marked.length || !second) return marked;
  const emptyCorner = (cell: Cell, index: number) => index === 0 && !cell.nested &&
    !SHOWS.test(html.slice(cell.from, cell.to)) && !cellText(html.slice(cell.from, cell.to));
  if (first.cells.some((cell) => cell.tag === "th") && first.cells.every((cell, index) =>
    cell.tag === "th" || emptyCorner(cell, index))) return [first];
  // The editors of Anki know no head cells: authors set the first row in bold.
  const bold = (cell: Cell, index: number) => {
    if (cell.nested) return false;
    const inner = html.slice(cell.from, cell.to);
    if (inner.includes(DELETION) || SHOWS.test(inner)) return false;
    if (!cellText(inner)) return index === 0;
    return /font-weight:\s*(?:bold|[6-9]00)/i.test(cell.attributes) || (inner.length < 2_000 && !cellText(inner.replace(BOLD, "")));
  };
  return first.cells.length > 1 && first.cells.every(bold) && !second.cells.every(bold) ? [first] : [];
}

/** The marks of one table: its head and, head included, the columns that hold nothing but numbers. */
function tableMarks(html: string, table: Table): Array<{ cell: Cell; name: string }> {
  const heads = new Set(headRows(html, table));
  const amounts = new Map<number, number>();
  for (const row of table.aligned ? [] : table.rows) for (const { column, span, attributes, from, to, nested } of row.cells) {
    if (span > 1) continue;
    if (nested || /text-align/i.test(attributes)) {
      amounts.set(column, Number.NEGATIVE_INFINITY);
      continue;
    }
    const inner = html.slice(from, to);
    if (heads.has(row) || inner.includes(DELETION)) continue;
    const text = cellText(inner);
    if (SHOWS.test(inner) || /text-align/i.test(inner)) amounts.set(column, Number.NEGATIVE_INFINITY);
    else if (AMOUNT.test(text)) amounts.set(column, (amounts.get(column) ?? 0) + 1);
    else if (text && !/^[-–—]$/.test(text)) amounts.set(column, Number.NEGATIVE_INFINITY);
  }
  return table.rows.flatMap((row) => row.cells.flatMap((cell) => {
    const names = [heads.has(row) ? HEAD : "", cell.span === 1 && (amounts.get(cell.column) ?? 0) > 1 ? NUMBER : ""].filter(Boolean);
    return names.length ? [{ cell, name: names.join(" ") }] : [];
  }));
}

/** Marks the heads and the columns of numbers in the tables of a rendered card. */
export function markTables(html: string): string {
  const open: Table[] = [];
  const marks: Array<{ cell: Cell; name: string }> = [];
  for (const match of html.matchAll(TABLE_TAG)) {
    const [whole, closing, name, attributes] = match;
    const tag = name.toLowerCase();
    if (tag === "table" && !closing) {
      // Reading nested cells again at each outer level would be quadratic.
      const parent = open.at(-1)?.open;
      if (parent) parent.nested = true;
      open.push({ aligned: /text-align/i.test(attributes), head: false, rows: [], open: null, filled: [] });
      continue;
    }
    const table = open.at(-1);
    if (!table) continue;
    // Every tag of a table's own ends the cell before it, whose end tag may be missing.
    if (table.open) table.open.to = match.index;
    table.open = null;
    if (closing) {
      if (tag === "table") {
        open.pop();
        for (const mark of tableMarks(html, table)) marks.push(mark);
      } else if (tag === "thead") table.head = false;
      continue;
    }
    if (tag !== "td" && tag !== "th") {
      if (/text-align/i.test(attributes)) table.aligned = true;
      if (tag === "tr") table.rows.push({ head: table.head, cells: [] });
      else table.head = tag === "thead";
      continue;
    }
    if (!table.rows.length) table.rows.push({ head: table.head, cells: [] });
    const row = table.rows.length - 1;
    const size = (side: string) => Math.max(1, Number(new RegExp(`\\s${side}="(\\d+)"`, "i").exec(attributes)?.[1] ?? 1));
    const previous = table.rows[row].cells.at(-1);
    let column = previous ? previous.column + previous.span : 0;
    while (table.filled[column] > row) column += 1;
    const span = Math.min(size("colspan"), MOST_COLUMNS);
    const until = row + size("rowspan");
    if (column < MOST_COLUMNS) for (let index = column; index < column + span; index += 1) table.filled[index] = until;
    const cell: Cell = { at: match.index, from: match.index + whole.length, to: html.length, tag, attributes, column, span };
    table.open = cell;
    table.rows[row].cells.push(cell);
  }
  let output = "";
  let at = 0;
  for (const { cell, name } of marks.sort((a, b) => a.cell.at - b.cell.at)) {
    output += `${html.slice(at, cell.at + 3)}${withClass(cell.attributes, name)}>`;
    at = cell.from;
  }
  return output + html.slice(at);
}
