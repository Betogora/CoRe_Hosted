import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { AnkiPackage } from "#core/apkgImportInternal.ts";
import { translateAnkiPackage } from "#core/apkgNoteTranslation.ts";
import { notePlainText, renderCard, renderNoteSpeech, type NotePresentationTheme, type SpokenText } from "#core/notePresentation.ts";
import { checkImportedPackage, checkSecondImport } from "../../../tests/support/apkgCheck.ts";

// The decks of medical students and the ones that AI agents build, as self-written templates of the same construction.
// Every type passes the checks of `apkgCheck.ts`; the expected texts say what its author wanted on each side.

const THEME: NotePresentationTheme = { mode: "light", colors: { surface: "#ffffff", "surface-muted": "#edf1f6", text: "#181d25", "text-muted": "#667492", border: "#d5dbe5", "border-interactive": "#6f7e9e", success: "#177a4c", "success-surface": "#d8f1e1", danger: "#b3261e", "danger-surface": "#fbe0dc", "action-primary": "#003049", "action-soft": "#dcebf3" } };

interface Case {
  name: string;
  /** Field names; the first ones in the order of `values`. */
  fields: string[];
  /** Front and back per template; one template with `cloze` set. */
  templates: Array<[front: string, back: string]>;
  css?: string;
  cloze?: true;
  /** Anki's number for its own types: 1 for a basic one, 6 for image occlusion. */
  stock?: number;
  values: string[];
  /** Per card its place in Anki, what its front shows, what it must not, and what the back adds. */
  cards: Array<{ ord?: number; front: string[]; hidden?: string[]; back: string[] }>;
}

const WORD_TABLE = '<table class="MsoTableGrid" style="border-collapse:collapse"><tr><td style="width:113.25pt"><p class="MsoNormal"><b>Muskel</b><o:p></o:p></p></td><td><p class="MsoNormal">Nerv</p></td></tr><tr><td>Deltamuskel</td><td><span style="background-color:rgb(255,255,0)">N. axillaris</span></td></tr></table>';

const CASES: Case[] = [
  {
    name: "Einfach, mit eingefügter Word-Tabelle", fields: ["Front", "Back"], stock: 1,
    templates: [["{{Front}}", "{{FrontSide}}\n\n<hr id=answer>\n\n{{Back}}"]],
    values: ["Größe des Übergewichts: welches Maß?", WORD_TABLE],
    cards: [{ front: ["Größe des Übergewichts"], hidden: ["axillaris"], back: ["Größe des Übergewichts", "Deltamuskel", "N. axillaris"] }],
  },
  {
    name: "Umbenannte Felder, wahlweise umgekehrt", fields: ["Begriff", "Bedeutung", "Rückwärts?"],
    templates: [["{{Begriff}}", "{{FrontSide}}<hr id=answer>{{Bedeutung}}"], ["{{#Rückwärts?}}{{Bedeutung}}{{/Rückwärts?}}", "{{FrontSide}}<hr id=answer>{{Begriff}}"]],
    values: ["Dyspnoe", "Atemnot", "ja"],
    cards: [{ front: ["Dyspnoe"], hidden: ["Atemnot"], back: ["Atemnot"] }, { ord: 1, front: ["Atemnot"], hidden: ["Dyspnoe"], back: ["Dyspnoe"] }],
  },
  {
    name: "Lücken in Tabelle und Liste, verschachtelt und mit Hinweis", fields: ["Text", "Extra"], cloze: true,
    templates: [["{{cloze:Text}}", "{{cloze:Text}}<br>{{Extra}}"]],
    values: ["<table><tr><td>M. biceps</td><td>{{c1::N. musculocutaneus::<b>welcher</b> Nerv}}</td></tr></table><ul><li>{{c2::Fieber und {{c1::Schüttelfrost}}}}</li></ul>", "Merksatz im Skript"],
    cards: [
      { front: ["M. biceps", "[welcher Nerv]", "Fieber und"], hidden: ["musculocutaneus", "Schüttelfrost", "Merksatz"], back: ["N. musculocutaneus", "Schüttelfrost", "Merksatz"] },
      { ord: 1, front: ["N. musculocutaneus", "[…]"], hidden: ["Fieber"], back: ["Fieber und Schüttelfrost"] },
    ],
  },
  {
    name: "Großer Medizinstapel, eigene Kopie mit Notizfeld", fields: ["Text", "Extra", "Merkhilfe", "Kapitel", "Eigene Notiz"], cloze: true,
    css: ".card{font-family:Arial}.knopf{color:#fff}#merk{display:none}",
    templates: [[
      '<div id="tags">{{clickable::Tags}}</div><div id="text">{{edit:cloze:Text}}</div>',
      '<div id="tags">{{clickable::Tags}}</div><div id="text">{{edit:cloze:Text}}</div>{{#Extra}}<div id="extra">{{edit:Extra}}</div>{{/Extra}}{{#Merkhilfe}}<button class="knopf" onclick="document.getElementById(\'merk\').style.display=\'block\'">Merkhilfe</button><div id="merk">{{edit:Merkhilfe}}</div>{{/Merkhilfe}}{{#Kapitel}}<a href="{{Kapitel}}">Kapitel</a>{{/Kapitel}}{{#Eigene Notiz}}<div><b>Meine Notiz:</b> {{Eigene Notiz}}</div>{{/Eigene Notiz}}<script>var wartezeit=9;</script>',
    ]],
    values: ["Häufigster Erreger der Pneumonie: {{c1::Pneumokokken}}", "Therapie: Aminopenicillin", "Pneu mit Kokken", "https://example.org/kapitel", "kam im Testat dran"],
    cards: [{ front: ["Häufigster Erreger", "[…]"], hidden: ["Pneumokokken", "Aminopenicillin", "Kokken", "Testat"], back: ["Pneumokokken", "Aminopenicillin", "Pneu mit Kokken", "kam im Testat dran"] }],
  },
  {
    name: "Bildverdeckung mit eigenem Feld und eigenem Text", fields: ["Occlusion", "Image", "Header", "Back Extra", "Comments", "Quelle"], cloze: true, stock: 6,
    templates: [[
      '<div>Testat Anatomie</div>{{#Header}}<div>{{Header}}</div>{{/Header}}<div style="display:none">{{cloze:Occlusion}}</div><div id="image-occlusion-container">{{Image}}<canvas id="image-occlusion-canvas"></canvas></div>',
      '{{#Header}}<div>{{Header}}</div>{{/Header}}<div style="display:none">{{cloze:Occlusion}}</div><div id="image-occlusion-container">{{Image}}<canvas id="image-occlusion-canvas"></canvas></div>{{#Back Extra}}<div>{{Back Extra}}</div>{{/Back Extra}}{{#Quelle}}<div>Aus: {{Quelle}}</div>{{/Quelle}}',
    ]],
    values: ["{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1}}{{c2::image-occlusion:ellipse:left=.5:top=.5:rx=.1:ry=.1}}", '<img src="hand.png">', "Handwurzel", "Merke: Kahnbein radial", "", "Präparierkurs"],
    cards: [
      { front: ["Testat Anatomie", "Handwurzel"], hidden: ["Kahnbein", "Präparierkurs"], back: ["Kahnbein", "Aus: Präparierkurs"] },
      { ord: 1, front: ["Handwurzel"], hidden: ["Kahnbein"], back: ["Kahnbein"] },
    ],
  },
  {
    name: "Ein Script wählt aus mehreren Bildern", fields: ["Bild 1", "Bild 2", "Diagnose"],
    templates: [['<div id="ort"></div><script>var alle=[`{{Bild 1}}`,`{{Bild 2}}`].filter(Boolean);document.getElementById("ort").innerHTML=alle[Math.floor(Math.random()*alle.length)];</script>', "{{FrontSide}}<hr id=answer>{{Diagnose}}"]],
    values: ["", 'Röntgenbild <img src="hand.png">', "Kahnbeinfraktur"],
    cards: [{ front: ["Röntgenbild"], hidden: ["Kahnbeinfraktur"], back: ["Kahnbeinfraktur"] }],
  },
  {
    name: "Agent: Fragekarte im dunklen Kasten mit Beschriftungen", fields: ["Frage", "Antwort", "Erklärung"],
    css: ".card{background:#0f172a;color:#e2e8f0}.kasten{padding:12px;border-radius:12px}.nightMode .kasten{color:#fff}",
    templates: [['<div class="kasten"><div>FRAGE</div>{{Frage}}</div>', '{{FrontSide}}<hr id="answer"><div class="kasten"><div>ANTWORT</div>{{Antwort}}</div>{{#Erklärung}}<details><summary>Erklärung</summary>{{Erklärung}}</details>{{/Erklärung}}']],
    values: ["Welche Klappe rechts?", "Trikuspidalklappe", "**Drei** Segel"],
    cards: [{ front: ["FRAGE", "Welche Klappe rechts?"], hidden: ["Trikuspidalklappe", "Segel"], back: ["ANTWORT", "Trikuspidalklappe", "Segel"] }],
  },
  {
    name: "Agent: aufklappbare Antwort per Knopf", fields: ["Frage", "Antwort"], css: "#a{display:none}",
    templates: [['{{Frage}}<br><button onclick="document.getElementById(\'a\').style.display=\'block\'">Tipp zeigen</button><div id="a">{{Antwort}}</div>', "{{Frage}}<hr id=answer>{{Antwort}}"]],
    values: ["Leitsymptom der Aortenstenose?", "Belastungssynkope"],
    cards: [{ front: ["Leitsymptom"], hidden: ["Belastungssynkope"], back: ["Belastungssynkope"] }],
  },
  {
    name: "Agent: Auswahlfrage, deren Optionen ein Script aufbaut", fields: ["Question", "OptionA", "OptionB", "OptionC", "Correct", "Explanation"],
    templates: [['<h3>{{Question}}</h3><div id="o"></div><script>["{{OptionA}}","{{OptionB}}","{{OptionC}}"].forEach(function(t){var b=document.createElement("button");b.textContent=t;document.getElementById("o").appendChild(b)})</script>', '{{FrontSide}}<hr id=answer>Richtig: {{Correct}}<p>{{Explanation}}</p>']],
    values: ["Welches Vitamin fehlt bei Skorbut?", "Vitamin A", "Vitamin C", "Vitamin K", "B", "Kollagen braucht Ascorbinsäure"],
    cards: [{ front: ["Skorbut"], hidden: ["Ascorbinsäure"], back: ["Ascorbinsäure"] }],
  },
  {
    name: "Agent: Auswahlfrage mit Buchstaben als Feldnamen, eine Option leer", fields: ["Frage", "A", "B", "C", "Richtig", "Begründung"],
    templates: [['{{Frage}}<div id="o"></div><script>zeige(["{{A}}","{{B}}","{{C}}"])</script>', "{{FrontSide}}<hr id=answer>{{Richtig}}: {{Begründung}}"]],
    values: ["Welche Zelle bildet Antikörper?", "T-Zelle", "", "Plasmazelle", "C", "Reift aus der B-Zelle"],
    cards: [{ front: ["Welche Zelle"], hidden: ["Reift"], back: ["Reift aus der B-Zelle"] }],
  },
  {
    name: "Agent: Formeln, Zeichnung, fehlendes Bild und kaputtes HTML", fields: ["Front", "Back"],
    templates: [["<div>{{Front}}", "{{FrontSide}}</div><hr id=answer><div>{{Back}}"]],
    values: ['<b>Compliance?<br><svg viewBox="0 0 20 10"><rect x="1" y="1" width="8" height="8" fill="#fecaca"/></svg><img src="fehlt.png">', "\\(C = \\frac{\\Delta V}{\\Delta p}\\)<ul><li>Volumen<li>Druck</div></b>"],
    cards: [{ front: ["Compliance?"], hidden: ["Volumen"], back: ["Volumen", "Druck"] }],
  },
  {
    name: "Eintippen und Ton", fields: ["Frage", "Lösung", "Ton"],
    templates: [["{{Frage}}<br>{{type:Lösung}}", "{{Frage}}<hr id=answer>{{type:Lösung}}<br>{{Ton}}"]],
    values: ["Hormon der Betazellen?", "Insulin", "[sound:puls.mp3]"],
    cards: [{ front: ["Hormon der Betazellen?"], hidden: ["Insulin"], back: ["Insulin"] }],
  },
];

function packageOf(cases: Case[]): AnkiPackage {
  const file = (name: string, sha1: string) => ({ name, entryName: name, sha1, size: 1, mimeType: name.endsWith("mp3") ? "audio/mpeg" : "image/png", readBytes: async () => new Uint8Array([1]) });
  return {
    file: { name: "medizin.apkg", size: 1 },
    packageFormat: "latest",
    collectionCreatedAt: Date.parse("2026-01-01T00:00:00.000Z") / 1000,
    decks: [{ id: "10", name: "Medizin::Klinik", filtered: false }],
    models: Object.fromEntries(cases.map(({ name, fields, templates, css = "", cloze, stock = 0 }, index) => [index + 1, {
      id: String(index + 1), name, css, type: cloze ? 1 : 0,
      config: { kind: cloze ? 1 : 0, originalStockKind: stock, css },
      flds: fields.map((field, ord) => ({ name: field, ord })),
      tmpls: templates.map(([qfmt, afmt], ord) => ({ name: `Karte ${ord + 1}`, ord, qfmt, afmt })),
    }])),
    notes: cases.map(({ values }, index) => ({ id: String(100 + index), guid: `medizin-${index}`, mid: String(index + 1), flds: values.join("\u001f"), tags: " Klinik::Innere " })),
    // The first card of every note was studied, the second is suspended.
    cards: cases.flatMap(({ cards }, index) => cards.map(({ ord = 0 }, place) => ({
      id: String(1_000 + index * 10 + ord), nid: String(100 + index), did: "10", ord, due: 40, odid: 0, odue: 0, data: "", flags: place ? 0 : 2,
      ...(place ? { type: 0, queue: -1, ivl: 0, factor: 0, reps: 0, lapses: 0 } : { type: 2, queue: 2, ivl: 12, factor: 2_500, reps: 5, lapses: 1 }),
    }))),
    reviewHistory: { entries: [], totalRows: 0, skippedRows: 0, resetsByCard: {} },
    media: { format: "media-entries", files: [file("hand.png", "a1"), file("puls.mp3", "b2")] },
    detected: { notes: cases.length, cards: cases.flatMap(({ cards }) => cards).length, reviews: 0 },
  };
}

test("Stapel aus Medizinstudium und KI-Agenten kommen vollständig an und zeigen auf jeder Seite, was ihr Autor wollte", async (context) => {
  const source = packageOf(CASES);
  const graph = await translateAnkiPackage(source);
  const findings = await checkImportedPackage(source, graph);
  assert.deepEqual(findings, []);
  assert.equal(await checkSecondImport(source, graph), null);
  assert.deepEqual(graph.report.missingMedia, ["fehlt.png"]);

  const choices = graph.notes.flatMap(({ content: { interaction } }) => interaction.kind === "choice" ? [interaction.options.map(({ html, correct }) => `${html}${correct ? " (richtig)" : ""}`)] : []);
  assert.deepEqual(choices, [["Vitamin A", "Vitamin C (richtig)", "Vitamin K"], ["T-Zelle", "Plasmazelle (richtig)"]]);

  for (const [index, { name, cards }] of CASES.entries()) {
    await context.test(name, async () => {
      const note = graph.notes.find(({ ankiGuid }) => ankiGuid === `medizin-${index}`)!;
      const noteTypeSource = graph.noteTypeSources.find(({ id }) => id === note.noteTypeSourceId)!;
      assert.equal(graph.cards.filter(({ noteId }) => noteId === note.id).length, cards.length);
      for (const { ord = 0, front, hidden = [], back } of cards) {
        const card = graph.cards.find(({ ankiCardId }) => ankiCardId === String(1_000 + index * 10 + ord))!;
        const [question, answer] = await Promise.all((["question", "answer"] as const).map(async (side) =>
          notePlainText((await renderCard({ note, card, side, surface: "preview", theme: THEME, noteTypeSource })).srcdoc.replace(/^[\s\S]*<body/, "<body"))));
        for (const text of front) assert.ok(question.includes(text), `vorn fehlt „${text}“: ${question}`);
        for (const text of hidden) assert.ok(!question.includes(text), `vorn steht „${text}“: ${question}`);
        for (const text of back) assert.ok(answer.includes(text), `hinten fehlt „${text}“: ${answer}`);
      }
    });
  }
});

type AnkiSpeech = Omit<SpokenText, "label">;
type AnkiRule = Omit<Case, "cards"> & { cards: Array<{ ord: number; front: string; back: string; frontSpeech?: AnkiSpeech[]; backSpeech?: AnkiSpeech[] }> };
const speechText = (items: AnkiSpeech[]) => items.map(({ language, speed, voices, text }) => `${language} ${speed.toFixed(2)} ${voices.join()} ${text.replace(/\bblank\b/g, "Lücke")}`);

/** The text a learner reads: without hidden elements, sounds and spacing, and with one sign for a deletion. */
const readText = (html: string) => notePlainText(html
  .replace(/^[\s\S]*<body[^>]*>|<style>[\s\S]*?<\/style>|<div class="core-note-hint">[\s\S]*?<\/div>(?=<\/details>)|\[(?:sound|anki:play|\[type):[^\]]*\]\]?/g, "")
  .replace(/<(\w+)\b[^>]*(?:\shidden\b|display:\s*none|visibility:\s*hidden|opacity:\s*0\b|font-size:\s*0\b)[^>]*>.*?<\/\1>/g, "")
  .replace(/…/g, "...")).replace(/\s+/g, "");

/** Rules CoRe answers differently, on purpose or not yet. */
const DIFFERS_FROM_ANKI: Record<string, string> = {
  "C04 Tipp": "ein leerer Tipp zeigt […] statt leerer Klammern",
  "C07 großes C": "{{C1::…}} gilt als Lücke",
  "C09 offen": "nach einer offenen Lücke bleibt der Text stehen",
  "C10 geschweift": "Klammern in einer Lücke bleiben gepaart",
  "C23 im Attribut": "eine Lücke im Attribut zerbricht das Element nicht",
  "F01 text": "maskierte spitze Klammern bleiben Text",
  "F08 hint+furigana": "Lesungen stehen auf beiden Seiten über dem Wort",
  "F14 nur eintippen Lücke": "ohne Eingabe steht die Lösung da",
  "F16 eintippen ohne FrontSide": "die Frage bleibt stehen",
  "T18 Feld doppelt": "die Frage bleibt stehen",
  "T19 zwei Karten": "die Frage bleibt stehen",
  "T20 nur Text vorn": "statt einer Fehlermeldung erscheint die Karte",
  "T21 Rückseite ohne Frage": "die Frage bleibt stehen",
  "T22 Rückseite leer": "die Frage bleibt stehen",
  "W12 leere Vorderseite Feld": "eine leere Vorderseite zeigt die Antwort",
  "Z02 Lücken in Extra": "eine Lücke nur auf der Rückseite wird auch vorn gefragt",
};

test("Karten zeigen je Regel denselben Text wie Anki, bekannte Abweichungen ausgenommen", async () => {
  const { rules } = JSON.parse(await readFile(new URL("../../../fixtures/apkg/anki-rules.json", import.meta.url), "utf8")) as { rules: AnkiRule[] };
  const graph = await translateAnkiPackage(packageOf(rules.map((rule) => ({ ...rule, cards: rule.cards.map(({ ord }) => ({ ord, front: [], back: [] })) }))));
  const differences = new Map<string, string>();
  for (const [index, { name, cards }] of rules.entries()) for (const { ord, front, back, frontSpeech = [], backSpeech = [] } of cards) {
    const card = graph.cards.find(({ ankiCardId }) => ankiCardId === String(1_000 + index * 10 + ord));
    const note = graph.notes.find(({ id }) => id === card?.noteId);
    if (!card || !note) { differences.set(name, `Karte ${ord} fehlt`); continue; }
    const noteTypeSource = graph.noteTypeSources.find(({ id }) => id === note.noteTypeSourceId)!;
    for (const [side, anki] of [["question", front], ["answer", back]] as const) {
      const shown = readText((await renderCard({ note, card, side, surface: "preview", theme: THEME, noteTypeSource, deckName: "Medizin::Klinik" })).srcdoc);
      if (shown !== readText(anki)) differences.set(name, `${side} ${ord}: „${shown}“ statt „${readText(anki)}“`);
      // Anki plays the back alone; CoRe offers the front's texts there too.
      const spoken = speechText(await renderNoteSpeech(note, card, side, THEME, noteTypeSource, "Medizin::Klinik"));
      const expected = [...new Set(speechText(side === "question" ? frontSpeech : [...frontSpeech, ...backSpeech]))];
      if (spoken.join("\n") !== expected.filter((text) => side === "question" || !text.includes("Lücke")).join("\n")) differences.set(name, `Vorlesen ${side} ${ord}: „${spoken}“ statt „${expected}“`);
    }
  }
  assert.deepEqual([...differences].filter(([name]) => !(name in DIFFERS_FROM_ANKI)), []);
  assert.deepEqual(Object.keys(DIFFERS_FROM_ANKI).filter((name) => !differences.has(name)), [], "stimmt inzwischen, aus der Liste nehmen");
});

test("Die Prüfung findet fehlende Inhalte, eine verratene Lösung und einen verlorenen Lernstand", async () => {
  const source = packageOf(CASES.filter(({ name }) => name.startsWith("Agent: Fragekarte")));
  const graph = await translateAnkiPackage(source);
  const problems = async (change: Partial<typeof graph>) => (await checkImportedPackage(source, { ...graph, ...change })).map(({ problem }) => problem);
  const [note] = graph.notes;
  const withFields = (html: (html: string, index: number) => string) => ({ notes: [{ ...note, content: { ...note.content, fields: note.content.fields.map((field, index) => ({ ...field, html: html(field.html, index) })) } }] });

  assert.deepEqual(await problems({ notes: [] }), ["Notiz fehlt"]);
  assert.deepEqual(await problems({ cards: [] }), ["Gelernte Karte fehlt"]);
  assert.ok((await problems(withFields((html, index) => index ? "" : html))).includes("Feldinhalt fehlt"));
  const early = graph.noteTypeSources.map((type) => ({ ...type, templates: type.templates.map((template) => ({ ...template, front: "{{Frage}} {{Antwort}}" })) }));
  assert.deepEqual(await problems({ noteTypeSources: early }), ["Lösung steht vorn"]);
  assert.deepEqual(await problems({ cards: graph.cards.map((card) => ({ ...card, study: { ...card.study, reps: 0 } })) }), ["Lernstand weicht ab"]);
});
