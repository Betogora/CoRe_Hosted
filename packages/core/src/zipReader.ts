const textDecoder = new TextDecoder("utf-8");
const EOCD_SEARCH_BYTES = 0xffff + 22;
const LOCAL_HEADER_BYTES = 30;

type ZipSource = Blob | { arrayBuffer(): Promise<ArrayBuffer> };

/** The learner reads what to do, a report names the technical reason. */
export function damagedPackage(reason: string, options?: ErrorOptions) {
  return new Error(`Die Anki-Datei ist beschädigt. Exportiere sie in Anki noch einmal. (${reason})`, options);
}

export const unsupportedPackage = () => new Error("CoRe kann dieses Anki-Format noch nicht lesen. Setze beim Export in Anki den Haken „Unterstütze ältere Anki-Versionen“.");

function assertRange(length: number, offset: number, size: number, label: string) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > length) {
    throw damagedPackage(`${label} liegt außerhalb der ZIP-Datei`);
  }
}

function readUint16(view: DataView, offset: number) {
  assertRange(view.byteLength, offset, 2, "ZIP-Feld");
  return view.getUint16(offset, true);
}

function readUint32(view: DataView, offset: number) {
  assertRange(view.byteLength, offset, 4, "ZIP-Feld");
  return view.getUint32(offset, true);
}

function readUint64(view: DataView, offset: number) {
  assertRange(view.byteLength, offset, 8, "ZIP-Feld");
  const value = view.getBigUint64(offset, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw damagedPackage("Ein ZIP64-Wert ist zu groß");
  return Number(value);
}

const ZIP64_MARK_16 = 0xffff;
const ZIP64_MARK_32 = 0xffffffff;
const ZIP64_LOCATOR_BYTES = 20;
const ZIP64_END_BYTES = 56;

/**
 * ZIP64 end record behind its locator, which sits directly before the classic end record; null without a locator,
 * which `required` forbids.
 */
async function readZip64End(blob: Blob, eocdOffset: number, required: boolean) {
  const locatorOffset = eocdOffset - ZIP64_LOCATOR_BYTES;
  const locator = locatorOffset < 0 ? null : await readRange(blob, locatorOffset, ZIP64_LOCATOR_BYTES, "ZIP64-Verweis");
  const locatorView = locator && new DataView(locator.buffer, locator.byteOffset, locator.byteLength);
  if (!locatorView || readUint32(locatorView, 0) !== 0x07064b50) {
    if (required) throw damagedPackage("Das ZIP64-Endverzeichnis fehlt");
    return null;
  }
  const endOffset = readUint64(locatorView, 8);
  const end = await readRange(blob, endOffset, ZIP64_END_BYTES, "ZIP64-Endverzeichnis");
  const endView = new DataView(end.buffer, end.byteOffset, end.byteLength);
  if (readUint32(endView, 0) !== 0x06064b50) throw damagedPackage("Das ZIP64-Endverzeichnis ist beschädigt");
  return { endOffset, entryCount: readUint64(endView, 32), centralDirectorySize: readUint64(endView, 40), centralDirectoryOffset: readUint64(endView, 48) };
}

/**
 * Replaces the 32-bit fields marked 0xffffffff with the values of the ZIP64 extra field (id 0x0001), which lists only
 * the marked ones, in this order.
 */
function applyZip64Extra(view: DataView, extraStart: number, extraLength: number, sizes: { uncompressedSize: number; compressedSize: number; localHeaderOffset: number }) {
  const marked = (["uncompressedSize", "compressedSize", "localHeaderOffset"] as const).filter((key) => sizes[key] === ZIP64_MARK_32);
  if (!marked.length) return sizes;
  for (let offset = extraStart; offset + 4 <= extraStart + extraLength;) {
    const id = readUint16(view, offset);
    const size = readUint16(view, offset + 2);
    if (id === 0x0001) {
      if (size < marked.length * 8) break;
      const resolved = { ...sizes };
      marked.forEach((key, index) => { resolved[key] = readUint64(view, offset + 4 + index * 8); });
      return resolved;
    }
    offset += 4 + size;
  }
  throw damagedPackage("Ein ZIP64-Eintrag hat kein gültiges Zusatzfeld");
}

async function readRange(blob: Blob, offset: number, size: number, label: string) {
  assertRange(blob.size, offset, size, label);
  return new Uint8Array(await blob.slice(offset, offset + size).arrayBuffer());
}

function findEndOfCentralDirectory(tail: Uint8Array) {
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (tail[offset] === 0x50 && tail[offset + 1] === 0x4b && tail[offset + 2] === 0x05 && tail[offset + 3] === 0x06) return offset;
  }
  throw damagedPackage("Die APKG-Datei enthält kein gültiges ZIP-Verzeichnis");
}

function getName(bytes: Uint8Array, start: number, length: number) {
  assertRange(bytes.length, start, length, "ZIP-Dateiname");
  return textDecoder.decode(bytes.subarray(start, start + length));
}

/** Deflate shrinks data at most 1,032-fold; a larger declared size is a lie that would only reserve memory. */
const MAX_DEFLATE_RATIO = 1_032;

async function inflateRaw(name: string, deflated: Blob, onPiece: (piece: Uint8Array) => void) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Dieses Browser-Umfeld kann komprimierte ZIP-Einträge nicht entpacken.");
  }
  const reader = deflated.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  // The stream reports damaged data as a TypeError whose text depends on the runtime and may be empty.
  const read = () => reader.read().catch((cause) => {
    throw cause instanceof TypeError ? damagedPackage(`ZIP-Eintrag "${name}" ist beschädigt`, { cause }) : cause;
  });
  try {
    for (let piece = await read(); !piece.done; piece = await read()) onPiece(piece.value);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

interface ZipEntryDescriptor {
  name: string;
  /** In bytes. */
  nameLength: number;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/** Where the entry's data start after its local header, which must agree with the central directory. */
function dataOffset(header: Uint8Array, entry: ZipEntryDescriptor) {
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);

  if (readUint32(view, 0) !== 0x04034b50) {
    throw damagedPackage(`ZIP-Eintrag "${entry.name}" hat einen ungültigen lokalen Header`);
  }

  const flags = readUint16(view, 6);
  if ((flags & 0x0001) !== 0) throw new Error(`ZIP-Eintrag "${entry.name}" ist verschlüsselt und wird nicht unterstützt.`);
  if (readUint16(view, 8) !== entry.compressionMethod) throw damagedPackage(`ZIP-Eintrag "${entry.name}" widerspricht dem zentralen Kompressionsverfahren`);
  const fileNameLength = readUint16(view, 26);
  const extraLength = readUint16(view, 28);
  if (fileNameLength !== entry.nameLength || getName(header, LOCAL_HEADER_BYTES, fileNameLength) !== entry.name) throw damagedPackage(`ZIP-Eintrag "${entry.name}" widerspricht dem lokalen Dateinamen`);
  // A ZIP64 entry marks its local sizes and keeps the real ones in the local extra field; the central values count.
  if ((flags & 0x0008) === 0 && readUint32(view, 18) !== ZIP64_MARK_32) {
    if (readUint32(view, 18) !== entry.compressedSize || readUint32(view, 22) !== entry.uncompressedSize) {
      throw damagedPackage(`ZIP-Eintrag "${entry.name}" enthält widersprüchliche Größenangaben`);
    }
  }
  if (entry.compressedSize === 0 && entry.uncompressedSize > 0) throw damagedPackage(`ZIP-Eintrag "${entry.name}" enthält eine ungültige deklarierte Größe`);
  return LOCAL_HEADER_BYTES + fileNameLength + extraLength;
}

/** Unpacks `compressed` piece by piece and stops as soon as it holds more than its directory entry declares. */
async function unpackEntry(entry: ZipEntryDescriptor, compressed: Blob, onPiece: (piece: Uint8Array) => void) {
  let size = 0;
  await inflateRaw(entry.name, compressed, (piece) => {
    size += piece.length;
    if (size > entry.uncompressedSize) throw damagedPackage(`ZIP-Eintrag "${entry.name}" wurde mit unerwarteter Größe entpackt`);
    onPiece(piece);
  });
  if (size !== entry.uncompressedSize) throw damagedPackage(`ZIP-Eintrag "${entry.name}" wurde mit unerwarteter Größe entpackt`);
}

async function inflateEntry(entry: ZipEntryDescriptor, compressed: Blob) {
  if (entry.uncompressedSize > entry.compressedSize * MAX_DEFLATE_RATIO) throw damagedPackage(`ZIP-Eintrag "${entry.name}" wurde mit unerwarteter Größe entpackt`);
  const bytes = new Uint8Array(entry.uncompressedSize);
  let offset = 0;
  await unpackEntry(entry, compressed, (piece) => {
    bytes.set(piece, offset);
    offset += piece.length;
  });
  return bytes;
}

async function entryData(blob: Blob, entry: ZipEntryDescriptor) {
  const header = await readRange(blob, entry.localHeaderOffset, LOCAL_HEADER_BYTES + entry.nameLength, `Lokaler Header von "${entry.name}"`);
  const dataStart = entry.localHeaderOffset + dataOffset(header, entry);
  assertRange(blob.size, dataStart, entry.compressedSize, `Daten von "${entry.name}"`);
  return blob.slice(dataStart, dataStart + entry.compressedSize);
}

async function readEntry(blob: Blob, entry: ZipEntryDescriptor) {
  const compressed = await entryData(blob, entry);
  if (entry.compressionMethod !== 0) return inflateEntry(entry, compressed);
  const stored = new Uint8Array(await compressed.arrayBuffer());
  if (stored.length !== entry.uncompressedSize) throw damagedPackage(`ZIP-Eintrag "${entry.name}" hat eine ungültige Größe`);
  return stored;
}

const RANGE_BYTES = 16 * 1024 ** 2;

async function forEachParallel<Item>(items: readonly Item[], limit: number, work: (item: Item) => Promise<void>) {
  const queue = items.values();
  await Promise.all(Array.from({ length: limit }, async () => {
    for (const item of queue) await work(item);
  }));
}

/**
 * Reads many entries with few file accesses, each of which costs a browser far more than its bytes. At most two ranges of
 * 16 MiB are in memory, so `onEntry` must not keep the bytes it is given; a larger entry is read on its own. Each range
 * handles three entries at a time, because a small compressed one may unpack to far more than its range.
 */
async function readEntries<Entry extends ZipEntryDescriptor>(blob: Blob, entries: readonly Entry[], onEntry: (entry: Entry, bytes: Uint8Array<ArrayBuffer>) => Promise<void>) {
  const sorted = [...entries].sort((left, right) => left.localHeaderOffset - right.localHeaderOffset);
  const ranges: Array<{ start: number; end: number; entries: Entry[] }> = [];
  for (const entry of sorted) {
    const start = entry.localHeaderOffset;
    // The local extra field may be longer than the central one; what does not fit is read on its own.
    const end = Math.min(blob.size, start + LOCAL_HEADER_BYTES + entry.nameLength + 256 + entry.compressedSize);
    const range = ranges.at(-1);
    if (range && end - range.start <= RANGE_BYTES) {
      range.end = Math.max(range.end, end);
      range.entries.push(entry);
    } else ranges.push({ start, end, entries: [entry] });
  }
  await forEachParallel(ranges, 2, async (range) => {
    if (range.entries.length === 1) return onEntry(range.entries[0], await readEntry(blob, range.entries[0]));
    const bytes = await readRange(blob, range.start, range.end - range.start, "ZIP-Daten");
    await forEachParallel(range.entries, 3, async (entry) => {
      const local = bytes.subarray(entry.localHeaderOffset - range.start);
      const dataStart = dataOffset(local, entry);
      if (entry.compressionMethod !== 0 || entry.compressedSize !== entry.uncompressedSize || dataStart + entry.compressedSize > local.length) await onEntry(entry, await readEntry(blob, entry));
      else await onEntry(entry, local.subarray(dataStart, dataStart + entry.compressedSize));
    });
  });
}

export interface ZipEntry extends ZipEntryDescriptor {
  readBytes(): Promise<Uint8Array<ArrayBuffer>>;
  /** Hands over the bytes as they are unpacked, without ever holding the whole file. */
  readPieces(onPiece: (piece: Uint8Array) => void): Promise<void>;
}

export async function readZipArchive(file: ZipSource) {
  const blob = file instanceof Blob ? file : new Blob([await file.arrayBuffer()]);
  if (blob.size < 22) throw damagedPackage("Die APKG-Datei ist als ZIP-Datei abgeschnitten");
  const tailOffset = Math.max(0, blob.size - EOCD_SEARCH_BYTES);
  const tail = await readRange(blob, tailOffset, blob.size - tailOffset, "ZIP-Endverzeichnis");
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const eocdInTail = findEndOfCentralDirectory(tail);
  const eocdOffset = tailOffset + eocdInTail;
  const classic = {
    entryCount: readUint16(tailView, eocdInTail + 10),
    centralDirectorySize: readUint32(tailView, eocdInTail + 12),
    centralDirectoryOffset: readUint32(tailView, eocdInTail + 16),
  };
  // Anki writes a ZIP64 end record once a package has 65,535 entries or more; Python's zipfile only above that, so
  // exactly 65,535 entries carry the mark without one.
  const sizesMarked = classic.centralDirectorySize === ZIP64_MARK_32 || classic.centralDirectoryOffset === ZIP64_MARK_32;
  const zip64 = classic.entryCount === ZIP64_MARK_16 || sizesMarked ? await readZip64End(blob, eocdOffset, sizesMarked) : null;
  const { entryCount, centralDirectorySize, centralDirectoryOffset } = zip64 ?? classic;
  assertRange(blob.size, centralDirectoryOffset, centralDirectorySize, "Zentrales ZIP-Verzeichnis");
  if (centralDirectoryOffset + centralDirectorySize > (zip64?.endOffset ?? eocdOffset)) throw damagedPackage("Das ZIP-Verzeichnis überlappt sein Endverzeichnis");
  const directory = await readRange(blob, centralDirectoryOffset, centralDirectorySize, "Zentrales ZIP-Verzeichnis");
  const view = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const entries = new Map<string, ZipEntry>();
  let offset = 0;

  for (let index = 0; index < entryCount; index += 1) {
    assertRange(directory.length, offset, 46, "ZIP-Verzeichniseintrag");
    if (readUint32(view, offset) !== 0x02014b50) {
      throw damagedPackage("Das ZIP-Verzeichnis der APKG-Datei ist beschädigt");
    }

    const compressionMethod = readUint16(view, offset + 10);
    const flags = readUint16(view, offset + 8);
    const fileNameLength = readUint16(view, offset + 28);
    const extraLength = readUint16(view, offset + 30);
    const commentLength = readUint16(view, offset + 32);
    const entryLength = 46 + fileNameLength + extraLength + commentLength;
    assertRange(directory.length, offset, entryLength, "ZIP-Verzeichniseintrag");
    const { compressedSize, uncompressedSize, localHeaderOffset } = applyZip64Extra(view, offset + 46 + fileNameLength, extraLength, {
      uncompressedSize: readUint32(view, offset + 24),
      compressedSize: readUint32(view, offset + 20),
      localHeaderOffset: readUint32(view, offset + 42),
    });
    if ((flags & 0x0001) !== 0) throw new Error("Verschlüsselte ZIP-Einträge werden nicht unterstützt.");
    if (compressionMethod !== 0 && compressionMethod !== 8) throw unsupportedPackage();
    const name = getName(directory, offset + 46, fileNameLength);
    if (!name || entries.has(name)) throw damagedPackage("Das ZIP-Verzeichnis enthält ungültige oder doppelte Dateinamen");

    const descriptor: ZipEntryDescriptor = {
      name,
      nameLength: fileNameLength,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    };
    entries.set(name, {
      ...descriptor,
      readBytes: () => readEntry(blob, descriptor),
      async readPieces(onPiece) {
        if (compressionMethod === 0) onPiece(await readEntry(blob, descriptor));
        else await unpackEntry(descriptor, await entryData(blob, descriptor), onPiece);
      },
    });

    offset += entryLength;
  }

  if (offset !== centralDirectorySize) throw damagedPackage("Das ZIP-Verzeichnis hat eine inkonsistente Größe");

  return {
    entries,
    listEntries() {
      return [...entries.values()].map(({ name, compressedSize, uncompressedSize }) => ({
        name,
        compressedSize,
        uncompressedSize,
      }));
    },
    getEntry(name: string) {
      return entries.get(name);
    },
    readEntries: (wanted: readonly ZipEntry[], onEntry: (entry: ZipEntry, bytes: Uint8Array<ArrayBuffer>) => Promise<void>) => readEntries(blob, wanted, onEntry),
  };
}
