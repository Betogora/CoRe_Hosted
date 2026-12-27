import { damagedPackage, unsupportedPackage } from "./zipReader.ts";

export type SqliteRow = Record<string, unknown>;

/** Every runtime has it, but only the browser's type library, which the packages leave out, describes it. */
declare const WebAssembly: {
  compile(bytes: Uint8Array): Promise<object>;
  instantiate(module: object, imports: object): Promise<{ exports: unknown }>;
};

interface AnkiCollectionExports {
  memory: { buffer: ArrayBuffer };
  allocate(length: number): number;
  release(pointer: number, length: number): void;
  result_pointer(): number;
  result_length(): number;
  append(pointer: number, length: number): number;
  append_zstd(pointer: number, length: number): number;
  unpack_zstd(pointer: number, length: number, limit: number): number;
  open(): number;
  read_table(pointer: number, length: number): number;
  select(pointer: number, notes: number, cards: number, reviews: number): number;
  next_batch(): number;
  count(table: number): number;
}

/** Columns of the three large tables that the import reads; the first one is the row's id, the second its owner. */
const NOTE_COLUMNS = ["id", "guid", "mid", "mod", "tags", "flds"];
const CARD_COLUMNS = ["id", "nid", "did", "ord", "type", "queue", "due", "ivl", "factor", "reps", "lapses", "odue", "odid", "flags", "data"];
const REVIEW_COLUMNS = ["id", "cid", "cardId", "ease", "ivl", "lastIvl", "last_ivl", "factor", "time", "type"];
const MAX_FILE_BYTES = 512 * 1024 ** 2;
const enum Kind { Missing, Null, Number, BigInteger, Text, Blob }

const textDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
let compiled: Promise<object> | null = null;
/** The module reports limits as text like every other error, but such a package is not damaged. */
const OVERSIZED = /größer als|entpackt zu groß|Arbeitsspeicher/;

async function instantiate() {
  compiled ??= import("./ankiCollectionBinary.ts").then(({ ANKI_COLLECTION_WASM }) => WebAssembly.compile(Uint8Array.from(atob(ANKI_COLLECTION_WASM), (character) => character.charCodeAt(0))));
  const wasm = (await WebAssembly.instantiate(await compiled, {})).exports as AnkiCollectionExports;
  // Addresses from 2 GiB on arrive as negative numbers.
  const result = () => new Uint8Array(wasm.memory.buffer, wasm.result_pointer() >>> 0, wasm.result_length());
  /** The module stops only when memory runs out; its own errors arrive as messages. */
  const call = (work: () => number) => {
    let status: number;
    try {
      status = work();
    } catch (error) {
      throw new Error("Für dieses Anki-Paket reicht der Arbeitsspeicher nicht.", { cause: error });
    }
    if (!status) {
      const reason = textDecoder.decode(result());
      if (reason.startsWith("SQLite-Seitentyp")) throw unsupportedPackage();
      throw OVERSIZED.test(reason) ? new Error(reason) : damagedPackage(reason.replace(/\.$/, ""));
    }
    return status;
  };
  const withBytes = (bytes: Uint8Array, work: (pointer: number) => number) => {
    const pointer = call(() => wasm.allocate(bytes.length)) >>> 0;
    new Uint8Array(wasm.memory.buffer).set(bytes, pointer);
    const status = call(() => work(pointer));
    wasm.release(pointer, bytes.length);
    return status;
  };
  return { wasm, call, withBytes, copyResult: () => result().slice() };
}

export const hasZstdSignature = (bytes: Uint8Array) => bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd;

/** Its memory never shrinks, so media do not share an instance with a collection. */
let unpacker: ReturnType<typeof instantiate> | null = null;

/** Newer packages compress every file; data that only looks compressed stays as it is. */
export async function unpackAnkiFile(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (!hasZstdSignature(bytes)) return bytes;
  unpacker ??= instantiate();
  const { wasm, withBytes, copyResult } = await unpacker;
  try {
    withBytes(bytes, (pointer) => wasm.unpack_zstd(pointer, bytes.length, MAX_FILE_BYTES));
    return copyResult();
  } catch {
    return bytes;
  }
}

function parseColumnNames(createSql: string): string[] {
  const start = createSql.indexOf("(");
  const end = createSql.lastIndexOf(")");
  if (start === -1 || end === -1) return [];
  return createSql
    .slice(start + 1, end)
    .replace(/\/\*\s*\d+\s*\*\//g, "")
    .split(",")
    .map((part) => part.trim().split(/\s+/)[0].replace(/["'`[\]]/g, ""))
    .filter((name) => name && !["primary", "foreign", "unique", "constraint", "check"].includes(name.toLowerCase()));
}

/** The tables of one result of the module, each as rows of objects with the given column names. */
function decodeTables(bytes: Uint8Array, columnNames: readonly (readonly string[])[]): SqliteRow[][] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  return columnNames.map((names) => {
    const [rowCount, columnCount, textLength, blobLength] = [0, 4, 8, 12].map((at) => view.getUint32(offset + at, true));
    const cells = rowCount * columnCount;
    const values = new Float64Array(bytes.buffer, bytes.byteOffset + offset + 16, cells);
    const kindsStart = offset + 16 + cells * 8;
    const textStart = kindsStart + cells;
    const blobStart = textStart + textLength;
    const text = textDecoder.decode(bytes.subarray(textStart, blobStart));
    offset = Math.ceil((blobStart + blobLength) / 8) * 8;
    let textEnd = 0;
    let blobEnd = 0;
    const rows: SqliteRow[] = [];
    for (let cell = 0; cell < cells;) {
      const row: SqliteRow = {};
      for (let column = 0; column < columnCount; column += 1, cell += 1) {
        const kind = bytes[kindsStart + cell] as Kind;
        let value: unknown;
        if (kind === Kind.Number) value = values[cell];
        else if (kind === Kind.Text || kind === Kind.BigInteger) value = text.slice(textEnd, textEnd = values[cell]);
        else if (kind === Kind.Blob) value = bytes.slice(blobStart + blobEnd, blobStart + (blobEnd = values[cell]));
        else value = kind === Kind.Null ? null : undefined;
        row[names[column]] = value;
      }
      rows.push(row);
    }
    return rows;
  });
}

export interface AnkiRowBatch {
  /** Only notes with cards, each in the same batch as its cards and their reviews. */
  notes: SqliteRow[];
  cards: SqliteRow[];
  reviews: SqliteRow[];
}

export function decodeAnkiRowBatch(bytes: Uint8Array): AnkiRowBatch {
  const [notes, cards, reviews] = decodeTables(bytes, [NOTE_COLUMNS, CARD_COLUMNS, REVIEW_COLUMNS]);
  return { notes, cards, reviews };
}

export interface AnkiCollection {
  /** All rows and columns of a small table; empty when the collection has no such table. */
  readTable(name: string): SqliteRow[];
  /** Encoded batches for `decodeAnkiRowBatch`; each one is read from the collection only when asked for. */
  rowBatches(): Generator<Uint8Array<ArrayBuffer>, void>;
  /** All rows of the large tables, also those without a counterpart; complete after the last batch. */
  counts(): { notes: number; cards: number; reviews: number };
}

/** `read` hands over the file piece by piece, or compressed as a whole; `appendZstd` tells whether a SQLite file came out. */
export async function openAnkiCollection(read: (file: { append(piece: Uint8Array): void; appendZstd(bytes: Uint8Array): boolean }) => Promise<void>): Promise<AnkiCollection> {
  const { wasm, call, withBytes, copyResult } = await instantiate();
  await read({
    append: (piece) => { withBytes(piece, (pointer) => wasm.append(pointer, piece.length)); },
    appendZstd: (bytes) => withBytes(bytes, (pointer) => wasm.append_zstd(pointer, bytes.length)) === 1,
  });
  call(() => wasm.open());
  const withNumbers = (numbers: number[], work: (pointer: number) => number) => withBytes(new Uint8Array(Int32Array.from(numbers).buffer), work);
  const readColumns = (rootPage: number, names: string[]) => {
    const numbers = [rootPage, ...names.keys()];
    withNumbers(numbers, (pointer) => wasm.read_table(pointer, numbers.length));
    const [rows] = decodeTables(copyResult(), [["rowid", ...names]]);
    if (names[0]?.toLowerCase() === "id") for (const row of rows) row.id ??= row.rowid;
    return rows;
  };
  const tables = new Map(readColumns(1, ["type", "name", "tbl_name", "rootpage", "sql"])
    .filter((table) => table.type === "table" && table.rootpage)
    .map((table) => [table.name, { rootPage: Number(table.rootpage), columns: parseColumnNames(String(table.sql ?? "")) }]));
  const select = (name: string, wanted: string[]) => {
    const table = tables.get(name);
    if (!table) return [0];
    return [table.rootPage, ...wanted.map((column) => column === "id" && table.columns[0]?.toLowerCase() === "id" ? 0 : table.columns.lastIndexOf(column))];
  };
  return {
    readTable(name) {
      const table = tables.get(name);
      return table ? readColumns(table.rootPage, table.columns) : [];
    },
    *rowBatches() {
      const [notes, cards, reviews] = [select("notes", NOTE_COLUMNS), select("cards", CARD_COLUMNS), select("revlog", REVIEW_COLUMNS)];
      withNumbers([...notes, ...cards, ...reviews], (pointer) => wasm.select(pointer, notes.length, cards.length, reviews.length));
      while (call(() => wasm.next_batch()) === 1) yield copyResult();
    },
    counts: () => ({ notes: wasm.count(0), cards: wasm.count(1), reviews: wasm.count(2) }),
  };
}
