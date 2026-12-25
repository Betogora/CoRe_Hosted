const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_16 = 0xffff;
const MAX_32 = 0xffffffff;
const UTF8_NAMES = 0x0800;

async function crc32(content: Blob) {
  let crc = MAX_32;
  for (let start = 0; start < content.size; start += CHUNK_BYTES) {
    const bytes = new Uint8Array(await content.slice(start, start + CHUNK_BYTES).arrayBuffer());
    for (let index = 0; index < bytes.length; index += 1) crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ MAX_32) >>> 0;
}

/** Little-endian record of fields given as `[bytes, value]`. */
function record(...fields: Array<[2 | 4 | 8, number]>) {
  const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0)), view = new DataView(bytes.buffer);
  let offset = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(offset, value, true);
    else if (size === 4) view.setUint32(offset, value, true);
    else view.setBigUint64(offset, BigInt(value), true);
    offset += size;
  }
  return bytes;
}

/**
 * Builds a ZIP archive that `readZipArchive` reads. It holds the contents as blobs, which the browser may keep on disk;
 * only one chunk per running `add` is in memory. A single file is limited to 4 GB, the archive is not.
 */
export function createZipWriter(modifiedAt = new Date()) {
  const time = (modifiedAt.getHours() << 11) | (modifiedAt.getMinutes() << 5) | (modifiedAt.getSeconds() >> 1);
  const date = ((modifiedAt.getFullYear() - 1980) << 9) | ((modifiedAt.getMonth() + 1) << 5) | modifiedAt.getDate();
  const parts: Array<Blob | Uint8Array<ArrayBuffer>> = [], directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0, directorySize = 0, count = 0;

  return {
    /** Several may run at once; the files stand in the order in which they are ready. */
    async add(path: string, content: Blob, { compress = false }: { compress?: boolean } = {}) {
      const crc = await crc32(content);
      const data = compress ? await new Response(content.stream().pipeThrough(new CompressionStream("deflate-raw"))).blob() : content;
      if (content.size >= MAX_32) throw new Error(`„${path}“ ist zu groß für das ZIP-Archiv.`);
      const name = new TextEncoder().encode(path);
      const shared: Array<[2 | 4 | 8, number]> = [[2, UTF8_NAMES], [2, compress ? 8 : 0], [2, time], [2, date], [4, crc], [4, data.size], [4, content.size], [2, name.length]];
      const local = record([4, 0x04034b50], [2, 20], ...shared, [2, 0]);
      const farOffset = offset >= MAX_32 ? record([2, 1], [2, 8], [8, offset]) : new Uint8Array();
      const entry = record([4, 0x02014b50], [2, 45], [2, farOffset.length ? 45 : 20], ...shared, [2, farOffset.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, Math.min(offset, MAX_32)]);
      parts.push(local, name, data);
      directory.push(entry, name, farOffset);
      offset += local.length + name.length + data.size;
      directorySize += entry.length + name.length + farOffset.length;
      count += 1;
    },
    finish(): Blob {
      const zip64 = count >= MAX_16 || offset >= MAX_32 || directorySize >= MAX_32;
      const far = zip64 ? [
        record([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, directorySize], [8, offset]),
        record([4, 0x07064b50], [4, 0], [8, offset + directorySize], [4, 1]),
      ] : [];
      const end = record([4, 0x06054b50], [2, 0], [2, 0], [2, Math.min(count, MAX_16)], [2, Math.min(count, MAX_16)], [4, Math.min(directorySize, MAX_32)], [4, Math.min(offset, MAX_32)], [2, 0]);
      return new Blob([...parts, ...directory, ...far, end], { type: "application/zip" });
    },
  };
}
