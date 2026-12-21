import assert from "node:assert/strict";
import test from "node:test";
import { boardDecisions, parseBoardResult, renderBoardPage, renderBoardReport, type Board } from "./board.ts";
import { seededRandom, type EvalCase } from "./cases.ts";
import { definitionFor } from "./definitions.ts";
import type { AnswerRow } from "./generate.ts";
import type { AnswerResult } from "./score.ts";

const variant = definitionFor("card-variant-basic");
const evalCase = (id: string, category: string, extra: Partial<EvalCase> = {}): EvalCase =>
  ({ id, category, subject: "medizin", split: "train", request: { kind: "basic", source: { front: `Frage ${id}?`, back: "Antwort" } }, ...extra });
const row = (caseId: string, repetition: number, front: string | null): AnswerRow => ({
  caseId, repetition, outcome: front === null ? "rejected" : "answer", error: null, output: front === null ? null : { front, back: "Antwort" },
  model: "m", totalTokens: 1, costUsd: 0, latencyMs: 1, transcript: { request: null, response: null },
});

test("Board zieht reihum über die Kategorien, ohne Ablehnungsfälle und Fälle ohne angenommene Antwort, und fasst gleiche Wiederholungen zusammen", () => {
  const cases = [evalCase("a1", "a"), evalCase("a2", "a"), evalCase("a3", "a"), evalCase("b1", "b"), evalCase("r1", "b", { refuse: true }), evalCase("x1", "c")];
  const rows = [...["a1", "a2", "a3", "b1", "r1"].flatMap((id) => [row(id, 0, `Neu ${id}?`), row(id, 1, `Anders ${id}?`)]), row("x1", 0, null), row("x1", 1, null)];
  const decisions = boardDecisions(variant, "train-lauf", cases, rows, 3, seededRandom(1));
  assert.equal(decisions.length, 3);
  assert.deepEqual(decisions.map((decision) => decision.category).sort(), ["a", "a", "b"]);
  assert.ok(decisions.every((decision) => !["r1", "x1"].includes(decision.caseId)));
  const b1 = decisions.find((decision) => decision.caseId === "b1")!;
  assert.deepEqual(b1, {
    id: "card-variant-basic/train-lauf/b1", requestType: "card-variant-basic", run: "train-lauf", caseId: "b1", category: "b", trap: false,
    input: { vorderseite: "Frage b1?", rueckseite: "Antwort" },
    outputs: [{ repetitions: [0], fields: { vorderseite: "Neu b1?", rueckseite: "Antwort" } }, { repetitions: [1], fields: { vorderseite: "Anders b1?", rueckseite: "Antwort" } }],
  });
  const [referenced] = boardDecisions(variant, "train-lauf", [evalCase("a1", "a", { reference: ["Fakt 1", "Fakt 2"] })], [row("a1", 0, "Neu a1?")], 1, seededRandom(1));
  assert.equal(referenced.input.referenz, "Fakt 1\nFakt 2");
  const merged = boardDecisions(variant, "train-lauf", [evalCase("a1", "a")], [row("a1", 0, "Neu a1?"), row("a1", 1, "Neu a1?")], 5, seededRandom(1));
  assert.deepEqual(merged[0].outputs, [{ repetitions: [0, 1], fields: { vorderseite: "Neu a1?", rueckseite: "Antwort" } }]);
  assert.throws(() => boardDecisions(definitionFor("source-cards"), "lauf", [], [], 1, seededRandom(1)), /nur für Anfragetypen mit einem Richtereintrag/);
});

const board: Board = {
  name: "runde-1", date: "2026-12-04",
  decisions: [
    { id: "card-variant-basic/a1", requestType: "card-variant-basic", run: "lauf", caseId: "a1", category: "a", trap: false, input: { vorderseite: "Frage a1? </script><b>", rueckseite: "Antwort" },
      outputs: [{ repetitions: [0], fields: { vorderseite: "Neu a1?", rueckseite: "Antwort" } }, { repetitions: [1], fields: { vorderseite: "Anders a1?", rueckseite: "Antwort" } }] },
    { id: "card-variant-basic/b1", requestType: "card-variant-basic", run: "lauf", caseId: "b1", category: "b", trap: true, input: { vorderseite: "Frage b1?", rueckseite: "Antwort" },
      outputs: [{ repetitions: [0, 1], fields: { vorderseite: "Neu b1?", rueckseite: "Antwort" } }] },
  ],
};

test("Ergebnis des Boards: fremdes Board und abweichende Ausgaben werden abgelehnt", () => {
  const decisions = [{ id: "card-variant-basic/a1", comment: "", outputs: [{ rating: "good", tags: [] }, { rating: null, tags: [] }] }];
  assert.equal(parseBoardResult(board, { board: "runde-1", decisions }).decisions.length, 1);
  assert.throws(() => parseBoardResult(board, { board: "andere", decisions }), /gehört zum Board andere/);
  assert.throws(() => parseBoardResult(board, { board: "runde-1", decisions: [{ ...decisions[0], outputs: [{ rating: "good", tags: [] }] }] }), /passt nicht zum Board/);
  assert.throws(() => parseBoardResult(board, { board: "runde-1", decisions: [{ ...decisions[0], outputs: [{ rating: "super", tags: [] }, { rating: null, tags: [] }] }] }), /Exportformat/);
});

test("Bericht zählt Urteile und Tags je Anfragetyp und stellt sie dem Eval gegenüber", () => {
  const result = parseBoardResult(board, { board: "runde-1", decisions: [
    { id: "card-variant-basic/a1", comment: "B klingt gestelzt.", outputs: [{ rating: "good", tags: [] }, { rating: "flawed", tags: ["klingt unnatürlich"] }] },
    { id: "card-variant-basic/b1", comment: "", outputs: [{ rating: "unusable", tags: ["verrät die Antwort", "klingt unnatürlich"] }] },
  ] });
  const judged = (caseId: string, repetition: number, main: number, criteria: Record<string, number>): AnswerResult =>
    ({ caseId, repetition, category: "a", trap: false, outcome: "answer", criteria, main, costUsd: 0, latencyMs: 1, totalTokens: 1, model: "m" });
  const report = renderBoardReport(board, result, new Map([["card-variant-basic/lauf", [judged("a1", 0, 0, { M2: 1, M6: 0 }), judged("a1", 1, 1, { M2: 1, M6: 1 }), judged("b1", 0, 1, { M2: 1, M6: 1 })]]]));
  assert.match(report, /\| Variante Frage\/Antwort \| 3 \| \*\*33 %\*\* \(1 von 3\) \| \*\*33 %\*\* \(1 von 3\) \| \*\*33 %\*\* \(1 von 3\) \| 2 von 3 \/ 1 von 3 \|/);
  assert.match(report, /- Variante Frage\/Antwort: klingt unnatürlich 2, verrät die Antwort 1/);
  assert.match(report, /\*\*Ausgabe A\*\* \(Wiederholung 0\): Gut; Eval durchgefallen \(M6\)/);
  assert.match(report, /\*\*Ausgabe A\*\* \(Wiederholung 0, 1\): Taugt nicht – verrät die Antwort, klingt unnatürlich; Eval bestanden/);
  assert.match(report, /\*\*Kommentar:\*\* B klingt gestelzt\./);
  assert.match(report, /`api\/ai\/card-variant\.ts`/);
});

test("Boardseite trägt die Daten unverändert und lässt Karteninhalte den Datenblock nicht beenden", () => {
  const page = renderBoardPage(board);
  const data = page.match(/<script type="application\/json" id="board-data">(.*?)<\/script>/s)![1];
  assert.ok(!data.includes("</script"));
  assert.deepEqual((JSON.parse(data) as { board: Board }).board, board);
  assert.ok(!page.includes("prefers-color-scheme"));
});
