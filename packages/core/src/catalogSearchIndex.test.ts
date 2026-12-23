import assert from "node:assert/strict";
import test from "node:test";
import { createCatalogSearchIndex } from "./catalogSearchIndex.ts";
import { createBasicNote } from "./coreModel.ts";
import type { CardTableSort } from "./libraryModel.ts";
import { catalogEntryFromCard, type CardCatalogEntry } from "./workspaceReplica.ts";

const sorts: CardTableSort[] = (["sortField", "nextStudyDate", "variants"] as const).flatMap((field) => (
  (["asc", "desc"] as const).map((direction) => ({ field, direction }))
));

test("einzelne Änderungen ergeben dieselben Reihenfolgen wie ein Neuaufbau", async () => {
  let seed = 11;
  const random = (limit: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed % limit;
  };
  // Few distinct sort keys, so equal keys and the id tie-break are common.
  const entry = (id: number): CardCatalogEntry => {
    const word = ["alpha", "beta", "gamma", "delta"][random(4)];
    return {
      id: `card-${id}`, deckId: `deck-${random(3)}`, noteId: `note-${id}`, frontPreview: word,
      normalizedSearchText: `${word} ${random(1_000)}`, sortText: word,
      dueAt: random(4) === 0 ? null : `2026-11-${String(1 + random(3)).padStart(2, "0")}T00:00:00.000Z`,
      scheduleState: "review", maturityBand: "young", reviewable: true, marked: false, ankiFlag: 0, leeched: false, tagKeys: [],
      hasActiveVariants: random(2) === 0, activeVariantCount: 0, activeVariantId: null, bodyRevision: 1, studyRevision: 1,
      dependencyRevision: 1, deletedAt: random(15) === 0 ? "2026-11-04T00:00:00.000Z" : null,
    };
  };
  const all = async (index: ReturnType<typeof createCatalogSearchIndex>, query: string, sort: CardTableSort) => (
    (await index.slice(query, sort, undefined, null, 0, Number.MAX_SAFE_INTEGER)).items
  );

  const live = new Map<string, CardCatalogEntry>();
  const index = createCatalogSearchIndex();
  const initial = Array.from({ length: 60 }, (_, id) => entry(id));
  for (const row of initial) if (!row.deletedAt) live.set(row.id, row);
  for (const row of initial) index.put(row);
  for (let step = 0; step < 600; step += 1) {
    const id = random(80);
    if (random(6) === 0) {
      index.remove(`card-${id}`);
      live.delete(`card-${id}`);
    } else {
      const row = entry(id);
      index.put(row);
      if (row.deletedAt) live.delete(row.id);
      else live.set(row.id, row);
    }
    if (step % 7 !== 0) continue;
    const rebuilt = createCatalogSearchIndex();
    for (const row of live.values()) rebuilt.put(row);
    for (const sort of sorts) {
      for (const query of ["", "alpha", "is:duplicate", "-is:duplicate"]) assert.deepEqual(await all(index, query, sort), await all(rebuilt, query, sort), `Schritt ${step}, ${sort.field} ${sort.direction}, „${query}“`);
    }
    // Two decks narrow the list; all three plus an empty one keep it whole.
    for (const scope of [["deck-0", "deck-2"], ["deck-0", "deck-1", "deck-2", "deck-9"]]) {
      const scoped = (await index.slice("alpha", sorts[0], undefined, scope, 0, Number.MAX_SAFE_INTEGER)).items;
      assert.deepEqual(scoped, (await all(rebuilt, "alpha", sorts[0])).filter((row) => scope.includes(row.deckId)), `Schritt ${step}, ${scope.join(", ")}`);
    }
  }
});

test("jede Spalte sortiert in beide Richtungen; neue Karten stehen nach Datum zuletzt, Gleichstände nach ID", async () => {
  const index = createCatalogSearchIndex();
  const put = (id: string, front: string, dueAt: string | null, hasActiveVariants: boolean) => {
    const { note, cards } = createBasicNote("deck", front, "Antwort");
    index.put({ ...catalogEntryFromCard(cards[0], note), id, dueAt, hasActiveVariants });
  };
  put("card-new", "Äpfel", null, false);
  put("card-later", "Zebra", "2026-09-20T08:00:00.000Z", false);
  put("card-earlier", "Berlin", "2026-08-10T08:00:00.000Z", true);

  for (const [sort, expected] of [
    [{ field: "sortField", direction: "asc" }, ["card-earlier", "card-later", "card-new"]],
    [{ field: "nextStudyDate", direction: "asc" }, ["card-earlier", "card-later", "card-new"]],
    [{ field: "nextStudyDate", direction: "desc" }, ["card-new", "card-later", "card-earlier"]],
    [{ field: "variants", direction: "asc" }, ["card-later", "card-new", "card-earlier"]],
    [{ field: "variants", direction: "desc" }, ["card-earlier", "card-new", "card-later"]],
  ] satisfies Array<[CardTableSort, string[]]>) {
    assert.deepEqual((await index.slice("", sort, undefined, null, 0, 10)).items.map((entry) => entry.id), expected, `${sort.field} ${sort.direction}`);
  }
});

test("is:duplicate zeigt Inhalte mit gleicher Vorderseite, jede Gruppe beisammen, und folgt geänderten Vorderseiten", async () => {
  const row = (id: string, noteId: string, front: string, dueAt: string): CardCatalogEntry => ({
    id, deckId: "deck-a", noteId, frontPreview: front, normalizedSearchText: front.toLowerCase(), sortText: front.toLowerCase(), dueAt,
    scheduleState: "review", maturityBand: "young", reviewable: true, marked: false, ankiFlag: 0, leeched: false, tagKeys: [],
    hasActiveVariants: false, activeVariantCount: 0, activeVariantId: null, bodyRevision: 1, studyRevision: 1, dependencyRevision: 1,
    deletedAt: null,
  });
  const index = createCatalogSearchIndex();
  for (const entry of [
    row("herz-1", "herz-a", "Herz", "2026-11-01T00:00:00.000Z"),
    row("leber", "leber", "Leber", "2026-11-02T00:00:00.000Z"),
    row("lunge-1", "lunge-a", "Lunge", "2026-11-03T00:00:00.000Z"),
    row("herz-2", "herz-b", " herz ", "2026-11-04T00:00:00.000Z"),
    row("lunge-2", "lunge-b", "LUNGE", "2026-11-05T00:00:00.000Z"),
    row("herz-3", "herz-a", "Herz", "2026-11-06T00:00:00.000Z"),
  ]) index.put(entry);
  const ids = async (query: string) => (await index.slice(query, { field: "nextStudyDate", direction: "asc" }, undefined, null, 0, 50)).items.map((entry) => entry.id);
  assert.deepEqual(await ids("is:duplicate"), ["herz-1", "herz-2", "herz-3", "lunge-1", "lunge-2"], "Gruppen in der Reihenfolge ihrer ersten Karte, Groß- und Kleinschreibung und Abstände zählen nicht");
  assert.deepEqual(await ids("-is:duplicate"), ["leber"]);
  index.put(row("herz-2", "herz-b", "Niere", "2026-11-04T00:00:00.000Z"));
  assert.deepEqual(await ids("is:duplicate"), ["lunge-1", "lunge-2"], "zwei Karten eines Inhalts sind kein Duplikat");
  index.remove("lunge-2");
  assert.deepEqual(await ids("is:duplicate"), []);
});

test("eine Suche in Scheiben sortiert wie am Stück und beginnt nach einer Änderung neu", async () => {
  const row = (id: number, word: string): CardCatalogEntry => ({
    id: `card-${String(id).padStart(5, "0")}`, deckId: `deck-${id % 3}`, noteId: `note-${id}`, frontPreview: word, normalizedSearchText: `${word} ${id % 7}`,
    sortText: word, dueAt: id % 5 ? `2026-11-${String(1 + (id % 28)).padStart(2, "0")}T00:00:00.000Z` : null, scheduleState: "review", maturityBand: "young",
    reviewable: true, marked: false, ankiFlag: 0, leeched: false, tagKeys: [], hasActiveVariants: id % 2 === 0, activeVariantCount: 0, activeVariantId: null,
    bodyRevision: 1, studyRevision: 1, dependencyRevision: 1, deletedAt: null,
  });
  const rows = Array.from({ length: 2_200 }, (_, id) => row(id, ["alpha", "beta", "gamma"][(id * 7) % 3]));
  const expected = (entries: CardCatalogEntry[], sort: CardTableSort) => {
    const value = (entry: CardCatalogEntry) => sort.field === "nextStudyDate" ? entry.dueAt ?? "9999-12-31T23:59:59.999Z" : sort.field === "variants" ? (entry.hasActiveVariants ? "1" : "0") : entry.sortText;
    const ordered = entries.filter((entry) => entry.normalizedSearchText.includes("3")).sort((a, b) => value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : a.id < b.id ? -1 : 1);
    return (sort.direction === "desc" ? ordered.reverse() : ordered).map((entry) => entry.id);
  };
  let clock = performance.now();
  Object.defineProperty(performance, "now", { configurable: true, value: () => (clock += 25) });
  try {
    const index = createCatalogSearchIndex();
    for (const entry of rows) index.put(entry);
    for (const sort of sorts) assert.deepEqual((await index.slice("3", sort, undefined, null, 0, 5_000)).items.map((entry) => entry.id), expected(rows, sort), `${sort.field} ${sort.direction}`);
    const changed = row(1_004, "aaa");
    const updated = rows.map((entry) => entry.id === changed.id ? changed : entry);
    const changedDuring = async (before: (index: ReturnType<typeof createCatalogSearchIndex>) => Promise<unknown>) => {
      const index = createCatalogSearchIndex();
      for (const entry of rows) index.put(entry);
      await before(index);
      const searching = index.slice("3", sorts[0], undefined, null, 0, 5_000);
      await new Promise((resolve) => setTimeout(resolve, 0));
      index.put(changed);
      return (await searching).items.map((entry) => entry.id);
    };
    assert.deepEqual(await changedDuring(async () => undefined), expected(updated, sorts[0]), "eine Änderung während des Sortierens zählt");
    assert.deepEqual(await changedDuring((index) => index.slice("", sorts[0], undefined, null, 0, 1)), expected(updated, sorts[0]), "eine Änderung während des Filterns zählt");
  } finally {
    delete (performance as { now?: unknown }).now;
  }
});
