import assert from "node:assert/strict";
import test from "node:test";
import { markTables } from "./cardTables.ts";

const row = (cells: string[], tag = "td") => `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
const table = (...rows: string[]) => `<table>${rows.join("")}</table>`;
/** Per row the marks of its cells: H head, N number, - none. */
const marks = (html: string) => [...markTables(html).matchAll(/<tr\b[^>]*>([^]*?)(?=<tr\b|<\/table>)/g)].map(([, cells]) =>
  [...cells.matchAll(/<t[dh]\b([^>]*)>/g)].map(([, attributes]) => (attributes.includes("core-table-head") ? "H" : "") + (attributes.includes("core-table-number") ? "N" : "") || "-").join(" "));

test("Zahlenspalten stehen samt Kopf rechts, der Inhalt bleibt unverändert", () => {
  const source = table(row(["Einheit", "Sekunden"], "th"), row(["Minute", "60"]), row(["Stunde", "3600"]));
  assert.deepEqual(marks(source), ["H HN", "- N", "- N"]);
  assert.equal(markTables(source).replace(/ class="[^"]*"/g, ""), source);
  assert.deepEqual(marks(table(row(["A", "B"], "th"), row(["1.200,5", "&lt; 5&nbsp;%"]), row(["−3", "–"]), row(["", "<b>0,7</b>"]))), ["HN HN", "N N", "N N", "N N"], "Vorzeichen, Vergleiche, leere Zellen und Striche");
});

test("Gemischte Spalten, Bereiche, Kennungen, Bilder und einzelne Zahlen bleiben links", () => {
  for (const values of [["60", "3 min"], ["120/80", "140/90"], ["12–16", "80–96"], ["007", "008"], ["60", '<img src="a.png">'], ["60", ""], ["1.", "2."]]) {
    assert.deepEqual(marks(table(row(["A", "B"], "th"), ...values.map((value) => row(["x", value])))), ["H H", "- -", "- -"], values.join(" und "));
  }
});

test("Eigene Ausrichtung der Autoren gilt für die ganze Spalte oder Tabelle", () => {
  assert.deepEqual(marks('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td style="text-align:center">1</td></tr><tr><td>2</td><td>2</td></tr></table>'), ["HN H", "N -", "N -"]);
  assert.deepEqual(marks('<table style="text-align:center"><tr><td>1</td></tr><tr><td>2</td></tr></table>'), ["-", "-"]);
  assert.match(markTables('<table><tr><td class="wert">1</td></tr><tr><td>2</td></tr></table>'), /<td class="wert core-table-number">1/);
});

test("Eine fette erste Zeile ist ein Kopf, Zeilenköpfe und durchweg fette Tabellen nicht", () => {
  assert.deepEqual(marks(table(row(["", "<b>Crohn</b>", "<div><strong>Colitis</strong></div>"]), row(["<b>Ort</b>", "Ileum", "Kolon"]))), ["H H H", "- - -"]);
  assert.deepEqual(marks(table(row(["<b>Ort</b>", "Ileum"]), row(["<b>Klinik</b>", "Diarrhö"]))), ["- -", "- -"]);
  assert.deepEqual(marks(table(row(["<b>A</b>", "<b>B</b>"]), row(["<b>C</b>", "<b>D</b>"]))), ["- -", "- -"]);
  assert.deepEqual(marks("<table><tr><th>Ort</th><td>Ileum</td></tr><tr><th>Klinik</th><td>Diarrhö</td></tr></table>"), ["- -", "- -"]);
  assert.deepEqual(marks(table(row(["Nur", "eine Zeile"], "th"))), ["- -"]);
});

test("Lücken und Bilder werden nicht als fette Überschrift gewertet", () => {
  for (const value of ['<img src="herz.png">', '<mark class="core-active-cloze">…</mark>', 'Herz']) {
    const data = row(["<b>Organ</b>", value]);
    assert.deepEqual(marks(table(row(["<b>Typ</b>", "<b>Name</b>"]), data)), ["H H", "- -"]);
    assert.deepEqual(marks(table(data, row(["<b>Ort</b>", "Brustkorb"]))), ["- -", "- -"]);
  }
});

test("Verbundene und verschachtelte Zellen und fehlende Endtags verschieben keine Spalte", () => {
  assert.deepEqual(marks('<table><thead><tr><th rowspan="2">Grad</th><th colspan="2">mmHg</th></tr><tr><th>sys</th><th>dia</th></tr></thead><tbody><tr><td>1a</td><td>140</td><td>90</td></tr><tr><td>2a</td><td>160</td><td>100</td></tr></tbody></table>'), ["H H", "HN HN", "- N N", "- N N"]);
  assert.deepEqual(marks("<table><tr><td>a<td>1<tr><td>b<td>2</table>"), ["- N", "- N"]);
  const nested = markTables(table(row(["x", table(row(["1"]), row(["2"]))]), row(["y", "3"])));
  assert.equal(nested.match(/core-table-number/g)?.length, 2, "nur die innere Tabelle hat eine Zahlenspalte");
  assert.match(markTables(table("<thead>" + row(["Titel"], "th") + "</thead>", row([nested]))), /<th class="core-table-head">Titel/);
});

test("Lücken verraten durch die Ausrichtung nichts und verschieben beim Aufdecken nichts", () => {
  const sheet = (gap: string, others: string[]) => marks(table(row(["A", "B"], "th"), row(["x", `<mark class="core-active-cloze">${gap}</mark>`]), ...others.map((value) => row(["y", value]))));
  for (const others of [["1", "2"], ["1"], ["eins", "2"]]) assert.deepEqual(sheet("[…]", others), sheet("60", others));
  assert.deepEqual(sheet("keine", ["1", "2"]), sheet("[…]", ["1", "2"]));
  assert.deepEqual(sheet('<div style="text-align:center">60</div>', ["1", "2"]), sheet("[…]", ["1", "2"]));
});

test("Die Spaltenerkennung bleibt bei großen, verschachtelten und unvollständigen Tabellen begrenzt", () => {
  const start = performance.now();
  markTables(`<table>${'<tr><td colspan="9999999" rowspan="9999999">1</td><td>2</td></tr>'.repeat(5_000)}</table>`);
  markTables("<table><tr>" + "<td>".repeat(50_000));
  markTables("<table>".repeat(20_000));
  const nested = "<table><tr><td>".repeat(5_000) + "Text" + "</td></tr></table>".repeat(5_000);
  assert.equal(markTables(nested), nested);
  markTables(`<table><tr><td>${"<b>".repeat(50_000)}</td><td>x</td></tr><tr><td>1</td></tr></table>`);
  assert.ok(performance.now() - start < 1_500);
  assert.equal(markTables("ohne Tabelle"), "ohne Tabelle");
});
