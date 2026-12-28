import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { ANKI_PACKAGE_MAX_BYTES, readAnkiPackage, type AnkiPackage, type AnkiPackageMediaFile } from "./apkgImportInternal.ts";
import { createNote, planNoteContentChange } from "./coreModel.ts";
import { mergeTranslations, parseEnhancedMaskSvg, parseImageOcclusionField, retranslateNoteContent, translateAnkiPackage, type NoteTypeSource } from "./apkgNoteTranslation.ts";
import { renderCard, renderNoteSpeech, type NotePresentationTheme } from "./notePresentation.ts";
import { packagedScriptFiles } from "./originalLayout.ts";
import { createZipWriter } from "./zipWriter.ts";

const IMPORTED_AT = "2026-10-07T12:00:00.000Z";
const CREATED_SECONDS = Date.parse("2026-01-01T00:00:00.000Z") / 1000;

function model(id: string, fields: string[], templates: Array<[string, string]>, options: { kind?: number; stock?: number; name?: string } = {}) {
  return {
    id,
    name: options.name ?? `Notiztyp ${id}`,
    type: options.kind ?? 0,
    config: { kind: options.kind ?? 0, originalStockKind: options.stock ?? 0, css: "" },
    flds: fields.map((name, ord) => ({ name, ord })),
    tmpls: templates.map(([qfmt, afmt], ord) => ({ name: `Karte ${ord + 1}`, ord, qfmt, afmt })),
  };
}

function media(name: string, sha1: string): AnkiPackageMediaFile {
  return { name, entryName: name, sha1, size: 1, mimeType: "image/png", readBytes: async () => new Uint8Array([1]) };
}

function ankiPackage(input: Partial<AnkiPackage> & Pick<AnkiPackage, "models" | "notes" | "cards">): AnkiPackage {
  return {
    file: { name: "test.apkg", size: 1 },
    packageFormat: "latest",
    collectionCreatedAt: CREATED_SECONDS,
    decks: [{ id: "10", name: "Stapel", filtered: false }],
    reviewHistory: { entries: [], totalRows: 0, skippedRows: 0, resetsByCard: {} },
    media: { format: "media-entries", files: [] },
    detected: { notes: input.notes.length, cards: input.cards.length, reviews: 0 },
    ...input,
  };
}

const basic = model("1", ["Front", "Back"], [["{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"]], { stock: 1 });
const note = (id: string, mid: string, fields: string[], tags = "") => ({ id, guid: `guid-${id}`, mid, flds: fields.join("\u001f"), tags });
const card = (id: string, nid: string, ord = 0, state: Record<string, unknown> = {}) => ({ id, nid, did: "10", ord, type: 0, queue: 0, due: 1, ivl: 0, factor: 0, reps: 0, lapses: 0, odid: 0, odue: 0, flags: 0, data: "", ...state });

test("Medien werden normalisiert, je SHA-1 einmal übernommen und nur aus src, poster und [sound:] gelesen", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 1: basic },
    notes: [note("100", "1", ['<img src="kopie.png"> <img src="Ärzte.png"> <a href="link.png">Link</a>', "[sound:fehlt.mp3]"])],
    cards: [card("200", "100")],
    media: { format: "media-entries", files: [media("bild.png", "aaa"), media("kopie.png", "aaa"), media("Ärzte.png", "bbb"), media("schrift.woff", "ccc")] },
  }), { importedAt: IMPORTED_AT });

  const front = graph.notes[0].content.fields[0].html;
  assert.match(front, /src="bild\.png"/);
  assert.match(front, /src="Ärzte\.png"/);
  assert.deepEqual(graph.mediaFiles.map((file) => file.name).sort(), ["bild.png", "Ärzte.png"]);
  assert.match(graph.noteSources[0].fields[0], /src="bild\.png"/);
  assert.deepEqual(graph.report.missingMedia, ["fehlt.mp3"]);
});

test("Ein [latex]-Block, den nur LaTeX setzen kann, wird zum fertigen Bild des Pakets", async () => {
  const table = String.raw`\begin{tabular}{ll}a &amp; b\\c & d\end{tabular}`;
  const picture = "latex-e42335b5f3308ff25cd8c15e3d7b88eb55a31d72.png";
  const translate = async (field: string, name = picture) => {
    const graph = await translateAnkiPackage(ankiPackage({ models: { 1: basic }, notes: [note("100", "1", [field, "x"])], cards: [card("200", "100")], media: { format: "media-entries", files: [media(name, "aaa")] } }), { importedAt: IMPORTED_AT });
    return { html: graph.notes[0].content.fields[0].html, media: graph.mediaFiles.map((file) => file.name) };
  };
  const drawn = await translate(`Tabelle [latex]${table}[/latex]`);
  assert.match(drawn.html, new RegExp(`^Tabelle <img class="latex" src="${picture}" alt="[^"]*tabular`));
  assert.deepEqual(drawn.media, [picture]);
  assert.match((await translate(`[latex]${table}[/latex]`, "anderes.png")).html, /^\[latex\]/, "ohne Bild im Paket bleibt der Quelltext");
  const formula = await translate("[latex]$x^2$[/latex]", "latex-5ad3a4d0c3f0eb8c5dd8b8ea2d6f5a4d8c1a0d0e.png");
  assert.deepEqual([formula.html, formula.media], ["[latex]$x^2$[/latex]", []], "Formeln setzt CoRe selbst");
});

test("Ungültige Übersetzungen fallen auf eine Feldliste zurück, ohne die Anki-Karte zu verlieren", async () => {
  const choice = model("2", ["Question", "QType (0=kprim,1=mc,2=sc)", "Q_1", "Q_2", "Q_3", "Answers"], [[
    '{{Question}}<table id="qtable"></table><div id="Q_solutions">{{Answers}}</div>', "{{Question}}",
  ]], { stock: 1 });
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 2: choice },
    notes: [note("100", "2", ["Welche?", "1", "A", "B", "C", "1 0"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.notes[0].translator, { id: "field-list", version: 6 });
  assert.equal(graph.notes[0].content.interaction.kind, "reveal");
  assert.deepEqual(graph.cards.map((item) => [item.promptKey, item.ankiCardId]), [["anki-0", "200"]]);
  assert.equal(graph.report.notetypes[0].translator.id, "multiple-choice-for-anki");
  assert.equal(graph.report.notetypes[0].fallbackNotes, 1);
  // Re-translation needs the raw fields, including those a translator consumes.
  assert.deepEqual(graph.noteSources, [{ noteId: graph.notes[0].id, noteTypeSourceId: graph.noteTypeSources[0].id, fields: ["Welche?", "1", "A", "B", "C", "1 0"] }]);
});

test("Quizvorlagen mit einem Feld je Option und Buchstaben als Lösung werden Auswahlfragen, wenn ein Script die Optionen aufbaut", async () => {
  const names = ["Question", "option_1 (A)", "option_2 (B)", "option_3 (C)", "Ans", "Explanation"];
  const front = "<div>{{Question}}</div>{{option_1 (A)}}{{option_2 (B)}}{{option_3 (C)}}";
  const translate = (fields: string[], script: string) => translateAnkiPackage(ankiPackage({
    models: { 2: model("2", names, [[front + script, "{{Question}}{{Ans}}{{Explanation}}"]]) }, notes: [note("100", "2", fields)], cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  const quiz = async (answer: string) => (await translate(["Welche?", "Eins", "", "Drei", answer, "Darum"], "<script>shuffle()</script>")).notes[0].content;

  const single = await quiz(" c ");
  assert.deepEqual(single.interaction, { kind: "choice", mode: "single", options: [{ id: "o1", html: "Eins", correct: false }, { id: "o2", html: "Drei", correct: true }] });
  assert.deepEqual(single.fields.map((field) => [field.name, field.role]), [["Question", "prompt"], ["Explanation", "extra"]]);
  const multiple = (await quiz("A, C")).interaction;
  assert.deepEqual(multiple.kind === "choice" && [multiple.mode, multiple.options.every((option) => option.correct)], ["multiple", true]);
  assert.equal((await quiz("siehe Buch")).interaction.kind, "reveal", "eine Lösung aus Worten folgt der Vorlage");
  assert.equal((await quiz("ca")).interaction.kind, "reveal", "Buchstaben ohne Trenner zählen nur in ihrer Reihenfolge");
  assert.equal((await quiz("B")).interaction.kind, "reveal", "eine leere Option ist keine Lösung");
  assert.equal((await translate(["Welche?", "Eins", "Zwei", "", "A", ""], "")).notes[0].content.interaction.kind, "reveal", "ohne Script zeigt die Vorlage selbst, was sie fragt");
  const folded = await translate(["Welche?", "Eins", "Zwei", "", "A", "Darum A"], "<details><summary>Prüfen</summary>{{Explanation}}</details><script>pruefe()</script>");
  assert.deepEqual(folded.notes[0].content.fields.map((field) => [field.name, field.role]), [["Question", "prompt"], ["Explanation", "extra"]], "eine vorn eingeklappte Erklärung verrät nichts");
});

test("Jede Lücke wird eine Karte, auch in Feldern namens Extra oder Quelle und nur auf der Rückseite", async () => {
  const translate = async (names: string[], front: string, back: string, fields: string[]) => {
    const graph = await translateAnkiPackage(ankiPackage({
      models: { 2: model("2", names, [[front, back]], { kind: 1 }) }, notes: [note("100", "2", fields)], cards: [card("200", "100"), { ...card("201", "100"), ord: 1 }],
    }), { importedAt: IMPORTED_AT });
    return [graph.cards.map((item) => item.promptKey).sort(), graph.notes[0].content.fields.map((field) => field.role)];
  };
  const both = "{{cloze:Text}}<br>{{cloze:Extra}}";
  assert.deepEqual(await translate(["Text", "Extra"], both, both, ["{{c1::Rom}}", "{{c2::Tiber}}"]), [["cloze:1", "cloze:2"], ["prompt", "prompt"]]);
  assert.deepEqual(await translate(["Text", "Extra"], both, both, ["{{c1::Rom}} {{c2::Paris}}", "am Tiber"]), [["cloze:1", "cloze:2"], ["prompt", "extra"]], "ohne Lücke bleibt es Zusatz");
  const back = "{{cloze:Text}}<br>{{cloze:Quelle}}";
  assert.deepEqual(await translate(["Text", "Quelle"], "{{cloze:Text}}", back, ["{{c1::Rom}}", "{{c2::Buch}}"]), [["cloze:1", "cloze:2"], ["prompt", "prompt"]]);
  assert.deepEqual(await translate(["Text", "Quelle"], "{{cloze:Text}}", back, ["{{c1::Rom}} {{c2::Paris}}", "{{c2::Buch}}"]), [["cloze:1", "cloze:2"], ["prompt", "source"]], "eine schon gefragte Nummer braucht hinten kein Fragefeld");
});

test("Eine Quizvorlage als Lückentext wird Auswahlfrage, solange ihre Lücke leer ist", async () => {
  const front = "<p>{{cloze:Question}}</p><script>baue('{{Options}}', '{{Answer}}')</script>";
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 2: model("2", ["Question", "Options", "Answer", "Notes", "Shuffle"], [[front, `${front}<script>zeige('{{Notes}}', '{{Shuffle}}')</script>`]], { kind: 1 }) },
    notes: [note("100", "2", ["Hauptstadt?{{c1:: }}", "Rom||Paris", "B", "Seine", "true"]), note("101", "2", ["An der Seine liegt {{c1::Paris}}.", "Rom||Paris", "B", "Seine", ""])],
    cards: [card("200", "100"), card("201", "101")],
  }), { importedAt: IMPORTED_AT });
  assert.deepEqual(graph.notes[0].content.interaction, { kind: "choice", mode: "single", options: [{ id: "o1", html: "Rom", correct: false }, { id: "o2", html: "Paris", correct: true }] });
  assert.deepEqual(graph.notes[0].content.fields.map((field) => [field.html, field.role]), [["Hauptstadt?", "prompt"], ["Seine", "extra"], ["true", "note"]], "ein Schalter ist kein Inhalt");
  assert.equal(graph.notes[1].content.interaction.kind, "cloze", "eine gefüllte Lücke fragt selbst");
  assert.deepEqual(graph.cards.map((item) => item.ankiCardId), ["200", "201"]);
});

test("Quizvorlagen mit allen Optionen in einem Feld werden Auswahlfragen", async () => {
  const translate = async (options: string, answer: string, script = "baue(feld.split('|'))") => (await translateAnkiPackage(ankiPackage({
    models: { 2: model("2", ["Question", "Options", "Answer", "Kind"], [[`<b>{{Kind}}</b>{{Question}}<i hidden>{{Options}}</i><script>${script}</script>`, "{{Question}}{{Answer}}"]]) },
    notes: [note("100", "2", ["Welche?", options, answer, "Fall"])], cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT })).notes[0].content;
  const chosen = async (...input: Parameters<typeof translate>) => {
    const { interaction } = await translate(...input);
    return interaction.kind === "choice" && interaction.options.map((option) => `${option.html}${option.correct ? "+" : ""}`);
  };

  assert.deepEqual(await chosen("a) Rom|<b>b) Paris</b>|c) Oslo", "a), c)"), ["Rom+", "<b>Paris</b>", "Oslo+"]);
  assert.deepEqual(await chosen("Rom || A. Paris", "B"), ["Rom", "A. Paris+"], "nur fortlaufende Kennungen gehören nicht zur Option");
  for (const unclear of ["P(A|B)<br>P(B|A)", "a) Erste Zeile<br>zweite Zeile<br>b) Paris", "Wähle:<br>a) Rom<br>b) Paris", "b) Paris|a) Rom", "a) Rom|c) Paris|d) Oslo", "a) |x|<br>b) |y|"]) {
    assert.equal(await chosen(unclear, "A"), false, `offen bleibt, was eine Option ist: ${unclear}`);
  }
  assert.deepEqual(await chosen("<div>a) Rom|</div><div>b) Paris</div>", "b.)"), ["Rom", "Paris+"], "ein Trenner am Zeilenende trennt nur einmal");
  assert.equal(await chosen("0|A|B|AB", "D) AB"), false, "der Text der Lösung zählt nicht als weitere Buchstaben");
  assert.deepEqual(await chosen("Rom<br>Paris<div>Oslo</div>", "C"), ["Rom", "Paris", "Oslo+"]);
  const button = (letter: string, text: string) => `<details><summary><span>${letter}</span><b>${text}</b></summary></details>`;
  assert.deepEqual(await chosen(`${button("A", "Rom")}\n${button("B", "Paris")}`, "B"), ["<span></span><b>Rom</b>", "<span></span><b>Paris</b>+"], "aufklappbar war nur die Schaltfläche der Vorlage");
  assert.deepEqual(await chosen("<span>A</span>|<span>B</span>", "B"), ["<span>A</span>", "<span>B</span>+"], "ein Buchstabe allein ist die Option");
  assert.deepEqual(await chosen("Rom||Paris", "2", "const richtig = parseInt(feld.textContent, 10) - 1"), ["Rom", "Paris+"]);
  assert.equal(await chosen("Rom||Paris", "1"), false, "ohne Hinweis im Script kann die Zählung bei null beginnen");
  assert.equal(await chosen("Rom||Paris", "D"), false);
  assert.deepEqual(await chosen("P(A|B)||P(B)", "A"), ["P(A|B)+", "P(B)"], "ein doppelter Strich lässt den einfachen in der Option");
  assert.deepEqual(await chosen("\\\\(x\\\\)||\\\\(y\\\\)", "2", "const optionen = '{{Options}}'.split('||').map((text, i) => ({ key: Number.parseInt(i) + 1, text }))"), ["\\(x\\)", "\\(y\\)+"], "im Script-Text verdoppelte Rückstriche");
  assert.deepEqual(await chosen("\\\\(x\\\\)||y", "A", "baue()\"></script><i data-x=\"{{Options}}\"></i><script>"), ["\\\\(x\\\\)+", "y"], "in einem Attribut steht das Feld unverändert");
});

test("Quizvorlagen ohne Lösungsfeld: richtig ist die markierte oder die erste Option der Quelle", async () => {
  const translate = async (names: string[], front: string, rows: string[][]) => (await translateAnkiPackage(ankiPackage({
    models: { 2: model("2", names, [[front, "{{FrontSide}}"]]) },
    notes: rows.map((row, index) => note(String(100 + index), "2", row)), cards: rows.map((_row, index) => card(String(200 + index), String(100 + index))),
  }), { importedAt: IMPORTED_AT })).notes.map(({ content: { interaction } }) => interaction.kind === "choice" ? interaction.options.map((option) => `${option.html}${option.correct ? "+" : ""}`) : interaction.kind);

  const flags = ["questionText", "answer1", "answer2", "is-correct-answer-1", "is-correct-answer-2"];
  assert.deepEqual(await translate(flags, "{{questionText}}<i hidden>{{answer1}}{{answer2}}</i><script>baue()</script>", [
    ["Welche?", "Rom", "Paris", "false", "true"], ["Welche?", "Rom", "Paris", "n", "Y"], ["Welche?", "Rom", "Paris", "false", ""], ["Welche?", "Rom", "Paris", "wrong", "true"],
  ]), [["Rom", "Paris+"], ["Rom", "Paris+"], "reveal", "reveal"]);
  assert.deepEqual(await translate(["Front", "Answer", "Answer 2", "Answer 3"], "{{Front}}<button>Prüfen</button>", [["Ampere?", "a", "Ampere", "amp"]]), ["reveal"], "weitere Schreibweisen einer Antwort sind keine Optionen");

  const quizzes = await translate(["Front", "Choices"], '{{Front}}<textarea id="multiple-choice-choices" hidden>{{Choices}}</textarea><script>baue()</script>',
    Array.from({ length: 8 }, (_, index) => [`Frage ${index}`, `Richtig ${index}<br>Falsch A<br>Falsch B`]));
  assert.ok(quizzes.every((options, index) => Array.isArray(options) && options.length === 3 && options.includes(`Richtig ${index}+`)));
  assert.ok(new Set(quizzes.map((options, index) => options.indexOf(`Richtig ${index}+`))).size > 1, "die Stelle verrät die Lösung nicht");
  assert.deepEqual(await translate(["Front", "Choices"], "{{Front}}<i hidden>{{Choices}}</i><script>baue()</script>", [["Frage", "Rom<br>Paris"]]), ["reveal"], "ohne das bekannte Script bleibt die Lösung offen");
});

test("Quizvorlagen behalten Fallbericht, alle Karten und die Frage, wenn keine Auswahlfrage entsteht", async () => {
  const names = ["ID", "Passage", "Question", "Option A", "Option B", "Answer"];
  const front = "{{Passage}}<p>{{Question}}</p>{{Option A}}{{Option B}}<script>baue()</script>";
  const back = "{{FrontSide}}<hr id=answer>{{Answer}}";
  const translate = (answer: string, templates: Array<[string, string]>) => translateAnkiPackage(ankiPackage({
    models: { 2: model("2", names, templates) }, notes: [note("100", "2", ["17", "Ein Fall", "Welche?", "Rom", "Paris", answer])],
    cards: templates.map((_, ord) => card(String(200 + ord), "100", ord)),
  }), { importedAt: IMPORTED_AT });

  const quiz = (await translate("B", [[front, back]])).notes[0];
  assert.equal(quiz.content.interaction.kind, "choice");
  assert.deepEqual(quiz.content.fields.filter((field) => field.role === "prompt").map((field) => field.name), ["Passage", "Question"]);
  const words = (await translate("Paris.", [[front, back]])).notes[0];
  assert.equal(words.translator?.id, "generic");
  assert.deepEqual(words.content.fields.filter((field) => field.role === "prompt").map((field) => field.name), ["Passage", "Question", "Option A", "Option B"]);
  assert.deepEqual((await translate("B", [[front, back], ["{{Passage}}<script>x()</script>", back]])).cards.map((item) => item.promptKey), ["anki-0", "anki-1"]);
});

test("Geänderte Basic-Vorlagen und Zusatzfelder werden generisch übersetzt; nur unveränderte Vorlagen gelten als Basic", async () => {
  const changed = model("3", ["Front", "Back"], [["Frage: {{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"]], { stock: 1 });
  const anking = model("4", ["Text", "Extra", "Personal Notes", "One by one", "Amboss-Link"], [[
    '{{cloze:Text}}{{#Personal Notes}}<a class="hint" onclick="toggle()">Notizen</a><div>{{Personal Notes}}</div>{{/Personal Notes}}',
    "{{cloze:Text}}<hr>{{Extra}}{{Amboss-Link}}<script>var einzeln = '{{One by one}}'</script>",
  ]], { kind: 1, stock: 5 });
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 1: basic, 3: changed, 4: anking },
    notes: [note("100", "1", ["F", "A"]), note("101", "3", ["F", "A"]), note("102", "4", ["{{c1::Troponin}}", "", "Eigene Notiz", "y", ""])],
    cards: [card("200", "100"), card("201", "101"), card("202", "102")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.cards.map((item) => item.promptKey), ["forward", "anki-0", "cloze:1"]);
  assert.deepEqual(graph.report.notetypes.map((report) => report.translator.id), ["anki-basic", "generic", "anking"]);
  assert.deepEqual(graph.report.notetypes[2].fieldRoles, { Text: "prompt", Extra: "extra", "Personal Notes": "hint", "One by one": "note", "Amboss-Link": "source" });
  assert.deepEqual(graph.report.notetypes[2].unmappedFields, ["One by one"]);
  const instruction = graph.notes[1].content.interaction;
  assert.equal(instruction.kind === "reveal" && instruction.prompts[0].instruction, "Frage: …");
  assert.equal(graph.notes[0].importedContentRevision, graph.notes[0].contentRevision);
});

test("Nur beim Bearbeiten sichtbar sind Felder, die keine Vorlage nennt, auch nicht als Schalter oder im Script", async () => {
  const editorOnly = async (fields: string[], front: string, back: string, options = {}) => {
    const graph = await translateAnkiPackage(ankiPackage({
      models: { 1: model("1", fields, [[front, back]], options) }, notes: [note("100", "1", fields.map((_, index) => index ? "Wert" : "{{c1::A}} Frage"))], cards: [card("200", "100")],
    }), { importedAt: IMPORTED_AT });
    const [report] = graph.report.notetypes;
    return [report.unmappedFields, report.editorOnlyFields];
  };
  const back = "{{FrontSide}}<hr id=answer>{{Back}}";
  assert.deepEqual(await editorOnly(["Front", "Back", "Notiz"], "{{Front}}", back), [["Notiz"], ["Notiz"]]);
  assert.deepEqual(await editorOnly(["Front", "Back", "Umkehren"], "{{#Umkehren}}{{Front}}{{/Umkehren}}", back), [["Umkehren"], []], "Bedingung");
  assert.deepEqual(await editorOnly(["Front", "Back", "Ohne"], "{{^ Ohne }}{{Front}}{{/ Ohne }}{{Front}}", back), [["Ohne"], []], "verneinte Bedingung mit Leerzeichen");
  assert.deepEqual(await editorOnly(["Front", "Back", "Farbe"], '<p class="{{Farbe}}">{{Front}}</p>', back), [["Farbe"], []], "Attribut");
  assert.deepEqual(await editorOnly(["Text", "Extra", "One by one", "Datum"], "{{cloze:Text}}", "{{cloze:Text}}<br>{{Extra}}<script>var einzeln = '{{One by one}}'</script>", { kind: 1, stock: 5 }).then(([, only]) => only), ["Datum"], "Script");
  assert.deepEqual(await editorOnly(["Front", "Back", "Note ID"], "{{Front}}", `${back}<p>{{Note ID}}</p>`), [["Note ID"], []], "steht auf der Karte");
});

test("Ankizin-artige Vorlagen: Kopfzeilen-Metadaten, Rückseiten-Buttons, Link-Ziele und Anweisung aus der Fragezeile", async () => {
  const header = '<div class="header"><strong>{{Source}}</strong> | {{#Note ID}}<button onclick="f()">ID</button>{{/Note ID}}<div style="display:none">{{Note ID}}</div>'
    + '<a href="https://forms.example/errata?entry={{Note ID}}"><button>Errata</button></a></div><hr>';
  const back = '{{#Klinik}}<button onclick="f()">Klinik</button><div>{{Klinik}}</div>{{/Klinik}}{{#AMBOSS-Link}}<a href="{{AMBOSS-Link}}">AMBOSS</a>{{/AMBOSS-Link}}';
  const muscles = model("6", ["Titel", "Muskel", "Ursprung", "Klinik", "AMBOSS-Link", "Source", "Note ID"], [[
    `${header}<div class="titel">{{edit:Titel}}</div><p></p> Wo liegt der <i>Ursprung</i> des <div class="muskel">{{edit:Muskel}}</div>?<p></p>`,
    `${header}<div>{{Titel}}</div><p></p>{{edit:Ursprung}}${back}`,
  ]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 6: muscles },
    notes: [note("100", "6", ["Rotatorenmanschette", "M. supraspinatus", "Fossa supraspinata", "Impingement", "https://next.amboss.com/de/article/x", "AMBOSS", "1565424901299"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.report.notetypes[0].fieldRoles, { Titel: "prompt", Muskel: "prompt", Ursprung: "answer", Klinik: "extra", "AMBOSS-Link": "source", Source: "source", "Note ID": "note" });
  const content = graph.notes[0].content;
  assert.equal(content.interaction.kind === "reveal" && content.interaction.prompts[0].instruction, "Wo liegt der Ursprung des …?");
  assert.equal(content.fields.find((field) => field.name === "AMBOSS-Link")?.html, "https://next.amboss.com/de/article/x");
  assert.equal(content.fields.find((field) => field.name === "Note ID")?.html, "1565424901299");
});

test("Felder in Attributen wie data-* zählen weder als sichtbares Feld noch als Anweisungstext", async () => {
  const front = '<div class="meta"><span class="dex" data-generation="{{Generation}}">{{Nummer}}</span> · Generation {{Generation}}</div>'
    + '<div class="art" data-typ="{{Typ}}">{{Bild}}</div>';
  const pokemon = model("7", ["Name", "Nummer", "Generation", "Typ", "Bild"], [[front, `${front}<hr id=answer>{{Name}}`]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 7: pokemon },
    notes: [note("100", "7", ["Karpador", "0129", "I", "Wasser", '<img src="pk0129.png">'])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.report.notetypes[0].fieldRoles, { Name: "answer", Nummer: "prompt", Generation: "prompt", Typ: "note", Bild: "prompt" });
  const interaction = graph.notes[0].content.interaction;
  const prompt = interaction.kind === "reveal" ? interaction.prompts[0] : null;
  assert.equal(prompt?.instruction, "Generation …");
  assert.deepEqual(prompt?.questionFieldIds, ["f1", "f2", "f4"]);
});

test("Vorlagenmedien mit `_` kommen mit, auch mit Feld im Namen und aus Scripts; die des CSS nur im Originallayout; fehlende werden berichtet", async () => {
  const css = '@font-face{font-family:Eigen;src:url("_eigen.woff2")}.card{background:url(_hintergrund.png)}.x{background:url(_fehlt.png)}';
  const custom = { ...model("8", ["Vorne", "Hinten"], [['<img src="_logo.png">{{Vorne}}', "{{FrontSide}}<hr id=answer>{{Hinten}}"]]), config: { kind: 0, originalStockKind: 0, css } };
  const stock = { ...basic, id: "9", config: { ...basic.config, css } };
  const scripted = { ...model("10", ["Vorne", "Hinten"], [['{{Vorne}}<img src="_karte-{{text:Vorne}}.png"><button onclick="f()">Mehr</button><script src="_lader.js"></script>', "{{Hinten}}"]]), config: { kind: 0, originalStockKind: 0, css: "" } };
  const loader = { ...media("_lader.js", "f6"), readBytes: async () => new TextEncoder().encode('show("_vom-script.png")') };
  const damaged = { ...media("_beschädigt.js", "a8"), readBytes: async () => { throw new Error("ZIP"); } };
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: custom, 9: stock, 10: scripted },
    notes: [note("100", "8", ["Frage", "Antwort"]), note("101", "9", ["Frage", "Antwort"]), note("102", "10", ["Frage", "Antwort"])],
    cards: [card("200", "100"), card("201", "101"), card("202", "102")],
    media: { format: "media-entries", files: [media("_eigen.woff2", "a1"), media("_hintergrund.png", "b2"), media("_logo.png", "c3"), media("_karte-Frage.png", "e5"), media("_ungenutzt.png", "d4"), loader, media("_vom-script.png", "a7"), damaged] },
  }), { importedAt: IMPORTED_AT });

  // The template's files stand once with the note type; a name with a field in it means another file for each note.
  assert.deepEqual(graph.notes.map((entry) => entry.media), [{}, {}, { "_karte-Frage.png": "e5" }]);
  assert.deepEqual(graph.noteTypeSources.map((source) => source.media), [{ "_eigen.woff2": "a1", "_hintergrund.png": "b2", "_logo.png": "c3" }, undefined, { "_lader.js": "f6", "_vom-script.png": "a7" }]);
  assert.deepEqual(graph.mediaFiles.map((file) => file.name).sort(), ["_eigen.woff2", "_hintergrund.png", "_karte-Frage.png", "_lader.js", "_logo.png", "_vom-script.png"]);
  assert.deepEqual(graph.report.missingMedia, ["_fehlt.png"]);
  assert.deepEqual(graph.report.notetypes.map((report) => report.layout), ["original", "core", "original"]);
  // Everything the package held: a script that asks for one of these must not run as if it had never existed.
  assert.deepEqual(graph.noteTypeSources.map(packagedScriptFiles), [null, null, ["_eigen.woff2", "_hintergrund.png", "_logo.png", "_karte-Frage.png", "_ungenutzt.png", "_lader.js", "_vom-script.png", "_beschädigt.js"]]);
});

test("Vorlagendateien stehen am Notiztyp, sobald in irgendeinem Teil des Pakets eine Notiz sie zeigt; eine im Feld genannte bleibt auch an der Notiz", async () => {
  const cloze = { ...model("8", ["Text", "Extra"], [['<img src="_logo.png">{{cloze:Text}}<button onclick="f()">Mehr</button>', "{{cloze:Text}}{{Extra}}"]], { kind: 1 }), config: { kind: 1, originalStockKind: 0, css: ".eigen{color:red}" } };
  const notes = [note("100", "8", ["{{c1::Herz}}", '<img src="_logo.png">']), note("101", "8", ["{{c1::Lunge}}", ""])];
  const cards = [card("200", "100"), card("201", "101")];
  const pkg = ankiPackage({ models: { 8: cloze }, notes, cards, media: { format: "media-entries", files: [media("_logo.png", "c3")] } });
  const whole = await translateAnkiPackage(pkg, { importedAt: IMPORTED_AT });
  assert.deepEqual(whole.notes.map((entry) => entry.media), [{ "_logo.png": "c3" }, {}]);
  assert.deepEqual(whole.noteTypeSources[0].media, { "_logo.png": "c3" });

  const { media: _media, ...bare } = whole.noteTypeSources[0];
  const part = (source: typeof whole.noteTypeSources[0], usedMedia: string[]) => ({ decks: [], noteTypeSources: [source], notetypes: [], usedMedia, addedCards: 0, droppedCards: 0, reviewHistory: { skipped: 0, unmapped: 0, duplicates: 0 }, noteCount: 0, cardCount: 0, reviewEventCount: 0 });
  for (const parts of [[part(whole.noteTypeSources[0], ["_logo.png"]), part(bare, [])], [part(bare, []), part(whole.noteTypeSources[0], ["_logo.png"])]]) {
    const merged = mergeTranslations(pkg, pkg.detected, parts);
    assert.deepEqual(merged.noteTypeSources.map((source) => source.media), [{ "_logo.png": "c3" }]);
    assert.deepEqual(merged.mediaFiles.map((file) => file.name), ["_logo.png"]);
  }
});

test("Native Bildverdeckung liest Radien, maskierte Doppelpunkte, Drehung, Schriftgröße und dauerhaft verdeckte Formen", async () => {
  const masks = parseImageOcclusionField(
    "{{c1::image-occlusion:ellipse:left=.2:top=.3:rx=.1:ry=.05:angle=1250:oi=1}}"
    + "{{c2::image-occlusion:text:text=A\\:B:left=.5:top=.6:scale=1.5:fs=.08}}"
    + "{{c2::image-occlusion:text:text=Alt:left=.5:top=.7}}"
    + "{{c2::image-occlusion:polygon:points=.1,.1 .2,.1 .15,.2}}"
    + "{{c3::image-occlusion:polygon:left=.3:top=.4:angle=20:points=.1,.1 .2,.1 .15,.2}}",
  );
  assert.deepEqual(masks.map((mask) => [mask.ordinal, mask.alwaysOccluded, mask.shape]), [
    [1, true, { kind: "ellipse", left: 0.2, top: 0.3, width: 0.2, height: 0.1, angle: 45 }],
    [2, false, { kind: "text", left: 0.5, top: 0.6, text: "A:B", scale: 1.5, fontSize: 0.08, angle: 0 }],
    [2, false, { kind: "text", left: 0.5, top: 0.7, text: "Alt", scale: 1, fontSize: null, angle: 0 }],
    [2, false, { kind: "polygon", points: [[0.1, 0.1], [0.2, 0.1], [0.15, 0.2]] }],
    // Like Anki: the polygon's top-left corner moves to left/top and its angle is ignored.
    [3, false, { kind: "polygon", points: [[0.3, 0.4], [0.4, 0.4], [0.35, 0.5]] }],
  ]);
});

test("Der Winkel einer Maske zählt 10.000 Schritte je Umdrehung", () => {
  const angle = (value: string) => {
    const [mask] = parseImageOcclusionField(`{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1:angle=${value}}}`);
    return mask.shape.kind === "rect" && mask.shape.angle;
  };
  assert.deepEqual(["0", "15", "2500", "9875", "12500", "-1250", "schief"].map(angle), [0, 0.54, 90, 355.5, 90, -45, 0]);
});

test("Masken über den Bildrand hinaus enden am Rand und geben dabei nichts frei, was Anki verdeckt", () => {
  const masks = parseImageOcclusionField([
    "{{c1::image-occlusion:rect:left=-.0003:top=.25:width=.3:height=1.002}}", "{{c2::image-occlusion:polygon:points=-.001,.1 .2,.1 .15,1.004}}",
    "{{c3::image-occlusion:rect:left=-.1:top=.2:width=.3:height=.2}}", "{{c4::image-occlusion:ellipse:left=-.25:top=.5:rx=.25:ry=.125}}",
    "{{c5::image-occlusion:polygon:points=.5,.5 1.5,.5 .5,1.5}}", "{{c6::image-occlusion:polygon:points=1,2 3,4 5,6}}", "{{c7::image-occlusion:rect:left=.5:top=.5:width=0:height=.1}}",
  ].join(""));
  const rounded = masks.map(({ shape }) => JSON.parse(JSON.stringify(shape, (_key, value) => typeof value === "number" ? Number(value.toFixed(6)) : value)));
  const rect = (left: number, top: number, width: number, height: number) => ({ kind: "rect", left, top, width, height, angle: 0 });
  assert.deepEqual(rounded, [
    rect(0, .25, .3, 1), { kind: "polygon", points: [[0, .1], [.2, .1], [.15, 1]] },
    rect(0, .2, .2, .2), rect(0, .5, .25, .25), rect(.5, .5, .5, .5), rect(.999, .999, .001, .001), rect(.5, .5, .001, .1),
  ]);
});

test("Bildverdeckung wie in Anki: c0-Beschriftungen bleiben ohne eigene Karte stehen, c1,2 gehört zu beiden Karten", () => {
  const masks = parseImageOcclusionField(
    "{{c1,2::image-occlusion:rect:left=.1:top=.2:width=.3:height=.4}}"
    + "<br>{{c0::image-occlusion:text:left=.5:top=.5:text=Label:scale=1:fs=.05}}",
  );
  assert.deepEqual(masks.map((mask) => [mask.ordinal, mask.alwaysOccluded, mask.shape.kind]), [[1, false, "rect"], [2, false, "rect"], [0, true, "text"]]);
});

test("Native Bildverdeckung findet Bild und Masken über die Feld-Tags, auch umsortiert", async () => {
  const occlusion = {
    ...model("7", ["Image", "Occlusion", "Header"], [["{{cloze:Occlusion}}", "{{cloze:Occlusion}}"]], { kind: 1, stock: 6 }),
    flds: [{ name: "Image", ord: 0, tag: 1 }, { name: "Occlusion", ord: 1, tag: 0 }, { name: "Header", ord: 2, tag: 2 }],
  };
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 7: occlusion },
    notes: [note("100", "7", ['<img src="bild.png">', "{{c1::image-occlusion:rect:left=.1:top=.2:width=.3:height=.4}}", "Kopf"])],
    cards: [card("200", "100", 0)],
    media: { format: "media-entries", files: [media("bild.png", "aaa")] },
  }), { importedAt: IMPORTED_AT });
  const interaction = graph.notes[0].content.interaction;
  assert.equal(interaction.kind, "image-occlusion");
  assert.deepEqual(interaction.kind === "image-occlusion" ? [interaction.image, interaction.masks.length] : null, ["bild.png", 1]);
});

test("Eigene Felder einer Bildverdeckung bekommen ihre Rolle aus der Vorlage, auch ohne Feld-Tags", async () => {
  const names = ["Occlusion", "Image", "Größe", "Deck", "Header", "Back Extra", "Mehr"];
  const front = '<a href="https://example.com/{{Deck}}">Stapel</a>{{Header}}<div style="display:none">{{cloze:Occlusion}}</div><div style="max-width:{{Größe}}">{{Image}}</div>';
  const io = model("5", names, [[front, `${front}{{Back Extra}}{{Mehr}}`]], { kind: 1, stock: 6 });
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 5: io },
    notes: [note("100", "5", ["{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.2:oi=1}}", '<img src="a.png">', "500px", "123", "Kopf", "Zusatz", "Noch mehr"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.notes[0].content.fields.map((field) => [field.name, field.role]), [["Größe", "note"], ["Deck", "note"], ["Header", "prompt"], ["Back Extra", "extra"], ["Mehr", "extra"]]);
});

test("Image Occlusion Enhanced wird zu CoRe-Masken: aktive Form, übrige dauerhaft verdeckt, Pixel auf 0–1", () => {
  const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><g><title>Labels</title></g><g><title>Masks</title>${inner}</g></svg>`;
  const allHidden = parseEnhancedMaskSvg(svg(
    '<rect id="a" x="20" y="10" width="40" height="20" class="qshape" fill="#FF7E7E"/>'
    + '<ellipse cx="150" cy="50" rx="25" ry="10" fill="#00ffff"/>'
    + '<g class="qshape"><polygon points="0,0 100,0 50,100"/></g>'
    + '<rect x="190" y="90" width="40" height="20"/>',
  ));
  assert.deepEqual(allHidden?.map((mask) => [mask.ordinal, mask.alwaysOccluded, mask.shape]), [
    [1, false, { kind: "rect", left: 0.1, top: 0.1, width: 0.2, height: 0.2, angle: 0 }],
    [0, true, { kind: "ellipse", left: 0.625, top: 0.4, width: 0.25, height: 0.2, angle: 0 }],
    [1, false, { kind: "polygon", points: [[0, 0], [0.5, 0], [0.25, 1]] }],
    [0, true, { kind: "rect", left: 0.95, top: 0.9, width: 0.05, height: 0.1, angle: 0 }],
  ]);
  assert.equal(parseEnhancedMaskSvg(svg('<rect x="0" y="0" width="10" height="10"/>')), null, "ohne abgefragte Form");
  assert.equal(parseEnhancedMaskSvg(svg('<rect class="qshape" x="0" y="0" width="10" height="10" transform="rotate(5)"/>')), null);
  assert.equal(parseEnhancedMaskSvg(svg('<path class="qshape" d="M0 0L10 10"/>')), null);
  assert.equal(parseEnhancedMaskSvg(svg('<rect class="qshape" x="0" y="0" width="10" height="10"/>').replace("<title>Labels</title>", "<title>Labels</title><text>A</text>")), null);
  const fields = ["ID (hidden)", "Header", "Image", "Question Mask", "Footer", "Remarks", "Sources", "Extra 1", "Extra 2", "Answer Mask", "Original Mask"];
  const source: NoteTypeSource = { id: "s", ankiNotetypeId: "1", name: "Image Occlusion Enhanced", translator: { id: "image-occlusion-enhanced", version: 1 }, kind: 0, originalStockKind: 0, css: "",
    fields: fields.map((name, ordinal) => ({ name, ordinal })), templates: [{ name: "IO Card", ordinal: 0, front: "{{Question Mask}}", back: "{{Answer Mask}}", targetDeckId: null }], config: {} };
  assert.equal(retranslateNoteContent(source, ["x-ao-1", "Niere", '<img src="bild.png">', '<img src="q.svg">', "", "", "", "", "", '<img src="a.svg">', '<img src="o.svg">'], []), null);
});

test("Image Occlusion Enhanced zeigt Footer wie Remarks und Extra nach der Antwort", async () => {
  const fields = ["ID (hidden)", "Header", "Image", "Question Mask", "Footer", "Remarks", "Sources", "Extra 1", "Answer Mask", "Original Mask"];
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 3: model("3", fields, [["{{#Image}}{{Image}}{{Question Mask}}{{/Image}}", "{{Image}}{{Answer Mask}}{{Footer}}"]]) },
    notes: [note("100", "3", ["x-ao-1", "Niere", "", "", "Merke", "", "", "", "", ""])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });

  assert.equal(graph.report.notetypes[0].translator.id, "image-occlusion-enhanced");
  assert.deepEqual([graph.report.notetypes[0].fieldRoles.Footer, graph.report.notetypes[0].fieldRoles.Remarks], ["extra", "extra"]);
});

test("Lernstand: klassischer Zustand ohne FSRS und Revlog, Fälligkeit aus dem Sammlungsdatum, zurückgesetzte Karten neu", async () => {
  const entry = { reviewId: "1767225600000", cardId: "201", rating: "good" as const, answeredAt: "2026-01-01T00:00:00.000Z", responseTimeMs: 4000, reviewType: 1, beforeState: "review" as const, afterState: "review" as const, beforeIntervalDays: 1, beforeIntervalMinutes: null, afterIntervalDays: 3, afterIntervalMinutes: null, cram: false };
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 1: basic },
    notes: [note("100", "1", ["Klassisch", "A"], " marked Leech "), note("101", "1", ["Zurückgesetzt", "A"])],
    cards: [card("200", "100", 0, { type: 2, queue: 2, due: 100, ivl: 10, factor: 2500, reps: 3, lapses: 1, flags: 9 }), card("201", "101")],
    reviewHistory: { entries: [entry], totalRows: 1, skippedRows: 0, resetsByCard: {} },
  }), { importedAt: IMPORTED_AT });

  const [classic, reset] = graph.cards;
  assert.equal(classic.study.state, "review");
  assert.equal(classic.study.dueAt, new Date((CREATED_SECONDS + 100 * 86_400) * 1000).toISOString());
  assert.deepEqual([classic.study.stability, classic.study.difficulty, classic.study.reps, classic.study.lapses], [10, 6, 3, 1]);
  assert.equal(classic.ankiFlag, 1);
  assert.equal(graph.notes[0].marked, true);
  assert.deepEqual(graph.notes[0].content.tags, []);
  // Without a stored review time the due date minus the interval marks the last review, as in Anki.
  assert.equal(classic.study.lastReviewedAt, new Date((CREATED_SECONDS + 90 * 86_400) * 1000).toISOString());
  assert.equal(classic.study.leechedAt, classic.study.lastReviewedAt);
  assert.equal(reset.study.leechedAt, null);
  assert.equal(reset.study.state, "new");
  assert.deepEqual(graph.reviewEvents.map((event) => event.cardId), [reset.id]);
  assert.deepEqual(graph.report.notetypes[0].study, { "fsrs-memory-state": 0, "revlog-replay": 0, "classic-state": 1, new: 1 });
});

test("Lernstand: eine vollständige Historie wird nachgerechnet, ohne Cram und vor dem letzten Zurücksetzen; ohne lrt zählt die letzte Antwort", async () => {
  const day = (offset: number) => new Date(Date.parse("2026-03-01T08:00:00.000Z") + offset * 86_400_000).toISOString();
  const entry = (offset: number, reviewType: number, rating: "again" | "good", extra: Record<string, unknown> = {}) => ({
    reviewId: String(Date.parse(day(offset))), cardId: "200", rating, answeredAt: day(offset), responseTimeMs: 1000, reviewType,
    beforeState: "review" as const, afterState: "review" as const, beforeIntervalDays: 1, beforeIntervalMinutes: null, afterIntervalDays: 3, afterIntervalMinutes: null, cram: false, ...extra,
  });
  const fsrs = JSON.stringify({ s: 25.5, d: 5.2, dr: 0.9 });
  const study = async (entries: ReturnType<typeof entry>[], resetsByCard: Record<string, string> = {}) => (await translateAnkiPackage(ankiPackage({
    models: { 1: basic },
    notes: [note("100", "1", ["Frage", "Antwort"])],
    cards: [card("200", "100", 0, { type: 2, queue: 2, due: 100, ivl: 30, factor: 2500, reps: entries.length, data: fsrs })],
    reviewHistory: { entries, totalRows: entries.length, skippedRows: 0, resetsByCard },
  }), { importedAt: IMPORTED_AT })).cards[0].study;

  const firstContact = entry(0, 0, "good", { beforeIntervalDays: 0, beforeState: "learning" });
  const complete = await study([firstContact, entry(1, 1, "good"), entry(4, 1, "good")]);
  assert.equal((complete.extra.sourceSchedulerData as { migrationMethod: string }).migrationMethod, "revlog-replay", "eine vollständige Historie geht dem FSRS-Zustand vor");
  const withCram = await study([firstContact, entry(1, 1, "good"), entry(2, 3, "again", { cram: true }), entry(4, 1, "good")]);
  assert.deepEqual([withCram.stability, withCram.lastReviewedAt], [complete.stability, complete.lastReviewedAt], "Cram zählt nicht");
  const reset = await study([entry(-20, 1, "again"), firstContact, entry(1, 1, "good"), entry(4, 1, "good")], { 200: day(-1) });
  assert.equal(reset.stability, complete.stability, "vor dem Zurücksetzen zählt nichts");

  const partial = await study([entry(1, 1, "good"), entry(4, 1, "good")]);
  assert.equal((partial.extra.sourceSchedulerData as { migrationMethod: string }).migrationMethod, "fsrs-memory-state");
  assert.deepEqual([partial.stability, partial.lastReviewedAt], [25.5, day(4)], "ohne lrt gilt die letzte Antwort");
});

test("Fehlende Karten werden aus dem Inhalt abgeleitet, überzählige Anki-Karten berichtet", async () => {
  const cloze = model("5", ["Text", "Back Extra"], [["{{cloze:Text}}", "{{cloze:Text}}<br>{{Back Extra}}"]], { kind: 1, stock: 5 });
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 5: cloze },
    notes: [note("100", "5", ["{{c1::A}} und {{c2::B}}", ""])],
    cards: [card("200", "100", 0), card("204", "100", 4)],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.cards.map((item) => [item.promptKey, item.ankiCardId]), [["cloze:1", "200"], ["cloze:2", null]]);
  assert.deepEqual([graph.report.addedCards, graph.report.droppedCards], [1, 1]);
  assert.deepEqual([graph.report.notetypes[0].addedCards, graph.report.notetypes[0].droppedCards], [1, 1]);
  assert.deepEqual(graph.report.warnings, [
    { message: "1 Karte ohne Frage wurde nicht übernommen.", notetypes: [graph.report.notetypes[0].name] },
    { message: "1 fehlende Karte wurde ergänzt.", notetypes: [graph.report.notetypes[0].name] },
  ]);
  assert.equal(graph.report.notetypes[0].translator.id, "anki-cloze");
});

test("Wie in Anki entsteht eine Karte aus jeder Vorderseite mit gefülltem Feld, auch nur mit tts:", async () => {
  const listening = model("8", ["Word", "Meaning"], [["{{Word}}", "{{FrontSide}}<hr id=answer>{{Meaning}}"], ["{{tts ja_JP:Word}}", "{{FrontSide}}<hr id=answer>{{Word}}<br>{{Meaning}}"]]);
  const cloze = model("5", ["Text", "Back Extra"], [["{{cloze:Text}}", "{{cloze:Text}}<br>{{Back Extra}}"]], { kind: 1, stock: 5 });
  const substitute = model("9", ["Ton", "Wort"], [["{{Ton}}{{^Ton}}{{tts de_DE:Wort}}{{/Ton}}", "{{Wort}}"]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: listening, 5: cloze, 9: substitute },
    notes: [note("100", "8", ["日本", "Japan"]), note("101", "5", ["{{c1::A}}", "Extra"]), note("102", "9", ["", "Haus"])],
    cards: [card("200", "100", 0), card("201", "100", 1, { type: 2, queue: 2, due: 100, ivl: 30, reps: 5 }), card("210", "101", 0), card("220", "102", 0)],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.cards.map((item) => [item.promptKey, item.ankiCardId]), [["anki-0", "200"], ["anki-1", "201"], ["cloze:1", "210"], ["anki-0", "220"]]);
  assert.equal(graph.cards[1].study.state, "review", "die Hörkarte behält ihren Lernstand");
  assert.deepEqual([graph.report.addedCards, graph.report.droppedCards], [0, 0]);
});

test("Schriftgrößen aus Feldern gelten im Originallayout auch nach einer Bearbeitung, im CoRe-Design nicht", async () => {
  const front = '<b style="font-size:22px">drive</b>';
  const styled = model("8", ["Front", "Back"], [['<div class="kopf">{{Front}}</div>', "{{FrontSide}}<hr id=answer>{{Back}}<i>Quelle</i>"]]);
  const graphOf = (css: string) => translateAnkiPackage(ankiPackage({
    models: { 8: { ...styled, config: { ...styled.config, css } } }, notes: [note("100", "8", [front, "fahren"])], cards: [card("200", "100", 0)],
  }), { importedAt: IMPORTED_AT });
  const [designed, plain] = [await graphOf(".kopf{color:#174b78}"), await graphOf(".card{color:#174b78}")];
  assert.deepEqual([designed, plain].map((graph) => graph.notes[0].content.fields[0].html), [front, "<b>drive</b>"]);

  const content = designed.notes[0].content, edited = planNoteContentChange({ note: designed.notes[0], cards: designed.cards }, { ...content, fields: content.fields.map((field) => field.name === "Back" ? { ...field, html: "lenken" } : field) });
  assert.equal(edited.note.content.fields[0].html, front);
});

test("Ein Feld nur für die Sprachausgabe lässt sich vorlesen, steht aber nicht als Text da", async () => {
  const spoken = model("8", ["Wort", "Wort gesprochen", "Bedeutung"], [["{{Wort}}{{tts de_DE:Wort gesprochen}}", "{{FrontSide}}<hr id=answer>{{Bedeutung}}"]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: spoken }, notes: [note("100", "8", ["die Regel, -n", "Regel, Mehrzahl Regeln", "rule"])], cards: [card("200", "100", 0)],
  }), { importedAt: IMPORTED_AT });
  const theme = { mode: "light", colors: {} as NotePresentationTheme["colors"] } as const;
  const [item] = graph.notes, answer = await renderCard({ note: item, card: graph.cards[0], side: "answer", surface: "review", noteTypeSource: graph.noteTypeSources[0], theme });

  assert.deepEqual((await renderNoteSpeech(item, graph.cards[0], "answer", theme)).map((entry) => [entry.language, entry.text]), [["de-DE", "Regel, Mehrzahl Regeln"]]);
  assert.equal(answer.accessibleText, "rule");
});

test("Wie in Anki entsteht eine Vorderseite in {{^Feld}} nur, solange das Feld leer ist, auch nach dem Bearbeiten", async () => {
  const optional = model("9", ["Front", "Back", "Bild"], [
    ["{{Front}}", "{{FrontSide}}<hr id=answer>{{Back}}"],
    ["{{^Bild}}{{Back}}{{/Bild}}", "{{FrontSide}}<hr id=answer>{{Front}}"],
  ]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 9: optional },
    notes: [note("100", "9", ["Hund", "dog", ""]), note("101", "9", ["Katze", "cat", '<img src="katze.png">'])],
    cards: [card("200", "100", 0), card("201", "100", 1), card("210", "101", 0)],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.cards.map((item) => [item.noteId === graph.notes[0].id ? "Hund" : "Katze", item.promptKey, item.ankiCardId]), [["Hund", "anki-0", "200"], ["Hund", "anki-1", "201"], ["Katze", "anki-0", "210"]]);
  assert.deepEqual([graph.report.addedCards, graph.report.droppedCards], [0, 0]);
  const withImage = { ...graph.notes[0].content, fields: graph.notes[0].content.fields.map((field) => field.name === "Bild" ? { ...field, html: '<img src="hund.png">' } : field) };
  assert.deepEqual(createNote({ deckId: "deck", content: withImage }).cards.map((item) => item.promptKey), ["anki-0"]);
});

test("Moderne Pakete ordnen Medien per Position ihrem ZIP-Eintrag zu", async () => {
  const name = "special-latest.apkg";
  const pkg = await readAnkiPackage(new File([await readFile(new URL(`../../../fixtures/apkg/matrix/${name}`, import.meta.url))], name));
  assert.equal(pkg.media.format, "media-entries");
  for (const file of pkg.media.files) {
    assert.equal(createHash("sha1").update(await file.readBytes()).digest("hex"), file.sha1, file.name);
  }
});

test("Kennungen jenseits von 2^53 behalten alle Ziffern: Notizen, Karten, Notiztyp und Stapel finden zusammen", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "core-apkg-"));
  try {
    const file = path.join(directory, "collection.anki2");
    const database = new DatabaseSync(file);
    const type = "378289181275277821", deck = "1087209932333213627";
    database.exec("CREATE TABLE col (id integer primary key, crt integer, models text, decks text); CREATE TABLE notes (id integer primary key, guid text, mid integer, mod integer, tags text, flds text); CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, type integer, queue integer, due integer)");
    database.prepare("INSERT INTO col VALUES (1, 1600000000, ?, ?)").run(
      `{"${type}":{"id":${type},"name":"Boot","type":0,"css":"","flds":[{"name":"Frage","ord":0},{"name":"Antwort","ord":1}],"tmpls":[{"name":"Karte","ord":0,"qfmt":"{{Frage}}","afmt":"{{Antwort}}"}]}}`,
      `{"${deck}":{"id":${deck},"name":"Signale","dyn":0}}`,
    );
    const ids = [187959987975030921n, 187959987975030923n, 577871035062844711n];
    ids.forEach((id, index) => {
      database.prepare("INSERT INTO notes VALUES (?, ?, ?, 1700000000, '', ?)").run(id, `g${index}`, BigInt(type), `Frage ${index}\u001fAntwort ${index}`);
      database.prepare("INSERT INTO cards VALUES (?, ?, ?, 0, 0, 0, ?)").run(id + 7n, id, BigInt(deck), index);
    });
    database.close();
    const zip = createZipWriter();
    await zip.add("collection.anki2", new Blob([readFileSync(file)]));
    const graph = await translateAnkiPackage(await readAnkiPackage(new File([zip.finish()], "boot.apkg")), { importedAt: IMPORTED_AT });
    assert.deepEqual(graph.notes.map(({ content }) => content.fields[0].html), ["Frage 0", "Frage 1", "Frage 2"]);
    const signals = graph.decks.find(({ name }) => name === "Signale");
    assert.deepEqual(graph.cards.map(({ deckId }) => deckId), [signals?.id, signals?.id, signals?.id]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Nur .apkg und .colpkg bis 2 GiB werden gelesen", async () => {
  await assert.rejects(readAnkiPackage(new File([], "stapel.zip")), /nur Anki-Pakete \(\.apkg, \.colpkg\)/);
  await assert.rejects(readAnkiPackage({ name: "gross.colpkg", size: ANKI_PACKAGE_MAX_BYTES + 1 } as Blob & { name: string }), /höchstens 2 GB/);
});

test("Zeitstempel außerhalb jedes Kalenders brechen den Import nicht ab", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 1: basic },
    notes: [{ ...note("17785920551272", "1", ["F", "A"]), mod: 17785920551272 }, note("11", "1", ["G", "B"])],
    cards: [card("200", "17785920551272", 0, { type: 2, queue: 2, due: 17785920551272, ivl: 3, data: '{"s":3,"d":5,"lrt":17785920551272}' }), card("201", "11", 0, { type: 2, queue: 2, due: 3, ivl: 2147483647 })],
  }), { importedAt: IMPORTED_AT });

  assert.equal(graph.notes[0].importedAnkiModifiedAt, null);
  assert.equal(graph.notes[0].createdAt, IMPORTED_AT);
  assert.equal(graph.cards[0].study.dueAt, "2026-10-10T12:00:00.000Z");
  assert.equal(graph.cards[1].study.intervalDays, 36500);
});

test("Versteckte Felder der Vorderseite fragen nicht; baut ein Script sie ganz daraus auf, fragt nur das erste, das die Rückseite nicht zeigt, oder der Lückentext", async () => {
  const partly = model("11", ["Wort", "Bedeutung"], [['{{Wort}}<div class="daten" hidden>{{Bedeutung}}</div>', "{{FrontSide}}<script>show()</script>"]]);
  const scripted = model("12", ["Frage", "Antwort", "Notiz"], [['<div id="ziel"></div><div style="display: none">{{Antwort}}{{Frage}}</div><script>build()</script>', "{{FrontSide}}{{Notiz}}"]]);
  const overlapping = model("13", ["Titel", "Text"], [['<div hidden>{{Titel}}{{cloze:Text}}</div><script>build()</script>', "{{cloze:Text}}"]], { kind: 1 });
  const hints = "<details><summary>Hinweis</summary>{{Satz}}</details>";
  const folded = model("14", ["Wort", "Satz"], [[`<div hidden>{{Wort}}</div>${hints}<script>build()</script>`, "{{Wort}}<hr id=answer>{{Satz}}"]]);
  const hintOnly = model("16", ["Wort", "Satz", "Antwort"], [[`<div hidden>{{Wort}}</div>${hints}<script>build()</script>`, "{{Wort}}<hr id=answer>{{Antwort}}"]]);
  const onlyFolded = model("15", ["Wort", "Satz"], [[hints, "{{Wort}}"]]);
  const drawn = model("17", ["Buchstabe", "Code"], [["<i hidden>{{Buchstabe}}{{Code}}</i><script>build()</script>", "{{Buchstabe}}<i hidden>{{Code}}</i><script>build()</script>"]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 11: partly, 12: scripted, 13: overlapping, 14: folded, 15: onlyFolded, 16: hintOnly, 17: drawn },
    notes: [note("100", "11", ["Hund", "dog"]), note("101", "12", ["F", "A", "N"]), note("102", "13", ["T", "{{c1::Paris}}"]), note("103", "14", ["W", "S"]), note("104", "15", ["W", "S"]), note("105", "16", ["W", "S", "A"]), note("106", "17", ["P", ".--."])],
    cards: [card("200", "100"), card("201", "101"), card("202", "102"), card("203", "103"), card("204", "104"), card("205", "105"), card("206", "106")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.report.notetypes.map((report) => report.fieldRoles), [
    { Wort: "prompt", Bedeutung: "extra" }, { Frage: "prompt", Antwort: "extra", Notiz: "answer" }, { Titel: "extra", Text: "prompt" },
    { Wort: "prompt", Satz: "answer" }, { Satz: "prompt", Wort: "answer" },
    { Wort: "prompt", Satz: "hint", Antwort: "answer" }, { Code: "prompt", Buchstabe: "answer" },
  ]);
  const asked = graph.notes.map(({ content }) => content.interaction.kind === "reveal" ? content.interaction.prompts[0].questionFieldIds : null);
  assert.deepEqual(asked, [["f0"], ["f0"], null, ["f0"], ["f1"], ["f0"], ["f1"]]);
});

test("Baut ein Script die Vorderseite, fragt sein Feld und nicht eines aus einem Attribut", async () => {
  const front = '<div data-kategorie="{{Kategorie}}" id="q"></div><script>q.innerHTML = "{{Frage}}"</script>';
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: model("8", ["Kategorie", "Frage", "Antwort"], [[front, `${front}<hr id=answer>{{Antwort}}`]]) },
    notes: [note("100", "8", ["Biologie", "Was ist DNA?", "Molekül"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  const interaction = graph.notes[0].content.interaction;
  assert.deepEqual(interaction.kind === "reveal" && interaction.prompts[0].questionFieldIds, ["f1"]);
});

test("Sind alle offenen Felder der Vorderseite leer, fragen die eingeklappten", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: model("8", ["Wort", "Satz", "Antwort"], [["{{Wort}}<details><summary>Satz</summary>{{Satz}}</details>", "{{FrontSide}}<hr id=answer>{{Antwort}}"], ["{{Antwort}}", "{{FrontSide}}<hr id=answer>{{Wort}}"]]) },
    notes: [note("100", "8", ["Haus", "Ein Haus", "house"]), note("101", "8", ["", "Ein Baum", "tree"])],
    cards: [card("200", "100"), card("203", "100", 1), card("201", "101"), card("202", "101", 1)],
  }), { importedAt: IMPORTED_AT });
  assert.deepEqual(graph.cards.map((item) => item.ankiCardId), ["200", "203", "201", "202"]);
  assert.deepEqual(graph.notes.map(({ translator, content }) => [translator?.id, content.fields[1].role]), [["generic", "hint"], ["generic", "prompt"]]);
});

test("Nennt die Vorderseite ihre Felder nur im Script, fragt das, das die Rückseite nicht zeigt", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: model("8", ["Kennung", "Zug", "Stellung"], [['<p id="brett" class="{{Kennung}}"></p><script>zeige("{{Zug}}", "{{Stellung}}")</script>', "{{FrontSide}}<hr id=answer>Zug: {{Zug}}"]]) },
    notes: [note("100", "8", ["214a", "Dame c7", "8/8"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  assert.deepEqual(graph.report.notetypes[0].fieldRoles, { Stellung: "prompt", Zug: "answer", Kennung: "note" });
  assert.equal(graph.report.notetypes[0].fallbackNotes, 0);
});

test("Alte Vorlagen mit Ankis zweiter Klammerschreibweise behalten Frage und Antwort", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: model("8", ["Kennung", "Frage", "Antwort"], [["{{=<% %>=}}<%Frage%>", "{{=<% %>=}}<div>{{FrontSide}}<hr id=answer><%Antwort%></div>"]]) },
    notes: [note("100", "8", ["214a", "Hauptstadt?", "Paris"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  assert.deepEqual(graph.report.notetypes[0].fieldRoles, { Frage: "prompt", Antwort: "answer", Kennung: "note" });
  assert.equal(graph.report.notetypes[0].fallbackNotes, 0);
});

test("Eine nicht geschlossene Lücke endet an ihrer einzelnen Klammer, sonst vor dem nächsten Tag oder der nächsten Lücke", async () => {
  const text = "<b>{{c1::eins}}</b> und {{c2::zwei} oder {{c3::{{c3::drei::Zahl}}, <i>{{c4::vier</i>";
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: model("8", ["Text"], [["{{cloze:Text}}", "{{cloze:Text}}"]], { kind: 1 }) },
    notes: [note("100", "8", [text])],
    cards: [0, 1, 2, 3].map((ord) => card(String(200 + ord), "100", ord)),
  }), { importedAt: IMPORTED_AT });
  assert.equal(graph.notes[0].content.fields[0].html, "<b>{{c1::eins}}</b> und {{c2::zwei}} oder {{c3::drei::Zahl}}, <i>{{c4::vier}}</i>");
  assert.deepEqual(graph.cards.map((item) => item.ankiCardId), ["200", "201", "202", "203"]);
  assert.equal(graph.report.notetypes[0].fallbackNotes, 0);
});

test("Eine Bedingung um die ganze Vorderseite bleibt an der Karte, auch mit Knopf im Abschnitt und mit gezeigtem Feld", async () => {
  const wrapped = model("8", ["Wort", "Satz", "Rückweg", "Deutung"], [
    ["{{Wort}}", "{{Deutung}}"],
    ["{{#Rückweg}}<button onclick=\"f()\">Ton</button>{{Deutung}}{{Satz}}{{/Rückweg}}", "{{Wort}}"],
    ["{{#Satz}}{{Wort}}: {{Satz}}{{/Satz}}", "{{Deutung}}"],
  ]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 8: wrapped },
    notes: [note("100", "8", ["Haus", "", "", "Gebäude"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });

  const interaction = graph.notes[0].content.interaction;
  assert.deepEqual(interaction.kind === "reveal" && interaction.prompts.map((prompt) => prompt.requires), [
    null, { mode: "all", fieldIds: ["f2"] }, { mode: "all", fieldIds: ["f1"] },
  ]);
  assert.deepEqual(graph.cards.map((item) => item.promptKey), ["anki-0"]);
});

test("Ein Feld nur aus einer Zeichnung fragt wie eines mit Bild", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 9: model("9", ["Karte", "Name"], [["{{Karte}}", "{{Name}}"]]) },
    notes: [note("100", "9", ['<svg viewBox="0 0 9 9"><path d="M0 0L9 9"/></svg>', "Croydon"])],
    cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  assert.deepEqual([graph.notes[0].translator?.id, graph.cards.length], ["generic", 1]);
});

test("Der Lückentext fragt auch als Feld „Extra“ und hinter {{type:cloze:}}", async () => {
  const typed = model("10", ["Titel", "Extra"], [["<h3>{{Titel}}</h3>{{type:cloze:Extra}}", "{{Titel}}{{type:cloze:Extra}}"]], { kind: 1 });
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 10: typed }, notes: [note("100", "10", ["Ordner", "{{c1::/boot}}"])], cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  assert.deepEqual(graph.report.notetypes[0].fieldRoles, { Titel: "prompt", Extra: "prompt" });
});

test("Ein vorn ohne, hinten mit Lesung gezeigtes Feld behält beides und verrät die Lesung vorn nicht", async () => {
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 10: model("10", ["Satz", "Sinn"], [["{{kanji:Satz}}", "{{furigana:Satz}}<br>{{kana:Satz}}<br>{{Sinn}}"]]) },
    notes: [note("100", "10", ["貸[か]しと", "Leihen"])], cards: [card("200", "100")],
  }), { importedAt: IMPORTED_AT });
  assert.equal(graph.notes[0].content.fields[0].html, "<ruby>貸<rt>か</rt></ruby>しと");
  const side = async (value: "question" | "answer") => (await renderCard({
    note: graph.notes[0], card: graph.cards[0], side: value, surface: "review", noteTypeSource: graph.noteTypeSources[0], theme: { mode: "light", colors: {} as NotePresentationTheme["colors"] },
  })).srcdoc;
  assert.match(await side("question"), />貸しと</);
  assert.doesNotMatch(await side("question"), /<rt>/);
  assert.match(await side("answer"), /<rt>か<\/rt><\/ruby>しと.*かしと.*Leihen/);
});

test("Lernstand: jede Anki-Bewertung behält eine eigene Kennung, auch wenn 32 Bit sie nicht unterschieden, und die Datenbank bildet dieselbe", async () => {
  const entry = (reviewId: string) => ({ reviewId, cardId: "200", rating: "good" as const, answeredAt: new Date(Number(reviewId)).toISOString(), responseTimeMs: 4000, reviewType: 1, beforeState: "review" as const, afterState: "review" as const, beforeIntervalDays: 1, beforeIntervalMinutes: null, afterIntervalDays: 3, afterIntervalMinutes: null, cram: false });
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 1: basic },
    notes: [note("100", "1", ["Frage", "A"])],
    cards: [card("200", "100", 0, { type: 2, queue: 2, due: 100, ivl: 10, factor: 2500, reps: 2 })],
    reviewHistory: { entries: [entry("1768080149000"), entry("1769954740000")], totalRows: 2, skippedRows: 0, resetsByCard: {} },
  }), { importedAt: IMPORTED_AT });

  assert.equal(new Set(graph.reviewEvents.map((event) => event.id)).size, 2);
  // From `extensions.uuid_generate_v5` as in migration 20261224120000.
  assert.equal(graph.reviewEvents[0].id, "0418fd02-ea14-5f5b-83bb-aefb3b5cad1f");
});

test("Ist das erste Feld leer, aus dem ein Script wählt, fragt das nächste gefüllte", async () => {
  const picked = model("11", ["Lösung", "Bild 1", "Bild 2"], [["<i hidden>{{Bild 1}}</i><i hidden>{{Bild 2}}</i><script>pick()</script>", "{{FrontSide}}<hr id=answer>{{Lösung}}"]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 11: picked }, notes: [note("100", "11", ["A", "eins", "zwei"]), note("101", "11", ["B", "", "zwei"])], cards: [card("200", "100"), card("201", "101")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.notes.map(({ content }) => content.interaction.kind === "reveal" && content.interaction.prompts[0].questionFieldIds), [["f1"], ["f2"]]);
  assert.deepEqual(graph.notes[1].content.fields.map((item) => item.role), ["answer", "prompt", "prompt"]);

  const built = model("12", ["Frage", "Antwort", "Bild"], [["<script>build('{{Frage}}','{{Antwort}}','{{Bild}}')</script>", "<script>build('{{Frage}}','{{Antwort}}','{{Bild}}')</script>"]]);
  const other = await translateAnkiPackage(ankiPackage({ models: { 12: built }, notes: [note("100", "12", ["", "Kahnbeinfraktur", "x"])], cards: [card("200", "100")] }), { importedAt: IMPORTED_AT });
  assert.notEqual(other.notes[0].translator?.id, "generic", "kein anderes Feld springt ein, es könnte die Lösung sein");
});

test("Ohne Lösung im Feld fragt eine Karte wie in Anki nicht nach einer Eingabe", async () => {
  const typed = model("11", ["Frage", "Lösung"], [["{{Frage}}{{type:Lösung}}", "{{FrontSide}}"]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 11: typed }, notes: [note("100", "11", ["A", "B"]), note("101", "11", ["C", ""])], cards: [card("200", "100"), card("201", "101")],
  }), { importedAt: IMPORTED_AT });

  assert.deepEqual(graph.notes.map(({ content }) => content.interaction.kind === "reveal" && content.interaction.prompts[0].typeInFieldId), ["f1", null]);
});

test("Eine leere Option zwischen anderen verschiebt die Lösung einer Auswahlfrage nicht", async () => {
  const quiz = model("11", ["Question", "QType", "Q_1", "Q_2", "Q_3", "Answers"], [['{{Question}}<table id="qtable"></table>', "{{Answers}}"]]);
  const graph = await translateAnkiPackage(ankiPackage({
    models: { 11: quiz }, notes: [note("100", "11", ["A", "2", "x", "", "z", "0 0 1"]), note("101", "11", ["B", "2", "x", "", "z", "0 1"])], cards: [card("200", "100"), card("201", "101")],
  }), { importedAt: IMPORTED_AT });

  for (const { content } of graph.notes) assert.deepEqual(content.interaction.kind === "choice" && content.interaction.options.map(({ html, correct }) => [html, correct]), [["x", false], ["z", true]]);
});
