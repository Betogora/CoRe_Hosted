import assert from "node:assert/strict";
import test from "node:test";
import { treeRows } from "./treeUi.tsx";

const tree = (paths: string[]) => paths.map((path) => ({ id: path, label: path.split("::").at(-1)!, path, depth: path.split("::").length - 1 }));
const shown = (rows: ReturnType<typeof treeRows>) => rows.map(({ item, open }) => `${open === null ? " " : open ? "-" : "+"}${item.path}`);
const items = tree(["Geo", "Geo::Asien", "Geo::Europa", "Geo::Europa::Nord", "Medizin", "Medizin::Herz", "Medizin::Herz::Klappen", "Sport"]);
const large = [...items, ...tree(Array.from({ length: 20 }, (_, index) => `Z${index}`))];

test("a small tree starts open, a large one closed except for the parents of what is chosen", () => {
  assert.equal(treeRows(items).length, items.length);
  assert.deepEqual(shown(treeRows(large)).slice(0, 3), ["+Geo", "+Medizin", " Sport"]);
  assert.deepEqual(shown(treeRows(large, { revealed: new Set(["Medizin::Herz::Klappen"]) })).slice(0, 5), ["+Geo", "-Medizin", "-Medizin::Herz", " Medizin::Herz::Klappen", " Sport"]);
  assert.deepEqual(shown(treeRows(items, { toggled: new Set(["Geo", "Medizin::Herz"]) })), ["+Geo", "-Medizin", "+Medizin::Herz", " Sport"]);
});

test("a search shows hits with their parents; a hit opens to its children", () => {
  assert.deepEqual(shown(treeRows(large, { search: "nord" })), ["-Geo", "-Geo::Europa", " Geo::Europa::Nord"]);
  assert.deepEqual(shown(treeRows(large, { search: "HERZ" })), ["-Medizin", "+Medizin::Herz"]);
  assert.deepEqual(shown(treeRows(large, { search: "herz", toggled: new Set(["Medizin::Herz"]) })), ["-Medizin", "-Medizin::Herz", " Medizin::Herz::Klappen"]);
  assert.deepEqual(shown(treeRows(large, { search: "geo::eu" })), ["-Geo", "-Geo::Europa", " Geo::Europa::Nord"]);
  assert.deepEqual(shown(treeRows(large, { search: "medizin klapp" })), ["-Medizin", "-Medizin::Herz", " Medizin::Herz::Klappen"]);
  assert.deepEqual(treeRows(large, { search: "geo klapp" }), []);
  assert.deepEqual(treeRows(large, { search: "fehlt" }), []);
});
