const MARKED_TAG = "marked";
const LEECH_TAG = "leech";

/** Like Anki: whitespace and control characters are invalid inside a tag; an empty `::` component becomes `blank`. */
function normalizeTag(tag: string): string {
  // Imports normalize every tag several times, and nearly all are already valid: visible Latin characters without combining marks.
  if (/^[!-~\u00a1-\u02ff]+$/.test(tag) && !/^::|::(?:::|$)/.test(tag)) return tag;
  return tag
    .normalize("NFC")
    .split("::")
    .map((component) => component.replace(/[\s\p{Cc}]/gu, "") || "blank")
    .join("::");
}

/** Case-insensitive identity of a tag, as Anki's `unicase`. `toLocaleLowerCase("und")` returns the same about 70 times slower. */
export function tagKey(tag: string): string {
  return tag.toLowerCase();
}

/**
 * Stores tags exactly like Anki (`#`, `,`, `;` and `::` stay part of a tag) and drops case-insensitive duplicates,
 * keeping the first spelling. A string splits only at whitespace.
 */
export function normalizeTags(tags: unknown): string[] {
  const values = Array.isArray(tags) ? tags.map(String) : String(tags ?? "").split(/\s+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (!value.trim()) continue;
    const tag = normalizeTag(value);
    const key = tagKey(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
  }
  return result;
}

/** The entry of `from` that covers the tag as itself or a parent; the most specific one wins. */
export function coveringTag(tag: string, from: readonly string[]): string | null {
  const key = tagKey(tag);
  let covering: string | null = null;
  for (const candidate of from) {
    const candidateKey = tagKey(candidate);
    if ((key === candidateKey || key.startsWith(`${candidateKey}::`)) && candidate.length > (covering?.length ?? 0)) covering = candidate;
  }
  return covering;
}

export function renameTags(tags: readonly string[], from: readonly string[], to: string | null): readonly string[] {
  const names = from.map(normalizeTag);
  const kept: string[] = [], renamed: string[] = [];
  for (const tag of tags) {
    const covering = coveringTag(tag, names);
    if (covering === null) kept.push(tag);
    else if (to !== null) renamed.push(`${to}${tag.slice(covering.length)}`);
  }
  // Untouched tags first, so a merge keeps the spelling the content already has.
  return kept.length === tags.length ? tags : normalizeTags([...kept, ...renamed]);
}

const searchKeysByTag = new Map<string, readonly string[]>();

/** The tag and all its `::` parents, lower case; the topmost parent comes first. */
function searchKeysOfTag(tag: string): readonly string[] {
  const key = tagKey(tag);
  let keys = searchKeysByTag.get(key);
  if (!keys) {
    const parents: string[] = [];
    for (let end = key.indexOf("::"); end !== -1; end = key.indexOf("::", end + 2)) parents.push(key.slice(0, end));
    searchKeysByTag.set(key, keys = [...parents, key]);
  }
  return keys;
}

/**
 * Search keys of a note's tags: each tag and all its `::` parents, lower case (`private.tag_search_keys`). The search
 * index holds them for every card, so cards with the same tag share its strings; own copies took a third of its memory.
 */
export function tagSearchKeys(tags: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const tag of tags) for (const key of searchKeysOfTag(tag)) keys.add(key);
  return [...keys];
}

export function splitAnkiSystemTags(tags: readonly string[]): { tags: string[]; marked: boolean; leech: boolean } {
  const keys = tags.map(tagKey);
  return {
    tags: tags.filter((_, index) => keys[index] !== MARKED_TAG && keys[index] !== LEECH_TAG),
    marked: keys.includes(MARKED_TAG),
    leech: keys.includes(LEECH_TAG),
  };
}

/**
 * Three-way merge on reimport: local tags keep their order, tags new in the package are added and tags the package
 * dropped since the last import are removed (`local ∪ (incoming − base) − (base − incoming)`).
 */
export function mergeImportedTags(local: readonly string[], base: readonly string[] | null, incoming: readonly string[]): string[] {
  const baseKeys = new Set((base ?? []).map(tagKey));
  const incomingKeys = new Set(incoming.map(tagKey));
  const kept = local.filter((tag) => incomingKeys.has(tagKey(tag)) || !baseKeys.has(tagKey(tag)));
  return normalizeTags([...kept, ...incoming.filter((tag) => !baseKeys.has(tagKey(tag)))]);
}
