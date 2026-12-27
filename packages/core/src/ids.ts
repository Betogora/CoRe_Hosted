import { bytesToHex, sha1HexSync } from "./sha1.ts";

const formatUuid = (hex: string) => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;

// An import makes a hundred thousand IDs, and each call for random bytes costs more than the rest of an ID.
const randomBytes = new Uint8Array(4096);
let randomBytesUsed = randomBytes.length;

/** A random UUIDv7: its leading milliseconds keep new rows at the end of the indexes they enter. */
export function makeId(): string {
  if (randomBytesUsed === randomBytes.length) {
    crypto.getRandomValues(randomBytes);
    randomBytesUsed = 0;
  }
  const bytes = randomBytes.slice(randomBytesUsed, randomBytesUsed += 16);
  const now = Date.now();
  for (let index = 0; index < 6; index += 1) bytes[index] = Math.floor(now / 2 ** (8 * (5 - index))) % 256;
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(bytesToHex(bytes));
}

// Stored IDs derive from it, so it never changes.
const STABLE_ID_NAMESPACE = new Uint8Array("21dc9fa61b4d4c9598f39523556e3343".match(/../g)!.map((pair) => parseInt(pair, 16)));

/** The UUIDv5 of `name`: the same name always gives the same ID, such as one per Anki review log entry. */
export function stableId(name: string): string {
  const encoded = new TextEncoder().encode(name);
  const input = new Uint8Array(16 + encoded.length);
  input.set(STABLE_ID_NAMESPACE);
  input.set(encoded, 16);
  const hash = sha1HexSync(input);
  const variant = ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return formatUuid(`${hash.slice(0, 12)}5${hash.slice(13, 16)}${variant}${hash.slice(18, 32)}`);
}

/** The migration 20261224120000 builds the same ID in the database. */
export const ankiReviewId = (ankiCardId: string, reviewId: string) => stableId(`review_anki:${ankiCardId}:${reviewId}`);

export function stableContentHash(value: unknown, prefix = "hash"): string {
  const input = JSON.stringify(value ?? "");
  let hash = 2166136261;

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `${prefix}_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
