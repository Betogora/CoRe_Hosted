import assert from "node:assert/strict";
import test from "node:test";
import { createCoreDeck } from "#core/coreModel.ts";
import { buildDeckSheetNodes, type DeckSheetNode } from "./DeckSheet.tsx";

const deck = (id: string) => createCoreDeck({ id, name: id, source: "manual" });
const shape = (nodes: DeckSheetNode[]): unknown[] => nodes.map((node) => node.children.length ? [node.path, shape(node.children)] : node.path);

test("rows in tree order become nested sheet nodes with their paths", () => {
  const nodes = buildDeckSheetNodes([
    { deck: deck("a"), depth: 0, path: "a" }, { deck: deck("b"), depth: 1, path: "a / b" }, { deck: deck("c"), depth: 2, path: "a / b / c" }, { deck: deck("d"), depth: 1, path: "a / d" }, { deck: deck("e"), depth: 0, path: "e" },
  ]);
  assert.deepEqual(shape(nodes), [["a", [["a / b", ["a / b / c"]], "a / d"]], "e"]);
});
