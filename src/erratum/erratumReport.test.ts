import assert from "node:assert/strict";
import test from "node:test";
import type { ViewNode } from "./viewSnapshot.ts";
import { createErratumReport, ERRATUM_COMMENT_MAX, sendErratumReport, type ErratumDraft, type ErratumEnvironment, type ErratumReport } from "./erratumReport.ts";

const environment: ErratumEnvironment = {
  release: "0.2.0",
  url: "http://127.0.0.1:5190/kartenstapel?deck=abc",
  viewport: { width: 1440, height: 900 },
  pixelRatio: 2,
  theme: "dark",
  pointer: "fine",
  scroll: { x: 0, y: 0, content: 320.4 },
};
const draft: ErratumDraft = { id: "6F9619FF-8B86-4D01-B42D-00CF4FC964FF", kind: "bug", comment: "  Der Kartenkopf bricht mitten im Wort um.  ", boxes: [{ x: 10, y: 20, width: 100, height: 50 }] };

const node = (fields: Partial<ViewNode> & Pick<ViewNode, "rect">): ViewNode => ({ tag: "div", role: "", name: "", text: "", classes: [], data: {}, states: [], children: [], ...fields });
const view = [node({ tag: "main", role: "main", rect: { x: 0, y: 0, width: 1440, height: 900 }, children: [
  node({ tag: "h1", role: "heading", name: "Kartenstapel", states: ["level=1"], rect: { x: 10, y: 0, width: 300, height: 20 } }),
  node({ tag: "button", role: "button", name: "Lernen", rect: { x: 12, y: 22, width: 96, height: 46 } }),
] })];

function reportOf(result: ReturnType<typeof createErratumReport>): ErratumReport {
  assert.ok("report" in result, "error" in result ? result.error : "");
  return result.report;
}
function errorOf(result: ReturnType<typeof createErratumReport>): string {
  assert.ok("error" in result, "Meldung wurde unerwartet angenommen.");
  return result.error;
}

test("eine gültige Meldung trägt Art, Kommentar, Release und den Kontext der Ansicht", () => {
  assert.deepEqual(reportOf(createErratumReport(draft, environment, view)), {
    id: "6f9619ff-8b86-4d01-b42d-00cf4fc964ff",
    kind: "bug",
    comment: "Der Kartenkopf bricht mitten im Wort um.",
    release: "0.2.0",
    context: {
      url: "http://127.0.0.1:5190/kartenstapel?deck=abc",
      viewport: { width: 1440, height: 900 },
      pixelRatio: 2,
      theme: "dark",
      pointer: "fine",
      scroll: { x: 0, y: 0, content: 320 },
      location: { heading: "Kartenstapel", overlays: [] },
      boxes: [{ x: 10, y: 20, width: 100, height: 50, anchor: { heading: "Kartenstapel", region: { role: "main", name: "" }, role: "button", name: "Lernen", data: {}, card: null } }],
      cards: [],
      snapshot: ["- main @0,0 1440×900", '  - heading "Kartenstapel" (level=1) @10,0 300×20', '  - button "Lernen" @12,22 96×46'].join("\n"),
    },
  });
});

test("ohne Box gilt die ganze Ansicht", () => {
  assert.deepEqual(reportOf(createErratumReport({ ...draft, boxes: [] }, environment, [])).context.boxes, []);
});

test("der Kommentar ist Pflicht und auf die Tabellengrenze beschränkt", () => {
  assert.equal(errorOf(createErratumReport({ ...draft, comment: " \n\t " }, environment, [])), "Beschreibe kurz, was dir aufgefallen ist.");
  assert.match(errorOf(createErratumReport({ ...draft, comment: "ä".repeat(ERRATUM_COMMENT_MAX + 1) }, environment, [])), /höchstens 4000 Zeichen/);
  // Counted like char_length: an emoji is one character, not two UTF-16 units.
  assert.equal([...reportOf(createErratumReport({ ...draft, comment: "🧠".repeat(ERRATUM_COMMENT_MAX) }, environment, [])).comment].length, ERRATUM_COMMENT_MAX);
});

test("unbekannte Art, fehlerhafte ID und unvollständige Umgebung werden abgelehnt", () => {
  const incomplete = "Das Feedback ist unvollständig und wurde nicht gesendet.";
  assert.equal(errorOf(createErratumReport({ ...draft, kind: "lob" }, environment, [])), incomplete);
  assert.equal(errorOf(createErratumReport({ ...draft, id: "keine-uuid" }, environment, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, release: "" }, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, release: "x".repeat(65) }, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, url: "" }, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, viewport: { width: 0, height: 900 } }, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, pixelRatio: Number.NaN }, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, theme: "sepia" }, [])), incomplete);
  assert.equal(errorOf(createErratumReport(draft, { ...environment, scroll: { x: 0, y: Number.POSITIVE_INFINITY, content: null } }, [])), incomplete);
  assert.equal(errorOf(createErratumReport({ ...draft, boxes: [{ x: Number.NaN, y: 0, width: 10, height: 10 }] }, environment, [])), incomplete);
});

test("Boxen enden am Viewport; Boxen außerhalb entfallen", () => {
  const boxes = [{ x: 1400, y: 850, width: 100, height: 100 }, { x: 1500, y: 10, width: 40, height: 40 }, { x: -20, y: -10, width: 50.6, height: 30 }];
  assert.deepEqual(reportOf(createErratumReport({ ...draft, boxes }, environment, [])).context.boxes, [
    { x: 1400, y: 850, width: 40, height: 50, anchor: null },
    { x: 0, y: 0, width: 31, height: 20, anchor: null },
  ]);
});

function clientAnswering(answer: { error: { code?: string; message?: string } | null; status?: number } | Error, inserted: unknown[] = []) {
  return {
    from: (table: string) => ({
      insert: (row: unknown) => ({
        abortSignal: async () => {
          inserted.push([table, row]);
          if (answer instanceof Error) throw answer;
          return answer;
        },
      }),
    }),
  } as unknown as Parameters<typeof sendErratumReport>[0];
}

test("gesendet wird genau die geprüfte Meldung in erratum_reports", async () => {
  const report = reportOf(createErratumReport(draft, environment, []));
  const inserted: unknown[] = [];
  assert.equal(await sendErratumReport(clientAnswering({ error: null }, inserted), report), "sent");
  assert.deepEqual(inserted, [["erratum_reports", report]]);
  assert.deepEqual(Object.keys(report).sort(), ["comment", "context", "id", "kind", "release"], "nur die für Clients freigegebenen Spalten");
});

test("ein Duplikat der eigenen ID gilt als gesendet, fehlende Verbindung und Ablehnung nicht", async () => {
  const report = reportOf(createErratumReport(draft, environment, []));
  assert.equal(await sendErratumReport(clientAnswering({ error: { code: "23505" }, status: 409 }), report), "sent");
  assert.equal(await sendErratumReport(clientAnswering({ error: { code: "" }, status: 0 }), report), "offline");
  assert.equal(await sendErratumReport(clientAnswering(new TypeError("Failed to fetch")), report), "offline");
  assert.equal(await sendErratumReport(clientAnswering({ error: { code: "42501" }, status: 403 }), report), "failed");
  // A gateway answering with an HTML page carries no PostgREST code, yet the server was reached.
  assert.equal(await sendErratumReport(clientAnswering({ error: { message: "<html>" }, status: 502 }), report), "failed");
});
