import assert from "node:assert/strict";
import type { CardScripts, CardScriptSides } from "./cardScriptProtocol.ts";
import test from "node:test";
import type { NoteTypeSource } from "./apkgNoteTranslation.ts";
import type { NoteContent, NoteField, OcclusionShape } from "./coreTypes.ts";
import { createBasicNote, createNote } from "./coreModel.ts";
import { colorContrast } from "./colorMath.ts";
import { sanitizeNoteHtml, sanitizeStyledNoteHtml } from "./htmlSafety.ts";
import { hasVeiledOption, resolvePresentationMedia, unveilOptionPictures } from "./presentationFrame.ts";
import { compareTypedAnswer, evaluateNoteChoice, noteMayBlur, notePlainText, renderCard, renderNoteChoiceOptions, renderNoteSpeech, type NotePresentationTheme } from "./notePresentation.ts";

const theme: NotePresentationTheme = { mode: "light", colors: { surface: "#ffffff", "surface-muted": "#edf1f6", text: "#181d25", "text-muted": "#667492", border: "#d5dbe5", "border-interactive": "#6f7e9e", success: "#d6a3d2", "success-surface": "#f5e8f4", danger: "#e28b68", "danger-surface": "#f8e2d9", "action-primary": "#003049", "action-soft": "#dcebf3" } };
const field = (id: string, role: NoteField["role"], html: string): NoteField => ({ id, name: id, role, html });
function content(interaction: NoteContent["interaction"], fields = [field("front", "prompt", "Frage"), field("back", "answer", "Antwort")]): NoteContent {
  return { schemaVersion: 1, fields, interaction, tags: [], speech: [] };
}
const basic = () => content({ kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "Beantworte die Frage", questionFieldIds: ["front"], answerFieldIds: ["back"], requires: null, typeInFieldId: null }] });
async function render(value: NoteContent, side: "question" | "answer", key?: string, surface: "review" | "preview" | "management" = "review") {
  const graph = createNote({ content: value, deckId: "deck" });
  return renderCard({ ...graph, card: graph.cards.find((card) => !key || card.promptKey === key)!, side, surface, theme });
}

test("Aufdecken ergänzt nur Antwort und genau eine Trennlinie; Vorschau enthält beide Seiten", async () => {
  const question = await render(basic(), "question");
  const answer = await render(basic(), "answer");
  const preview = await render(basic(), "answer", undefined, "preview");
  assert.match(question.accessibleText, /Beantworte die Frage.*Frage/);
  assert.doesNotMatch(answer.accessibleText, /Frage|Beantworte/);
  assert.equal((answer.srcdoc.match(/<hr\b/g) ?? []).length, 1);
  assert.match(preview.accessibleText, /Frage.*Antwort/);
  assert.equal((await render(basic(), "answer", undefined, "management")).accessibleText, preview.accessibleText);
});

test("Hinweise sind native Details; Zusatz und Quellen erscheinen nur nach Aufdecken, Notizfelder nie", async () => {
  const value = basic();
  value.fields.push(field("Hinweis", "hint", "Denke an Hormone"), field("Zusatz", "extra", "Pankreas"), field("Quelle", "source", '<a href="https://example.com">Literatur</a>'), field("Intern", "note", "Nur Editor"));
  const question = await render(value, "question");
  const answer = await render(value, "answer");
  assert.match(question.srcdoc, /<details><summary>Hinweis<\/summary>/);
  assert.doesNotMatch(question.accessibleText, /Pankreas|Literatur|Nur Editor/);
  assert.match(answer.srcdoc, /target="_blank" rel="noopener noreferrer"/);
  assert.match(answer.srcdoc, /<svg[^>]*aria-hidden="true"/);
  assert.match(answer.accessibleText, /Pankreas.*Literatur/);
  value.fields.splice(3, 2, field("Quelle", "source", '<a href="https://example.com">Literatur</a>'), field("Zusatz", "extra", "Pankreas"));
  const reordered = await render(value, "answer");
  assert.match(reordered.accessibleText, /Pankreas.*Literatur/);
  assert.match(reordered.srcdoc, /<div class="core-note-sources"><a class="core-source-link"/);
  assert.doesNotMatch(answer.accessibleText, /Nur Editor/);
});

test("Eine Quelle mit bloßer Webadresse wird zum Link mit dem Feldnamen, andere Quellen bleiben Text", async () => {
  const value = basic();
  value.fields.push(field("AMBOSS-Link", "source", "https://next.amboss.com/de/article/x"), field("Quelle", "source", "Lehrbuch, S. 3"));
  const answer = await render(value, "answer");
  assert.match(answer.srcdoc, /<a class="core-source-link" href="https:\/\/next\.amboss\.com\/de\/article\/x" target="_blank" rel="noopener noreferrer">AMBOSS-Link<svg/);
  assert.match(answer.srcdoc, /<h3>Quelle<\/h3>Lehrbuch, S\. 3/);
});

test("Lücken werden verschachtelt und mehrfach nummeriert aufgelöst, Hinweise behalten Doppelpunkte", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", "{{c1,3::Insulin::Hinweis: Hormon}} senkt {{c2::außen {{c4::innen}} außen}}; {{c5::}}.")]);
  assert.match((await render(value, "question", "cloze:3")).accessibleText, /\[Hinweis: Hormon\].*außen innen außen/);
  assert.match((await render(value, "question", "cloze:2")).accessibleText, /Insulin senkt \[…\]/);
  assert.match((await render(value, "question", "cloze:4")).accessibleText, /außen \[…\] außen/);
  const answer = await render(value, "answer", "cloze:3");
  assert.match(answer.srcdoc, /<mark[^>]*>Insulin<\/mark>/);
  assert.doesNotMatch(answer.srcdoc, /\{\{c|<hr\b/);
  assert.match((await render(value, "question", "cloze:5")).accessibleText, /; \[…\]\./);
  assert.match((await render(value, "answer", "cloze:5")).srcdoc, /<mark class="core-active-cloze"><\/mark>/);
});

test("Feldrollen gelten auch bei expliziten Abfragereferenzen und beim Vorlesen", async () => {
  const value = basic();
  value.fields.push(field("Zusatz", "extra", "Zusatztext"), field("Intern", "note", "Privater Text"), field("Hinweis", "hint", "Hinweistext"));
  if (value.interaction.kind !== "reveal") throw new Error("Test braucht eine Abfrage.");
  value.interaction.prompts[0].questionFieldIds.push("Zusatz", "Intern", "Hinweis");
  value.interaction.prompts[0].answerFieldIds.push("Intern");
  value.speech = value.fields.map((item) => ({ fieldId: item.id, language: "de-DE" }));
  const graph = createNote({ content: value, deckId: "deck" });
  const question = await render(value, "question");
  const answer = await render(value, "answer");
  assert.doesNotMatch(question.accessibleText, /Zusatztext|Privater/);
  assert.equal(question.accessibleText.match(/Hinweistext/g)?.length, 1);
  assert.doesNotMatch(answer.accessibleText, /Privater/);
  assert.deepEqual((await renderNoteSpeech(graph.note, graph.cards[0], "question", theme)).map((item) => item.label), ["front", "Hinweis"]);
});

test("Bildmasken verdecken fremde Gruppen dauerhaft und decken die aktive Gruppe ohne Scripts auf", async () => {
  const shapes: OcclusionShape[] = [
    { kind: "rect", left: .1, top: .1, width: .2, height: .2, angle: 10 },
    { kind: "ellipse", left: .4, top: .2, width: .1, height: .2, angle: 0 },
    { kind: "polygon", points: [[0, 0], [.1, .2], [.2, .1]] },
    { kind: "text", left: .1, top: .7, text: "Beschriftung", scale: .1, fontSize: null, angle: 0 },
  ];
  for (const mode of ["hide-one-guess-one", "hide-all-guess-one"] as const) {
    const value = content({ kind: "image-occlusion", image: "bild.png", mode, masks: shapes.map((shape, index) => ({ id: String(index), ordinal: index === 0 ? 1 : 2, alwaysOccluded: index === 2, shape })) });
    const question = await render(value, "question", "io:1");
    const answer = await render(value, "answer", "io:1");
    assert.match(question.srcdoc, /viewBox="0 0 1 1"/);
    assert.match(question.srcdoc, /preserveAspectRatio="none"/);
    assert.match(answer.srcdoc, /class="mask mask-rect mask-outline"/);
    assert.match(answer.srcdoc, /<polygon/);
    assert.match(question.srcdoc, /<span class="mask-label" style="left:10%;top:70%;font-size:0.1em;transform:rotate\(0deg\)">Beschriftung<\/span>/);
    assert.doesNotMatch(question.srcdoc, /<text\b/);
    assert.equal(/class="mask mask-ellipse/.test(question.srcdoc), mode === "hide-all-guess-one");
    assert.match((await render(value, "answer", "io:2")).srcdoc, /<polygon class="mask-outline"/);
  }
  const overlay = content({ kind: "image-occlusion", image: "bild.png", mode: "hide-one-guess-one", masks: [{ id: "m", ordinal: 1, alwaysOccluded: false, shape: { kind: "overlay", question: "q.svg", answer: "a.svg" } }] });
  // Anki turns rectangles, ellipses and labels in image pixels around their top-left corner and sizes labels by the
  // image height, so neither may depend on the stretched 0–1 mask space of a non-square image.
  const rotated = content({ kind: "image-occlusion", image: "bild.png", mode: "hide-all-guess-one", masks: [
    { id: "r", ordinal: 1, alwaysOccluded: false, shape: { kind: "rect", left: .35, top: .08, width: .2, height: .16, angle: 30 } },
    { id: "e", ordinal: 0, alwaysOccluded: true, shape: { kind: "ellipse", left: .66, top: .06, width: .16, height: .24, angle: 45 } },
    { id: "t", ordinal: 1, alwaysOccluded: false, shape: { kind: "text", left: .58, top: .62, text: "Mitralklappe", scale: 1.5, fontSize: .08, angle: 15 } },
  ] });
  const rotatedQuestion = (await render(rotated, "question", "io:1")).srcdoc;
  assert.match(rotatedQuestion, /<span class="mask mask-rect mask-target" style="left:35%;top:8%;width:20%;height:16%;transform:rotate\(30deg\)"><\/span>/);
  assert.match(rotatedQuestion, /<span class="mask mask-ellipse mask-muted" style="left:66%;top:6%;width:16%;height:24%;transform:rotate\(45deg\)"><\/span>/);
  assert.match(rotatedQuestion, /font-size:12cqh;transform:rotate\(15deg\)">Mitralklappe/);
  assert.match(rotatedQuestion, /\.mask\{position:absolute;box-sizing:border-box;transform-origin:0 0\}/);
  assert.match(rotatedQuestion, /\.mask-layer\{container-type:size\}/);
  assert.match((await render(overlay, "question", "io:1")).srcdoc, /<img class="mask-overlay" src="q\.svg" alt=""\/><\/div>/);
  assert.match((await render(overlay, "answer", "io:1")).srcdoc, /<img class="mask-overlay" src="a\.svg" alt=""\/><\/div>/);
  assert.match((await render(overlay, "question", "io:1")).srcdoc, /<img src="bild\.png" alt="Frage – Bild mit verdeckten Bereichen"\/>/);
});

test("Marker folgen dem Theme; graue Fremdhintergründe entfallen und Text bleibt auf seinem Marker lesbar", async () => {
  const dark: NotePresentationTheme = { mode: "dark", colors: { ...theme.colors, surface: "#17151f", text: "#f4f0ff" } };
  const value = basic();
  value.fields[0].html = '<span style="background-color: yellow">Marker</span> <span style="background-color: rgb(32, 33, 36); color: rgb(255 255 255/var(--tw-text-opacity))">Kopie</span>';
  const graph = createNote({ content: value, deckId: "deck" });
  const styles = async (colors: NotePresentationTheme) => [...(await renderCard({ ...graph, card: graph.cards[0], side: "question", surface: "review", theme: colors })).srcdoc.matchAll(/<span style="([^"]*)">/g)].map((match) => match[1]);
  const [lightMarker, lightCopy] = await styles(theme);
  const [darkMarker] = await styles(dark);
  const background = (style: string) => /background-color:(#[\da-f]{6})/.exec(style)![1];
  assert.ok(colorContrast(background(lightMarker), theme.colors.text) >= 4.5);
  assert.ok(colorContrast(background(darkMarker), dark.colors.text) >= 4.5);
  assert.notEqual(background(darkMarker), background(lightMarker));
  assert.doesNotMatch(lightCopy, /background|color/);
});

test("Medien sind lokal auflösbar, MP4-Sound wird Video und TTS dupliziert keinen Feldtext", async () => {
  const value = basic();
  value.fields[0].html = '<img src="bild.png">[sound:ton.mp3][sound:film.mp4]Insulin';
  value.speech = [{ fieldId: "front", language: "de-DE" }];
  const result = await render(value, "question");
  assert.deepEqual(result.mediaReferences, ["bild.png", "film.mp4", "ton.mp3"]);
  assert.match(result.srcdoc, /<audio controls preload="none"/);
  assert.match(result.srcdoc, /<video controls preload="none"/);
  assert.equal((result.accessibleText.match(/Insulin/g) ?? []).length, 1);
  assert.ok(result.interactions.includes("tts"));
  assert.doesNotMatch(result.srcdoc, /<script|onerror=|onclick=/i);
  assert.match(result.srcdoc, /script-src 'none'/);
});

test("Formeln einschließlich Lücken und Anki-LaTeX werden vorgerendert; Fehler bleiben sichtbar", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", "\\({{c1::\\frac{x}{y}}} + {{c2::z}}\\) [latex]x^2[/latex] [$]y^2[/$] [$$]z^2[/$$] \\[\\frac{unvollständig}\\]")]);
  const question = await render(value, "question", "cloze:1");
  const answer = await render(value, "answer", "cloze:1");
  assert.match(question.srcdoc, /class="katex/);
  assert.match(answer.srcdoc, /class="katex/);
  assert.equal(question.diagnostics.filter((diagnostic) => diagnostic.code === "math-error").length, 1);
  assert.match(question.srcdoc, /<code[^>]*>.*unvollständig/);
  assert.equal((question.srcdoc.match(/class="katex-display"/g) ?? []).length, 2);
  assert.doesNotMatch(question.accessibleText, /\[\/?\$/);
  assert.doesNotMatch(answer.srcdoc, /\{\{c/);
});

test("Zeichenvergleich unterscheidet richtige, falsche und fehlende Unicode-Zeichen", () => {
  assert.equal(notePlainText('<p>In<strong>sul</strong>in.</p><p>α<br>β</p>'), "Insulin. α β");
  assert.equal(compareTypedAnswer("Ärztin", "Ärztin").correct, true);
  const result = compareTypedAnswer("Herz", "Hertz");
  assert.equal(result.correct, false);
  assert.deepEqual(result.typed.filter((token) => token.kind === "wrong").map((token) => token.text), ["t"]);
  assert.deepEqual(compareTypedAnswer("Herz", "Her").expected.filter((token) => token.kind === "missing").map((token) => token.text), ["z"]);
  assert.equal(compareTypedAnswer("🫀", "🫀").typed.length, 1);
  assert.deepEqual(compareTypedAnswer("Herz", "Hart").expected.filter((token) => token.kind === "wrong").map((token) => token.text), ["e", "z"]);
});

test("Formeltext bleibt zugänglich ohne doppelte MathML-/HTML-Fassung; gefährliche Befehle bleiben ohne Wirkung", async () => {
  const value = basic();
  value.fields[0].html = "\\(x\\)";
  assert.equal((await render(value, "question")).accessibleText.match(/\bx\b/g)?.length, 1);
  value.fields[0].html = "\\(\\href{javascript:alert(1)}{x}\\)";
  const result = await render(value, "question");
  assert.match(result.srcdoc, /core-math/);
  assert.doesNotMatch(result.srcdoc, /href="/);
});

test("Formeldiagnosen der Rückseite bleiben bis zum Aufdecken verborgen", async () => {
  const value = basic();
  value.fields[1].html = "\\(\\frac{1}\\)";
  assert.deepEqual((await render(value, "question")).diagnostics, []);
  assert.equal((await render(value, "answer")).diagnostics.length, 1);
});

test("Lücken in Formeln erhalten Sonderzeichen im Hinweis und escaped geschweifte Klammern", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", "\\({{c1::\\{x::a_b & 10%}}\\)")]);
  const question = await render(value, "question", "cloze:1");
  const answer = await render(value, "answer", "cloze:1");
  assert.deepEqual(question.diagnostics, []);
  assert.deepEqual(answer.diagnostics, []);
  assert.match(question.accessibleText, /a_b.*10%/);
});

test("Lücken im Exponenten, Index und Bruch einer Formel werden verdeckt und aufgedeckt gesetzt", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", String.raw`\(x^{{c1::2}} + a_{{c1::i}} = \frac{{c1::b}}{2}\)`)]);
  for (const side of ["question", "answer"] as const) {
    const result = await render(value, side, "cloze:1");
    assert.deepEqual(result.diagnostics, []);
    assert.equal((bodyOf(result).match(/stretchy colorbox/g) ?? []).length, 3);
  }
});

test("Eine Lücke in einer Formel hat unabhängig von der Lösung dieselbe Höhe, ohne Klammern und in beiden Setzern", async () => {
  const show = (tex: string, side: "question" | "answer" = "question") => render(content({ kind: "cloze" }, [field("Text", "prompt", `\\(${tex}\\)`)]), side, "cloze:1");
  const boxes = (html: string) => [...html.matchAll(/<span class="[^"]*stretchy colorbox[^"]*" style="height:([\d.]+)em/g)].map(([, height]) => Number(height));
  const gaps = await show(String.raw`x^{{c1::2}} + \frac{{c1::b}}{2} = {{c1::\int_0^1 y}} + {{c1::z::Summe}}`);
  assert.deepEqual(gaps.diagnostics, []);
  // The strut and the edges; the first two count in the smaller size of an exponent. Dots alone would leave a strip of half the height.
  assert.deepEqual(boxes(bodyOf(gaps)).map((height) => height.toFixed(1)), ["1.7", "1.7", "1.4", "1.4"]);
  assert.equal(gaps.accessibleText.replace(/\s/g, ""), "x^…+…/2=…+Summe");
  assert.doesNotMatch(gaps.srcdoc, /\\int/);
  for (const tex of [String.raw`\ce{2H2 + {{c1::O2}} -> 2H2O}`, String.raw`\text{wenn {{c1::a}} gilt}`]) {
    const { diagnostics, srcdoc } = await show(tex);
    assert.deepEqual(diagnostics, []);
    assert.equal(boxes(srcdoc).length, 1, tex);
  }

  const drawn = bodyOf(await show(String.raw`\unicode{x3B1}^{{c1::2}}={{c1::b::Wert}}`));
  assert.match(drawn, /<svg [\s\S]*data-c="2026"/);
  assert.doesNotMatch(drawn, /data-c="5C"/, "MathJax zeigt den Befehl nicht als Text");
  assert.doesNotMatch(bodyOf(await show(String.raw`x^{{c1::2}} = {{c1::b}}`, "answer")), /katex-rule|vcenter/, "gelöste Formeln bleiben, wie sie sind");
});

test("Formeln, die Anki setzt, gelingen auch mit Lücken über Spalten, align in der Zeile, Matrizen aus Plain TeX und Sonderzeichen in \\text", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", [
    String.raw`\[\begin{align} a = {{c1:: & b\\ + & c }} \end{align}\]`, String.raw`\(\begin{align} x &= y \end{align}\)`, String.raw`\(\pmatrix{1&0\\0&1}\)`, String.raw`\(2 \times 3 \ \)`,
    String.raw`\(\text{100% snake_case & a^b #1 \%}\)`, String.raw`\(\text{wenn $a_1$ und \textbf{b}}\)`, String.raw`\(\require{physics}\)\(\require{color} y\)`,
  ].join(" "))]);
  for (const side of ["question", "answer"] as const) {
    const result = await render(value, side, "cloze:1");
    assert.deepEqual(result.diagnostics, []);
    assert.equal((result.srcdoc.match(/class="katex"/g) ?? []).length, 8);
  }
});

test("Vorlesen gibt weder aktive Lückenantworten noch interne Notizfelder preis", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", "{{c1::Insulin}} senkt den Blutzucker."), field("Intern", "note", "Privater Text")]);
  value.speech = [{ fieldId: "Text", language: "de-DE" }, { fieldId: "Intern", language: "de-DE" }];
  const graph = createNote({ content: value, deckId: "deck" });
  const question = await renderNoteSpeech(graph.note, graph.cards[0], "question", theme);
  const answer = await renderNoteSpeech(graph.note, graph.cards[0], "answer", theme);
  assert.equal(question.length, 1);
  assert.doesNotMatch(question[0].text, /Insulin/);
  assert.match(answer[0].text, /Insulin/);
  value.fields[0].html = "\\({{c1::Insulin}} + \\unsupportedcommand\\)";
  const broken = createNote({ content: value, deckId: "deck" });
  const brokenQuestion = await renderCard({ note: broken.note, card: broken.cards[0], side: "question", surface: "review", theme });
  assert.doesNotMatch(brokenQuestion.accessibleText, /Insulin/);
});

test("Vorlesen nennt auch die Lücke einer Formel, mit Hinweis in Klammern; das Bild der Formel bleibt ohne sie", async () => {
  const speak = async (html: string, side: "question" | "answer") => {
    const value = content({ kind: "cloze" }, [field("Text", "prompt", html)]);
    value.speech = [{ fieldId: "Text", language: "de-DE" }];
    const { note, cards } = createNote({ content: value, deckId: "deck" });
    const card = cards.find((item) => item.promptKey === "cloze:1")!;
    return { text: (await renderNoteSpeech(note, card, side, theme)).map((item) => item.text).join("|").replace(/\s/g, ""), shown: (await renderCard({ note, card, side, surface: "review", theme })).accessibleText.replace(/\s/g, "") };
  };
  assert.deepEqual(await speak("\\(a={{c1::b+c}}\\)", "question"), { text: "a=Lücke", shown: "a=…" });
  assert.deepEqual(await speak("\\(a={{c1::b+c::Summe}}\\)", "question"), { text: "a=[Summe]", shown: "a=Summe" });
  assert.equal((await speak("\\(x^{{c1::2::a_b & 10%}}\\)", "question")).text, "x^([a_b&10%])");
  for (const html of ["\\(a={{c1::b+c}}\\)", "\\(a={{c1::b+c::Summe}}\\)"]) assert.equal((await speak(html, "answer")).text, "a=b+c");
  // MathJax draws what KaTeX cannot, and names it by its source.
  assert.match((await speak("\\(\\unicode{x3B1}={{c1::b}}\\)", "question")).text, /=Lücke$/);
  // The author's own signs are no gap, neither beside one nor in the solution.
  assert.equal((await speak("Reihe … [n] \\([k]+\\ldots+{{c1::b}}\\)", "question")).text, "Reihe…[n][k]+…+Lücke");
  assert.equal((await speak("{{c1::Herz::Organ}} und {{c1::Hirn}}", "question")).text, "[Organ]undLücke");
});

test("Was KaTeX nicht setzt, zeichnet Ankis MathJax: ohne Adressen und Schriften, unbekannte Befehle rot, mit den Lücken und Definitionen der Karte", async () => {
  const value = basic();
  const show = async (html: string, side: "question" | "answer" = "question") => { value.fields[0].html = html; return render(value, side); };
  const drawn = await show(String.raw`Fall \(\begin{array}{c}a\\\hline\end{array}\bbox[yellow]{x}\)`);
  assert.deepEqual(drawn.diagnostics, []);
  assert.match(drawn.srcdoc, /<span class="core-math" role="img" aria-label="[^"]*bbox[^"]*"><svg /);
  assert.match(drawn.accessibleText, /Fall .*\\bbox\[yellow\]\{x\}$/);
  const unknown = await show(String.raw`\(\unsupportedcommand + x\)`);
  assert.deepEqual(unknown.diagnostics, []);
  assert.match(unknown.srcdoc, /<svg [\s\S]*fill="red"/);
  const loading = await show(String.raw`\(\bbox[yellow]{x}\mmlToken{mi}[href="https://example.org" style="background:url(https://example.org)"]{x}\)`);
  assert.doesNotMatch(bodyOf(loading).replace(/aria-label="[^"]*"/g, ""), /example\.org/);

  const defined = await show(String.raw`\(\newcommand{\vek}[1]{\mathbf{#1}}\) \(\vek{a}\) und \(\vek{b} \bbox[yellow]{\vek{c}}\)`, "answer");
  assert.deepEqual(defined.diagnostics, []);
  assert.doesNotMatch(defined.srcdoc, /fill="red"/, "auch beim zweiten Mal und in beiden Setzern");
  const named = await show(String.raw`\(\newcommand{\konz}[1]{\left[\text{#1}\right]}\konz{ES}\)`);
  assert.match(notePlainText(bodyOf(named)), /ES/);
  assert.doesNotMatch(bodyOf(named).replace(/<annotation[\s\S]*?<\/annotation>/g, ""), /#1/);
  const optional = await show(String.raw`\(\newcommand{\vek}[2][x]{\mathbf{#1}_{#2}}\) \(\vek{a} + 1\) und \(\vek[y]{b}\)`);
  assert.deepEqual(optional.diagnostics, []);
  assert.equal(bodyOf(optional).match(/class="core-math"/g)?.length, 3, "was KaTeX nicht definieren kann, setzt es auch danach nicht");
  const dark = { ...theme, mode: "dark" as const, colors: { ...theme.colors, text: "#f5f5f5", surface: "#111111" } };
  value.fields[0].html = String.raw`\(\bbox[yellow]{x}\)`;
  const box = createNote({ content: value, deckId: "deck" });
  const fill = /<g fill="(#[\da-f]{6})" stroke="\1"[^>]*><rect fill="yellow"/i.exec((await renderCard({ note: box.note, card: box.cards[0], side: "question", surface: "review", theme: dark })).srcdoc)?.[1];
  assert.ok(fill && colorContrast(fill, "#ffff00") >= 4.5, "dunkle Schrift auf gelbem Kasten");

  const cloze = content({ kind: "cloze" }, [field("Text", "prompt", String.raw`\(\bbox[yellow]{ {{c1::geheim}} }\)`)]);
  assert.doesNotMatch((await render(cloze, "question", "cloze:1")).srcdoc, /geheim/);
  assert.match((await render(cloze, "question", "cloze:1")).accessibleText, /\{ \[…\] \}$/, "die Beschriftung nennt die Lücke ohne ihre Farbe");
  assert.match((await render(cloze, "answer", "cloze:1")).srcdoc, /geheim/);
});

test("MathML steht als Formel da und liest sich mit Hochzahl und Bruchstrich", async () => {
  const value = basic();
  value.fields[0].html = '<math><mfrac><msup><mi>x</mi><mn>2</mn></msup><mrow><mi>a</mi><mo>+</mo><mi>b</mi></mrow></mfrac><mfenced open="[" close="]"><mfenced><mi>y</mi></mfenced></mfenced><maction actiontype="toggle"><mi href="https://example.org">z</mi></maction></math>';
  const result = await render(value, "question");
  assert.match(result.srcdoc, /<math><mfrac><msup><mi>x<\/mi><mn>2<\/mn><\/msup>/);
  assert.match(result.srcdoc, /<mo>\[<\/mo><mrow><mo>\(<\/mo><mi>y<\/mi><mo>\)<\/mo><\/mrow><mo>\]<\/mo>/);
  assert.doesNotMatch(result.srcdoc, /maction|example\.org/);
  assert.match(result.accessibleText, / \(x\^2\)\/\(a\+b\)\[\(y\)\]z$/);
});

test("Vorlesen folgt der Vorlage: Tempo, Stimmen, nur die Lücke, feste Texte und ganze Blöcke", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"], ["Extra", "extra"]];
  const speak = async (front: string, back: string, side: "question" | "answer", text = "Das {{c1::Herz}} pumpt {{c2::Blut}}") => {
    const source = layoutSource(["Text", "Extra"], front, back, { kind: 1 });
    const { note, card } = layoutNote([text, "Muskel"], { fields, interaction: { kind: "cloze" }, promptKey: "cloze:1" });
    return renderNoteSpeech(note, card, side, theme, source);
  };
  const front = '<div class="c">{{cloze:Text}}</div>{{tts de_DE voices=Apple_Anna,Microsoft_Hedda speed=1.5:cloze:Text}}';
  assert.deepEqual(await speak(front, "{{FrontSide}}{{tts de_DE:cloze-only:Text}}[anki:tts lang=en_US]heart: {{Extra}}[/anki:tts]", "question"),
    [{ language: "de-DE", speed: 1.5, voices: ["Apple_Anna", "Microsoft_Hedda"], label: "Text", text: "Das Lücke pumpt Blut" }]);
  assert.deepEqual((await speak(front, "{{FrontSide}}{{tts de_DE:cloze-only:Text}}[anki:tts lang=en_US]heart: {{Extra}}[/anki:tts]", "answer")).slice(1).map(({ language, speed, text }) => [language, speed, text]),
    [["de-DE", 1, "Herz"], ["en-US", 1, "heart: Muskel"]]);
  for (const [text, heard] of [["\\(a={{c1::b+c}}\\)", "a=Lücke"], ["\\(a={{c1::b+c::Summe}}\\)", "a=[Summe]"]]) assert.equal((await speak(front, "", "question", text))[0].text.replace(/\s/g, ""), heard);
});

test("Vorlesen übersteht fremde Angaben im Block und liest die Frage einer Auswahlvorlage", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"], ["Mein Feld", "extra"]];
  const { note, card } = layoutNote(["Das {{c1::Herz}}", "Muskel"], { fields, interaction: { kind: "cloze" }, promptKey: "cloze:1" });
  const source = layoutSource(["Text", "Mein Feld"], "{{cloze:Text}}", "{{cloze:Text}}[anki:tts lang=de_DE label=100%]fest[/anki:tts]{{tts de_DE:Mein Feld}}", { kind: 1 });
  assert.deepEqual((await renderNoteSpeech(note, card, "answer", theme, source)).map(({ label, text }) => [label, text]), [["100%", "fest"], ["Mein Feld", "Muskel"]]);

  const graph = createNote({ content: content({ kind: "choice", mode: "single", options: [{ id: "a", html: "Rom", correct: true }, { id: "b", html: "Bern", correct: false }] }, [{ ...field("f0", "prompt", "Welche?"), name: "Frage" }]), deckId: "deck" });
  const choice = { ...graph.note, noteTypeSourceId: "vorlage", translator: { id: "multiple-choice-for-anki", version: 3 } };
  const template = layoutSource(["Frage"], "{{cloze:Frage}}{{tts de_DE:cloze:Frage}}<script>build()</script>", "{{cloze:Frage}}", { css: PLAIN_CSS });
  assert.deepEqual((await renderNoteSpeech(choice, graph.cards[0], "question", theme, template)).map(({ text }) => text), ["Welche?"]);
});

test("Eine Formel in der Bildbeschreibung bleibt Text", async () => {
  const value = basic();
  value.fields[0].html = '<img src="a.png" alt="\\(x^2\\) &amp; \\\\[2mm]"> davor \\[y\\]';
  const body = bodyOf(await render(value, "question"));
  assert.match(body, /<img [^>]*alt="&#92;\(x\^2&#92;\) &amp; &#92;&#92;&#91;2mm\]"/);
  assert.equal(body.match(/class="katex"/g)?.length, 1);
});

test("Auswahloptionen erhalten denselben sicheren Formel- und Medienrenderer", async () => {
  const graph = createNote({ content: content({ kind: "choice", mode: "single", options: [{ id: "a", html: "\\(x^2\\)", correct: true }, { id: "b", html: '<img class="fixed inset-0" src="bild.png" onerror="alert(1)">', correct: false }] }), deckId: "deck" });
  const options = await renderNoteChoiceOptions(graph.note, theme);
  assert.match(options[0].html, /class="katex/);
  assert.match(options[1].html, /src="bild.png"/);
  assert.doesNotMatch(options[1].html, /onerror|class/);
});

test("Die Trennlinie steht nur über Antwort oder Zusatzinfos, nie allein unter einer Auswahlfrage", async () => {
  const choice: NoteContent["interaction"] = { kind: "choice", mode: "single", options: [{ id: "a", html: "Pazifik", correct: true }, { id: "b", html: "Atlantik", correct: false }] };
  for (const surface of ["review", "preview"] as const) {
    const bare = await render(content(choice, [field("front", "prompt", "Welcher Ozean?")]), "answer", undefined, surface);
    assert.doesNotMatch(bare.srcdoc, /<hr\b/, `${surface}: ohne Inhalt darunter keine Linie`);
    if (surface === "review") assert.match(bare.srcdoc, /<body><\/body>/, "die leere Antwortseite lässt die Lernansicht ohne Antwortrahmen");
    const extra = await render(content(choice, [field("front", "prompt", "Welcher Ozean?"), field("Extra 1", "extra", "Der größte Ozean.")]), "answer", undefined, surface);
    assert.equal(extra.srcdoc.includes("answer-separator:first-child"), surface === "review", `${surface}: nur ohne die Frage darüber fällt der obere Rand weg`);
    assert.match(extra.srcdoc, /<hr class="core-card-answer-separator"\/><section class="core-note-supplement"><h3>Extra 1<\/h3>/, `${surface}: die Zusatzinfo steht unter der Linie`);
  }
  assert.doesNotMatch((await render(content(basic().interaction, [field("front", "prompt", "Frage"), field("back", "answer", "")]), "answer")).srcdoc, /<hr\b/, "eine leere Antwort trennt nichts ab");
});

test("Die Antwortseite ersetzt das Eingabefeld durch den Zeichenvergleich", async () => {
  const value = basic();
  if (value.interaction.kind !== "reveal") throw new Error("Test braucht eine Abfrage.");
  value.fields[1].html = "<b>Herz</b>";
  value.interaction.prompts[0].typeInFieldId = "back";
  const graph = createNote({ content: value, deckId: "deck" });
  const answer = (typedAnswer?: string) => renderCard({ ...graph, card: graph.cards[0], side: "answer", surface: "review", theme, typedAnswer });
  assert.match((await answer()).srcdoc, /<b>Herz<\/b>/);
  const wrong = await answer("Hertz");
  assert.doesNotMatch(wrong.srcdoc, /<b>Herz<\/b>/);
  assert.match(wrong.srcdoc, /data-correct="false"/);
  assert.match(wrong.srcdoc, /<span class="typed-wrong">t<\/span>/);
  assert.match(wrong.accessibleText, /Deine Antwort Hertz Richtig Herz/);
  const right = await answer("Herz");
  assert.match(right.srcdoc, /data-correct="true"/);
  assert.doesNotMatch(right.accessibleText, /Deine Antwort/);
  assert.match((await answer("")).accessibleText, /Keine Eingabe/);
});

test("Auswertung unterstützt Single, Multiple und vollständige Kprim-Antworten", () => {
  const options = [true, false, true, false].map((correct, index) => ({ id: String(index), html: `Aussage ${index}`, correct }));
  const judged = (...args: Parameters<typeof evaluateNoteChoice>) => evaluateNoteChoice(...args).map((option) => option.correct);
  assert.deepEqual(judged({ kind: "choice", mode: "multiple", options }, { 0: true, 2: true }), [true, true, true, true]);
  assert.deepEqual(judged({ kind: "choice", mode: "multiple", options }, { 0: true }), [true, true, false, true]);
  assert.deepEqual(judged({ kind: "choice", mode: "single", options: options.slice(0, 2) }, { 0: true }), [true, true]);
  assert.deepEqual(judged({ kind: "choice", mode: "kprim", options }, { 0: true, 1: false, 2: true, 3: false }), [true, true, true, true]);
  assert.deepEqual(evaluateNoteChoice({ kind: "choice", mode: "kprim", options }, { 0: true, 2: true }).map((option) => option.selected), [true, null, true, null]);
});

const POKEMON_FIELDS: Array<[string, NoteField["role"]]> = [["Name", "answer"], ["Nummer", "prompt"], ["Generation", "prompt"], ["Bild", "prompt"], ["Hinweis", "hint"]];
const POKEMON_NAMES = POKEMON_FIELDS.map(([name]) => name);
const POKEMON_FRONT = '<div class="meta"><span class="dex" data-generation="{{Generation}}">{{Nummer}}</span> · Generation {{Generation}}</div><div class="art">{{Bild}}</div>';
const POKEMON_CSS = ".card{font-family:Georgia}.meta{color:#555}";
const pokemon = ["Karpador", "???", "X", '<img src="pk0129.png">', ""];

function layoutSource(names: string[], front: string, back: string, options: { css?: string; kind?: number } = {}): NoteTypeSource {
  return {
    id: "vorlage", ankiNotetypeId: "1", name: "Pokémon", translator: { id: "generic", version: 3 }, kind: options.kind ?? 0, originalStockKind: 0,
    css: options.css ?? POKEMON_CSS, fields: names.map((name, ordinal) => ({ name, ordinal })),
    templates: [{ name: "Bilderkennung", ordinal: 0, front, back, targetDeckId: null }], config: {},
  };
}

type LayoutNote = {
  fields?: Array<[string, NoteField["role"]]>; interaction?: NoteContent["interaction"]; promptKey?: string; translator?: string; tags?: string[]; layoutMedia?: Record<string, string>;
};
function layoutNote(values: string[], options: LayoutNote) {
  const fields = (options.fields ?? POKEMON_FIELDS).map(([name, role], ordinal): NoteField => ({ id: `f${ordinal}`, name, role, html: values[ordinal] ?? "" }));
  const value = content(options.interaction ?? { kind: "reveal", prompts: [{ key: "anki-0", name: "Bilderkennung", instruction: "", questionFieldIds: ["f1", "f2", "f3"], answerFieldIds: ["f0"], requires: null, typeInFieldId: null }] }, fields);
  value.tags = options.tags ?? [];
  const graph = createNote({ content: value, deckId: "deck", layoutMedia: options.layoutMedia ?? { "_logo.png": "a".repeat(40) } });
  const note = { ...graph.note, noteTypeSourceId: "vorlage", translator: { id: options.translator ?? "generic", version: 3 } };
  const card = graph.cards.find((item) => item.promptKey === (options.promptKey ?? "anki-0"))!;
  return { note, card };
}

async function renderLayout(source: NoteTypeSource | null, values: string[], side: "question" | "answer", options: LayoutNote & {
  typedAnswer?: string; surface?: "review" | "preview"; mode?: NotePresentationTheme["mode"]; deckName?: string; scripts?: CardScripts;
} = {}) {
  return renderCard({ ...layoutNote(values, options), side, surface: options.surface ?? "review", theme: { ...theme, mode: options.mode ?? "light" }, typedAnswer: options.typedAnswer, noteTypeSource: source, deckName: options.deckName, scripts: options.scripts });
}

test("Originallayout setzt Zeilen aus mehreren Feldern wie das Template zusammen", async () => {
  const source = layoutSource(POKEMON_NAMES, POKEMON_FRONT, '{{FrontSide}}<hr id=answer><div class="name">{{Name}}</div>');
  const question = await renderLayout(source, pokemon, "question");
  assert.equal(question.layout, "original");
  assert.match(question.srcdoc, /<span class="dex" data-generation="X">\?\?\?<\/span> · Generation X/);
  assert.match(question.srcdoc, /<body class="card card1">/);
  assert.match(question.srcdoc, /\.meta\{color:#555\}/);
  assert.equal(question.accessibleText, "??? · Generation X");
  assert.deepEqual(question.mediaReferences, ["pk0129.png"]);
  const answer = await renderLayout(source, pokemon, "answer");
  assert.match(answer.srcdoc, /<hr id="answer" \/><div class="name">Karpador<\/div>/);
  assert.equal(answer.accessibleText, "??? · Generation X Karpador");
});

const SCRIPTED_FRONT = '<setting id="art">eins</setting>{{Nummer}} <a href="https://autor.example/hilfe">Hilfe</a><script>build("{{Name}}")</script>';
/** Renders a card whose scripts left `html`, `styles` and body attributes. */
async function renderScripted(html: string, options: { styles?: string[]; body?: Record<string, string>; side?: "question" | "answer"; errors?: string[]; front?: string; media?: string[]; css?: string; result?: null; late?: boolean; translator?: string; typedAnswer?: string } = {}) {
  const page = { html, styles: options.styles ?? [], body: options.body ?? {}, root: {}, late: options.late };
  const asked: CardScriptSides[] = [];
  const result = await renderLayout(layoutSource(POKEMON_NAMES, options.front ?? SCRIPTED_FRONT, "{{FrontSide}}<hr id=answer>{{Name}}", { css: options.css }), ["Karpador", "129", "X"], options.side ?? "question", {
    translator: options.translator, typedAnswer: options.typedAnswer,
    scripts: { media: new Set(options.media ?? ["pk0129.png", "_logo.png"]), run: async (sides) => { asked.push(sides); return options.result === null ? null : { question: page, answer: page, errors: options.errors ?? [] }; } },
  });
  return { ...result, asked, body: result.srcdoc.slice(result.srcdoc.indexOf("<body")) };
}

const VIDEO = '<iframe src="https://www.youtube.com/embed/abcdefghijk?start=5" title="Herztöne"></iframe>';
const VIDEO_LINK = /<a[^>]* href="https:\/\/www\.youtube\.com\/watch\?v=abcdefghijk&amp;t=5s"[^>]*>Video auf YouTube ansehen&#58; Herztöne<\/a>/;

test("Ein eingebettetes Video steht als Link an seiner Stelle und nie vorn, wenn es zur Antwort gehört", async () => {
  const back = "{{FrontSide}}<hr id=answer>{{Name}}";
  const side = (css: string, side: "question" | "answer", translator?: string) => renderLayout(layoutSource(POKEMON_NAMES, "<div>{{Nummer}}</div>", back, { css }), [VIDEO, "129", "X"], side, { translator });
  for (const [css, translator, layout] of [[".x{color:red}", undefined, "original"], ["", undefined, "core"], ["", "anking", "core"]] as const) {
    const [question, answer] = [await side(css, "question", translator), await side(css, "answer", translator)];
    assert.deepEqual([question.layout, answer.layout], [layout, layout]);
    assert.doesNotMatch(question.srcdoc, /youtube/i);
    assert.match(answer.srcdoc, VIDEO_LINK);
    assert.doesNotMatch(answer.srcdoc, /<iframe/);
  }
  const cloze = await renderLayout(layoutSource(POKEMON_NAMES, "{{cloze:Nummer}}", "{{cloze:Nummer}}", { css: ".x{color:red}", kind: 1 }), ["", `Ton {{c1::${VIDEO}}}`, ""], "question", { interaction: { kind: "cloze" }, promptKey: "cloze:1" });
  assert.doesNotMatch(cloze.srcdoc, /youtube/i);
});

test("Karten mit Scripts: ein Script voller angefangener Scripts hält nichts auf", async () => {
  const started = performance.now();
  assert.equal((await renderScripted("x", { front: `{{Nummer}}<script>/*${"<script ".repeat(20_000)}*/</script>` })).asked.length, 1);
  assert.ok(performance.now() - started < 2000);
});

test("Ohne laufendes Script steht ein Feld, das hinten noch einmal kommt, vorn nicht offen", async () => {
  const front = (code: string) => `<p>{{Nummer}}</p><p id="l">{{Name}}</p><script>${code}</script>`;
  const question = (code: string) => renderLayout(layoutSource(POKEMON_NAMES, front(code), "{{FrontSide}}<hr id=answer>{{Name}}", { css: "" }), ["Karpador", "129", "X"], "question", { scripts: { media: new Set(), run: async () => null } });
  for (const code of ["l.className = verdeckt", "l.style.height = 0", "l.className = 'rot'", "l.toggleAttribute('hidden', true)"]) assert.equal((await question(code)).accessibleText, "129", code);
});

test("Karten mit Scripts: ein eingebettetes Video wird erst nach den Scripts ein Link; einer mit Kartentext fragt nach", async () => {
  const front = `${VIDEO}<iframe src="https://autor.example/?q={{Nummer}}"></iframe><script>zeige()</script>{{Generation}}`;
  const { asked } = await renderScripted("x", { front });
  assert.equal(asked[0].question.match(/<iframe/g)?.length, 2);
  const { body } = await renderScripted(asked[0].question.replace(/<script>[^]*<\/script>/, ""), { front });
  assert.match(body, VIDEO_LINK);
  assert.doesNotMatch(body, /<iframe/);
  assert.match(body, /data-core-link="https:\/\/autor\.example\/\?q=129"[^>]*>Webinhalt auf autor\.example öffnen/);
});

test("Einfache Karten und Optionen verhüllen Bilder der Klasse blur, auch wenn ihr Notiztyp fehlt", async () => {
  const image = '<img class="blur" src="wunde.png" style="filter:none !important"/>';
  const fields: NoteContent["fields"] = [{ id: "f0", name: "Frage", role: "prompt", html: `Diagnose?${image}` }, { id: "f1", name: "Antwort", role: "answer", html: `Ulkus${image}` }];
  const blurring = (css: string) => layoutSource(["Frage", "Antwort"], "{{Frage}}", "{{Antwort}}", { css });
  const basic = createNote({ content: content({ kind: "reveal", prompts: [{ key: "forward", name: "Karte 1", instruction: "", questionFieldIds: ["f0"], answerFieldIds: ["f1"], requires: null, typeInFieldId: null }] }, fields), deckId: "deck" });
  const imported = { ...basic.note, noteTypeSourceId: "vorlage", translator: { id: "anki-basic", version: 2 } };
  assert.equal(noteMayBlur(imported), true);
  assert.equal(noteMayBlur(createBasicNote("deck", "blur <b>Bild</b>", "<img src=\"a.png\">").note), false);
  for (const surface of ["review", "preview", "management"] as const) for (const side of ["question", "answer"] as const) {
    const show = async (source: ReturnType<typeof blurring> | null, note: typeof basic.note = imported) => (await renderCard({ note, card: basic.cards[0], side, surface, theme, noteTypeSource: source })).srcdoc;
    const known = await show(blurring("img.blur{filter:blur(22px)}img.blur:hover{filter:none!important}"));
    assert.match(known, /<style>[^]*@layer core-veil\{img\[data-core-veil\]\{filter:blur\(22px\)!important/);
    assert.doesNotMatch(known, /style="[^"]*!/);
    const pictures = (srcdoc: string, veiled: boolean) => (srcdoc.match(/<img\b[^>]*>/g) ?? []).filter((tag) => tag.includes("data-core-veil") === veiled).length;
    assert.ok(pictures(known, true) > 0);
    assert.equal(pictures(known, false), 0);
    assert.match(await show(null), /img\[data-core-veil\]\{filter:blur\(20px\)!important/);
    assert.doesNotMatch(await show(blurring(".blur{color:gray}")), /data-core-veil/);
    assert.doesNotMatch(await show(null, basic.note), /data-core-veil/);
  }

  const { note } = createNote({ content: content({ kind: "choice", mode: "single", options: [{ id: "a", html: `Befund ${image}`, correct: true }, { id: "b", html: "Keiner", correct: false }] }), deckId: "deck" });
  const choice = { ...note, noteTypeSourceId: "vorlage", translator: { id: "multiple-choice-for-anki", version: 3 } };
  const [veiled, plain] = await renderNoteChoiceOptions(choice, theme, blurring("img.blur{filter:blur(22px)}"));
  assert.match(veiled.html, /<img data-core-veil="" style="filter:blur\(22px\);[^"]*"/);
  assert.equal(hasVeiledOption(veiled.html), true);
  assert.equal(hasVeiledOption(plain.html), false);
  assert.doesNotMatch(unveilOptionPictures(veiled.html), /data-core-veil|blur\(/);
  assert.equal(hasVeiledOption((await renderNoteChoiceOptions(choice, theme))[0].html), true);
  assert.equal(hasVeiledOption((await renderNoteChoiceOptions(note, theme))[0].html), false);
});

test("Bilder der Klasse blur bleiben verhüllt, wenn die Vorlage sie so meint, in jeder Darstellung", async () => {
  const image = '<img src="pk0129.png" class="blur">';
  const veiled = /<img [^>]*class="blur[^"]*"[^>]* data-core-veil="" role="button" tabindex="0" aria-label="Unscharfes Bild zeigen">/;
  const render = (css: string, translator?: string) => renderLayout(layoutSource(POKEMON_NAMES, "{{Nummer}}{{Generation}}", "{{FrontSide}}", { css }), ["", "129", image], "question", { translator });
  const css = ".nightMode .blur{color:red} img.blur, .y { filter: blur(15px); }";
  for (const result of [await render(css), await render(css, "anking"), await renderScripted(image.replace('blur"', 'blur tappable" data-core-target="0"'), { css })]) {
    assert.match(result.srcdoc, veiled);
    assert.match(result.srcdoc, /img\[data-core-veil\]\{filter:blur\(15px\)!important/);
    assert.doesNotMatch(result.srcdoc, /data-core-target/);
  }
  assert.equal((await render(css, "anking")).layout, "core");
  // Pictures of the template itself, also where its script does not run.
  const own = await renderLayout(layoutSource(POKEMON_NAMES, `{{Nummer}}${image}<img src="_logo.png"><script>x.offsetWidth</script>`, "{{FrontSide}}", { css }), ["", "129", ""], "question");
  assert.match(own.srcdoc, veiled);
  assert.match(own.srcdoc, /<img class="core-template-image" src="_logo\.png"/);
  for (const other of [".blur{color:gray}", ".blur{filter:blur(0px)}", ".blur:hover{filter:blur(3px)}", ".bild .blur{filter:blur(3px)}", "@media print{.blur{filter:blur(3px)}}", ".blurred{filter:blur(3px)}"]) assert.doesNotMatch((await render(other)).srcdoc, /data-core-veil/, other);
});

test("Zusätze tragen die Überschrift des Autors, nicht doppelt und nicht über leeren Feldern", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"], ["Eigene Notizen 2", "extra"], ["Bild", "extra"], ["AMBOSS-Link", "source"], ["Quelle", "extra"], ["Datum", "extra"]];
  const back = `{{cloze:Text}}{{#Eigene Notizen 2}}<div class="eigene"><b>Meine Notiz:</b> {{Eigene Notizen 2}}</div>{{/Eigene Notizen 2}}
    {{#Bild}}<button onclick="f()"><img src="_b.svg"> Abbildung</button><div style="display:none">{{Bild}}</div>{{/Bild}}<a href="{{text:AMBOSS-Link}}"><button>AMBOSS</button></a>
    <h3>Herkunft</h3><div>{{Quelle}}</div><button>Anzeigen</button><div hidden>{{Datum}}</div>`;
  const render = async (values: string[]) => (await renderLayout(layoutSource(fields.map(([name]) => name), "{{cloze:Text}}", back, { kind: 1 }), values, "answer", { fields, translator: "anking", interaction: { kind: "cloze" }, promptKey: "cloze:1" })).srcdoc;
  const full = await render(["Das {{c1::Herz}}", "pumpt", "Skizze", "https://amboss.example/x", "Herkunft: Lehrbuch", "2026"]);
  assert.deepEqual([...full.matchAll(/<h3>([^<]*)<\/h3>/g)].map((match) => match[1]), ["Meine Notiz", "Abbildung", "Datum"]);
  assert.match(full, />AMBOSS<svg/);
  assert.doesNotMatch(full, /Eigene Notizen 2|AMBOSS-Link/);
  assert.doesNotMatch(await render(["Das {{c1::Herz}}", "", "<br>", "", "", ""]), /<h3>/);
});

test("Karten mit Scripts: das Ergebnis der Scripts erscheint im Originallayout, ohne eines bleibt der Weg ohne Scripts", async () => {
  const shown = await renderScripted('<div id="ziel">129 <button data-core-target="0">Prüfen</button></div>', { styles: [".ziel{color:red}"], body: { class: "card card1 fertig" } });
  assert.deepEqual([shown.layout, shown.scripted], ["original", true]);
  assert.match(shown.body, /<body class="card card1 fertig">[\s\S]*<button data-core-target="0"[^>]*>Prüfen<\/button>/);
  assert.match(shown.srcdoc, /\.ziel\{color:red\}/);
  assert.match(shown.asked[0].question, /<setting id="art">eins<\/setting>129/);
  for (const result of [await renderScripted("", { result: null }), await renderScripted("  "), await renderScripted("x", { translator: "multiple-choice-for-anki" })]) {
    assert.deepEqual([result.layout, result.scripted], ["core", undefined]);
  }
  assert.equal((await renderScripted("x", { front: "{{Nummer}}" })).asked.length, 0, "ohne Script läuft nichts");
});

test("Karten mit Scripts: das Script bekommt die Seite wie in Anki; eine getippte Lücke steht als Lücke da", async () => {
  const asked: CardScriptSides[] = [];
  const scripts: CardScripts = { media: new Set(), run: async (sides) => { asked.push(sides); return null; } };
  const run = "<script>build()</script>";
  await renderLayout(layoutSource(["Text"], `{{type:cloze:Text}}|{{Tags}}${run}`, "{{cloze:Text}} {{type:cloze:Text}}", { kind: 1 }), ["Das {{c1::Herz}} pumpt"], "question", {
    fields: [["Text", "prompt"]], interaction: { kind: "cloze" }, promptKey: "cloze:1", tags: ["b", "C", "a"], scripts,
  });
  assert.match(asked[0].question, /Das <span class="cloze" data-cloze="Herz" data-ordinal="1">\[\.\.\.\]<\/span> pumpt\|a b C/);
  assert.match(asked[0].answer, /Das <span class="cloze" data-ordinal="1">Herz<\/span> pumpt <code id=typeans>Herz<\/code>/);
  await renderLayout(layoutSource(["Text"], `{{cloze:Text}}${run}`, "", { kind: 1 }), ["{{c1::Salz}}: \\({{c1::a::b}}+c\\)"], "question", { fields: [["Text", "prompt"]], interaction: { kind: "cloze" }, promptKey: "cloze:1", scripts });
  assert.match(asked.at(-1)!.question, /\[\.\.\.\]<\/span>: \\\(\[b\]\+c\\\)/);
  assert.equal(sanitizeStyledNoteHtml('<div id="wert" data-custom="2" style="display:none">x</div>'), '<div id="wert" data-custom="2" style="display:none">x</div>');
});

test("Karten mit Scripts: ein Link, in den die Vorlage Kartentext setzt, wartet auf eine Rückfrage", async () => {
  const front = '<a href="https://autor.example/fest?a=1&amp;b=2">fest</a><a href="https://autor.example/?q={{Name}}">Suche</a><a href="{{Nummer}}">Adresse</a><script>los()</script>';
  const { body } = await renderScripted('<a href="https://autor.example/fest?a=1&amp;b=2">fest</a><a href="https://autor.example/?q=Karpador">Suche</a><a href="129">Adresse</a><a data-core-link="https://evil.example/">x</a>', { front });
  assert.match(body, /<a href="https:\/\/autor\.example\/fest\?a=1&amp;b=2"[^>]*>fest<\/a>/);
  assert.match(body, /<a data-core-link="https:\/\/autor\.example\/\?q=Karpador" role="link" tabindex="0"[^>]*>Suche<\/a>/);
  assert.match(body, /<a href="129"/);
  assert.doesNotMatch(body, /evil/);
  // A tag that the back leaves open must not run on into the fields and make their text part of a harmless address.
  const seam = "<a href='https://autor.example/?q={{Name}}{{Nummer}}'>mehr</a><!-- {{Name}} href=https://autor.example/?q=";
  assert.match((await renderScripted('<a href="https://autor.example/?q=Karpador129">mehr</a>', { front: `<script>los()</script>${seam}` })).body, /<a data-core-link=/);
  // What is opened is what was compared, however often a script escapes it.
  const twice = (await renderScripted('<a href="https://autor.example/fest&#38;#8197;">fest</a>', { front: '<a href="https://autor.example/fest">fest</a><script>los()</script>' })).body;
  assert.doesNotMatch(twice, /8197|\u2005/);
});

test("Karten mit Scripts: was die Vorlage erst später einblendet, meldet ein Hinweis", async () => {
  const shown = await renderScripted("<p>129</p>");
  assert.deepEqual([shown.diagnostics, (await renderScripted("<p>129</p>", { late: true })).diagnostics.map(({ code }) => code)], [[], ["script-late"]]);
});

test("Karten mit Scripts: Töne kommen aus dem Paket, und eine bösartige Ausgabe hält die App nicht auf", async () => {
  const missing = await renderScripted("[sound:fehlt.mp3] [sound:fremd.mp3]", { front: `[sound:fehlt.mp3]${SCRIPTED_FRONT}` });
  assert.match(missing.body, /src="fehlt\.mp3"/);
  assert.doesNotMatch(missing.body, /fremd/);
  const picture = await renderScripted('<img src="fehlt.png"><img src="gebaut.png">', { front: `<img src="fehlt.png">${SCRIPTED_FRONT}` });
  assert.match(picture.body, /<img src="fehlt\.png" \/><img \/>/);
  const { body } = await renderScripted("[sound:ton.mp3] [sound:https://evil.example/129] [sound:https://evil.example/[sound:y]129]", { media: ["ton.mp3"] });
  assert.match(body, /src="ton\.mp3"/);
  assert.doesNotMatch(body, /src="[^"]*evil/);
  assert.deepEqual((await renderScripted("x", { body: { "x><b> onload": "alert(1)", 'y><b> background': "https://evil.example", 'z><b> style': "background:url(https://evil.example)", class: "gut" } })).body.match(/<body[^>]*>/)![0], '<body class="card card1 gut">');
  for (const part of ["<!--a>", "<!-->", "title ", "<a ", "<!--", "<", "[sound:", "\\(", "\\(x\\)", "\\[", "[latex]", "[$]", "<math>", "<annotation>", "<audio>", '<code id="typeans">', "&", "&#", " ", "<eigen>", "<b style='", '<a href="', "fill:url(", "url(", "url('", "\\"]) {
    const started = performance.now();
    await renderScripted(part.repeat(1_000_000 / part.length));
    await renderScripted(`<p ${part.repeat(1_000_000 / part.length)}>x</p>`);
    await renderScripted(`\\(${part.repeat(200_000 / part.length)}\\)`);
    await renderScripted(`<b style="${part.repeat(1_000_000 / part.length).replaceAll('"', "&quot;")}">x</b>`);
    assert.ok(performance.now() - started < 5_000, `${part}: ${Math.round(performance.now() - started)} ms`);
  }
  for (const part of ["url(", "url( ", 'url("', "url('x' ", " src='", ' src="x', "[a=", "[a=x ", "@import ", "/*", "a{b:url(", "a[b=c]{", "\\", "}", '"']) for (const styles of [part.repeat(1_000_000 / part.length), `${part.repeat(1_000_000 / part.length)}{}`, `url(a${part.repeat(1_000_000 / part.length)}`]) {
    const started = performance.now();
    resolvePresentationMedia((await renderScripted("<eigen>x</eigen>", { styles: [styles] })).srcdoc, { "x.png": "blob:x" });
    assert.ok(performance.now() - started < 5_000, `Gestaltung ${part}: ${Math.round(performance.now() - started)} ms`);
  }
  const typed = await renderScripted('<p>129</p><code id="typeans">Herz</code>'.repeat(2), { typedAnswer: "Herz" });
  assert.equal(typed.body.match(/class="core-typed-comparison"/g)?.length, 2, "jedes Feld bekommt seinen Vergleich");
});

test("Karten mit Scripts: kein erzeugtes Script, Ereignis oder eingebettetes Dokument gelangt in den Rahmen", async () => {
  for (const attack of [
    "<script>alert(1)</script>", "<scr<script></script>ipt>alert(1)</script>", '<img src="pk0129.png" onerror="alert(1)">', "<svg onload=alert(1)><script>alert(1)</script></svg>",
    '<svg><animate attributeName="href" values="javascript:alert(1)"/><set attributeName="onload" to="alert(1)"/></svg>', '<svg><foreignObject><iframe srcdoc="<script>alert(1)</script>"></iframe></foreignObject></svg>',
    '<iframe src="javascript:alert(1)"></iframe>', '<object data="data:text/html,<script>alert(1)</script>"></object>', '<embed src="x.swf">', '<math><mtext></mtext><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
    '<details open ontoggle="alert(1)">x</details>', '<button formaction="javascript:alert(1)">x</button>', '<form action="https://evil.example"><input name="a"></form>', '<a href="javascript:alert(1)">x</a>',
    '<base href="https://evil.example/">', '<meta http-equiv="refresh" content="0;url=https://evil.example/">', '<link rel="stylesheet" href="https://evil.example/a.css">', '<template><script>alert(1)</script></template>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>', '<x-eigen onclick="alert(1)" is="x">x</x-eigen>', '</div></body><script>alert(1)</script>', '<plaintext><script>alert(1)</script>',
  ]) {
    const { body } = await renderScripted(`129 ${attack}`, { body: { class: "card", onload: "alert(1)", 'data-x"><script>alert(1)</script>': "1" }, media: ["pk0129.png", "x"] });
    // Text in a harmless attribute stays text; only addresses count there.
    const tags = body.match(/<[^>]*>/g)!.join("").replace(/\s(?!href|src|action|formaction)([\w-]+)="[^"]*"/g, " $1");
    assert.doesNotMatch(tags, /<script|<iframe|<object|<embed|<form|<base|<meta|<link|<animate|<set\b|<foreignobject|<template|<noscript|<plaintext|\son\w+|javascript:|formaction|srcdoc=|evil\.example/i, attack);
  }
});

test("Karten mit Scripts: erzeugte Adressen führen nur zu Dateien des Pakets, Verweise nur dorthin, wohin der Autor sie schrieb", async () => {
  const carried = "https://evil.example/?frage=129";
  const { body, srcdoc, mediaReferences } = await renderScripted([
    `129<img src="${carried}" srcset="${carried} 2x">`, `<img src="//evil.example/129">`, `<img src="\\\\evil.example/129">`, `<video poster="${carried}" src="${carried}"></video>`, `<audio src="${carried}"></audio>`,
    `<a href="${carried}">x</a><a href="https://autor.example/hilfe?129">x</a><a id="gut" href="https://autor.example/hilfe">x</a>`, `<div style="background:url(${carried})">x</div>`,
    `<svg><image href="${carried}"/><use href="${carried}#a"/><path fill="url(${carried})" d="M0 0"/></svg>`, '<img id="bild" src="PK0129.png?a=1">', '<img src="fremd.png">',
  ].join(""), {
    styles: [`.a{background:url(${carried})}.b{background:url("//evil.example/129")}@import "${carried}";@import url(${carried});.c{background:url(_logo.png)}</style><script>alert(1)</script>`],
  });
  assert.doesNotMatch(srcdoc, /evil\.example|fremd\.png|hilfe\?129|<\/style>(?!<\/head>)/);
  assert.match(body, /<a[^>]* id="gut" href="https:\/\/autor\.example\/hilfe"/);
  assert.match(body, /<img id="bild" src="pk0129\.png" \/>/);
  assert.deepEqual(mediaReferences, ["_logo.png", "pk0129.png"]);
  assert.match(srcdoc, /default-src 'none'/);
});

test("Karten mit Scripts: eigene Elemente und Attribute des Autors behalten ihre Regeln unter harmlosen Namen", async () => {
  const { srcdoc, body } = await renderScripted('<setting id="art">eins</setting><div theme="dunkel" data-theme="x">129</div>', { css: 'setting, div > setting:hover{display:none}#setting{color:red}[theme="dunkel"] p{color:blue}[data-theme]{top:0}' });
  assert.match(body, /<x-setting id="art">eins<\/x-setting><div data-x-theme="dunkel" data-theme="x">129<\/div>/);
  assert.match(srcdoc, /x-setting, div > x-setting:hover\{display:none\}#setting\{color:red\}:is\(\[theme="dunkel"\],\[data-x-theme="dunkel"\]\) p\{color:blue\}\[data-theme\]\{top:0\}/);
});

test("Karten mit Scripts: Formeln und Töne entstehen nur aus Text, versteckter Text bleibt versteckt", async () => {
  const { body } = await renderScripted('129<div hidden>Karpador</div><span class="cloze" data-cloze="\\(x^2\\) [sound:geheim.mp3]">[...]</span>');
  assert.match(body, /<div hidden[^>]*>Karpador<\/div>/);
  assert.doesNotMatch(body, /class="katex|<audio/);
});

test("Originallayout setzt Felder in Attributen als Text ein und entfernt Nachladen und Schadcode aus Template und CSS", async () => {
  const front = '<div class="x" title="{{Nummer}}">{{Generation}}</div><iframe src="https://evil.example/f"></iframe><object data="x"></object><form action="https://evil.example"><input></form><img src="https://evil.example/p.png">';
  const css = '.x{color:red}@import url("https://evil.example/a.css");.y{background:url(https://evil.example/p.png)}.z{background:url("lokal.png")}</style><img src=x>';
  const result = await renderLayout(layoutSource(POKEMON_NAMES, front, front, { css }), ["", 'a"><b>b</b>', "X"], "question");
  assert.equal(result.layout, "original");
  assert.match(result.srcdoc, /title="a&quot;&gt;b"/);
  assert.doesNotMatch(result.srcdoc.replace('<a href="https://evil.example/f" ', "<a "), /https?:\/\/evil\.example|<iframe|<object|<form|<input/);
  assert.doesNotMatch(result.srcdoc, /<\/style><img/);
  assert.deepEqual(result.mediaReferences, ["lokal.png"]);
});

test("Ein @import mit Semikolon in der Adresse oder in einem Kommentar nimmt keine Regel des Stapels mit", async () => {
  const css = "/* @import früher */.a{color:red}@import url('https://evil.example/css2?family=X:wght@400;700&display=swap');\n@import \"https://evil.example/b;c\" screen;@import url(https://evil.example/d;e);.x{color:blue}";
  const result = await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT, { css }), pokemon, "question");
  assert.match(result.srcdoc, /\.a\{color:red\}\s*\.x\{color:blue\}/);
  for (const rest of ['@import url("a.css") /* Google\'s; font */;.b{color:red}.c{font-family:"X"}', "@import 'a.css;\n.a{font-family:'X'}.b{color:red}.c{color:red}", ".a::after{content:'/*'}.b{color:red}/* x */.c{color:red}"]) {
    const { srcdoc } = await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT, { css: rest }), pokemon, "question");
    assert.match(srcdoc, /\.b\{color:red\}.*\.c\{/, rest);
    assert.doesNotMatch(srcdoc, /@import/);
  }
});

test("Ohne eigenes Design, mit Script oder Button und außerhalb des generischen Übersetzers bleibt das CoRe-Design", async () => {
  const layouts = await Promise.all([
    renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT, { css: ".card { font-family: arial; color: black }\n.nightMode .card { color: white }" }), pokemon, "question"),
    renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT, { css: ".card{font-family:arial}\n.mobile .card img{max-width:100%}\n.cloze,.nightMode .cloze{color:blue}\n@media (max-width:420px){hr#answer{margin:.5em}}" }), pokemon, "question"),
    renderLayout(layoutSource(POKEMON_NAMES, `${POKEMON_FRONT}<script>fill()</script>`, POKEMON_FRONT), pokemon, "question"),
    renderLayout(layoutSource(POKEMON_NAMES, `${POKEMON_FRONT}<button onclick="show()">Mehr</button>`, POKEMON_FRONT), pokemon, "question"),
    renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT), pokemon, "question", { translator: "anki-basic" }),
    renderLayout(null, pokemon, "question"),
  ]);
  assert.deepEqual(layouts.map((result) => result.layout), ["core", "core", "core", "core", "core", "core"]);
});

test("Eine leere Vorderseite fällt mit Hinweis auf das CoRe-Design zurück", async () => {
  const result = await renderLayout(layoutSource(POKEMON_NAMES, '<div class="ziel">{{#Hinweis}}{{Hinweis}}{{/Hinweis}}</div>', ""), pokemon, "question");
  assert.equal(result.layout, "core");
  assert.deepEqual(result.diagnostics.map((item) => item.message), ["Das ursprüngliche Anki-Layout lässt sich nicht anzeigen."]);
  assert.match(result.accessibleText, /\?\?\? X/);
});

test("Die Antwort im Originallayout zeigt die Frage: auch über einen Add-on-Filter vor FrontSide und wenn die Rückseite sie weglässt", async () => {
  const answer = async (back: string, front = '<p class="f">{{Nummer}}</p>') => {
    const { srcdoc } = await renderLayout(layoutSource(POKEMON_NAMES, front, back), pokemon, "answer");
    return srcdoc.slice(srcdoc.indexOf("<body"));
  };
  const question = /<p data-core-asked="" class="f">\?\?\?<\/p>/g;
  const filtered = await answer("{{edit::FrontSide}}<hr id=answer>{{edit::Name}}");
  assert.equal(filtered.match(question)?.length, 1);
  assert.match(filtered, /<hr id="answer" ?\/?>Karpador/);
  const bare = await answer('<div class="name">{{Name}}</div>');
  assert.match(bare, /<p data-core-asked="" class="f">\?\?\?<\/p><hr id="answer" ?\/?><div class="name">Karpador<\/div>/);
  const ownMarker = await answer("<hr id=answer>{{Name}}");
  assert.equal(ownMarker.match(/id="?answer/g)?.length, 1);
  assert.equal(ownMarker.match(question)?.length, 1);
  assert.doesNotMatch(await answer("<b>{{Nummer}}</b>: {{Name}}"), /<p\b[^>]*class="f"/, "eine Rückseite, die die Frage selbst zeigt, bleibt unverändert");
  assert.doesNotMatch(await answer("{{Name}}", "{{FrontSide}}{{Nummer}}"), /undefined/);
});

test("Originallayout folgt Ankis Bedingungen, Filtern und Sonderfeldern", async () => {
  const front = '{{#Generation}}<p class="g">{{text:Generation}}</p>{{/Generation}}{{^Nummer}}<p>ohne Nummer</p>{{/Nummer}}{{#Nummer}}<p>mit Nummer</p>{{/Nummer}}'
    + '{{hint:Hinweis}}<div class="s">{{Tags}}|{{Card}}|{{Type}}|{{Deck}}|{{Subdeck}}</div>{{type:Name}}{{tts de_DE:Name}}';
  const source = layoutSource(POKEMON_NAMES, front, "{{FrontSide}}<hr id=answer>{{type:Name}}");
  const typeIn: NoteContent["interaction"] = { kind: "reveal", prompts: [{ key: "anki-0", name: "Bilderkennung", instruction: "", questionFieldIds: ["f2"], answerFieldIds: ["f0"], requires: null, typeInFieldId: "f0" }] };
  const values = ["Karpador", "", "<b>X</b>", "", "Wasser"];
  const question = await renderLayout(source, values, "question", { interaction: typeIn, tags: ["pokemon"], deckName: "Pokémon::Gen I" });
  assert.match(question.srcdoc, /<p class="g">X<\/p><p>ohne Nummer<\/p><details><summary>Hinweis<\/summary>Wasser<\/details>/);
  assert.match(question.srcdoc, /<div class="s">pokemon\|Bilderkennung\|Pokémon\|Pokémon::Gen I\|Gen I<\/div>/);
  assert.doesNotMatch(question.accessibleText, /Karpador|mit Nummer/);
  assert.deepEqual([...question.interactions].sort(), ["hint", "typed-answer"]);
  const answer = await renderLayout(source, values, "answer", { interaction: typeIn, typedAnswer: "Karpadr" });
  assert.match(answer.srcdoc, /<div class="core-typed-comparison" data-correct="false">/);
  assert.match(answer.srcdoc, /\.core-typed-comparison\{/);
});

test("Lücken im Originallayout: die Gestaltung des Autors behält Ankis Klasse cloze, ohne eine gilt die von CoRe", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"], ["Extra", "extra"]];
  const styled = (css?: string) => layoutSource(["Text", "Extra"], '<div class="c">{{cloze:Text}}</div>', '<div class="c">{{cloze:Text}}</div><div class="e">{{Extra}}</div>', { kind: 1, css });
  const source = styled(".meta{color:#555}.cloze{font-weight:bold;color:#c0392b}");
  const values = ["{{c1::Paris}} liegt an der {{c2::Seine}}.", "Hauptstadt"];
  const question = await renderLayout(source, values, "question", { fields, interaction: { kind: "cloze" }, promptKey: "cloze:1" });
  assert.match(question.srcdoc, /<div class="c"><span class="cloze">\[…\]<\/span> liegt an der Seine\.<\/div>/);
  assert.match(question.srcdoc, /<body class="card card1">/);
  const answer = await renderLayout(source, values, "answer", { fields, interaction: { kind: "cloze" }, promptKey: "cloze:2" });
  assert.match(answer.srcdoc, /Paris liegt an der <span class="cloze">Seine<\/span>\./);
  assert.match(answer.srcdoc, /<body class="card card2">/);
  // Anki's own bold blue, which every new note type starts with, is no choice of the author's.
  for (const css of [undefined, ".meta{color:#555}.cloze { font-weight: bold; color: blue; }.nightMode .cloze{color:lightblue}"]) {
    const [asked, solved] = [await renderLayout(styled(css), values, "question", { fields, interaction: { kind: "cloze" }, promptKey: "cloze:1" }), await renderLayout(styled(css), values, "answer", { fields, interaction: { kind: "cloze" }, promptKey: "cloze:2" })];
    assert.match(asked.srcdoc, /<div class="c"><mark class="core-active-cloze core-cloze-asked core-cloze-empty"><span class="core-cloze-edge">\[<\/span>…<span class="core-cloze-edge">\]<\/span><\/mark> liegt an der Seine\.<\/div>/);
    assert.equal(asked.accessibleText, "[…] liegt an der Seine.");
    assert.doesNotMatch(asked.srcdoc, /Paris/);
    assert.match(solved.srcdoc, /Paris liegt an der <mark class="core-active-cloze">Seine<\/mark>\./);
  }
});

test("Lücken: gefragt in Blau, gelöst in Grün, auch in Formeln, und die Lücke verrät die Länge der Lösung nicht", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", "{{c1::Rom}} und {{c1::Konstantinopel}}, \\(a = {{c1::b}}\\)")]);
  const [asked, solved] = [await render(value, "question"), await render(value, "answer")];
  const body = asked.srcdoc.slice(asked.srcdoc.indexOf("<body"));
  assert.equal(body.match(/<mark class="core-active-cloze core-cloze-asked core-cloze-empty">/g)?.length, 2);
  assert.doesNotMatch(body, /Rom|Konstantinopel/);
  assert.match(body, /background-color:#dcebf3/);
  assert.doesNotMatch(body, /core-cloze-solved|#f5e8f4/);
  assert.match(solved.srcdoc.slice(solved.srcdoc.indexOf("<body")), /background-color:#f5e8f4/);
  assert.doesNotMatch(solved.srcdoc, /<mark class="[^"]*core-cloze-asked/);
});

test("Originallayout wie in Anki: {{cloze:Extra}} nur mit eigener Lücke, {{#cN}} je Karte, &nbsp; nicht leer, [sound:] ohne Furigana", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"], ["Extra", "extra"], ["Notiz", "extra"]];
  const front = '<div class="c">{{cloze:Text}}</div><div class="x">{{cloze:Extra}}</div>{{#c2}}<p>zweite Karte</p>{{/c2}}{{#Notiz}}<p class="n">Notiz</p>{{/Notiz}}<div class="f">{{furigana:Extra}}</div>';
  const source = layoutSource(["Text", "Extra", "Notiz"], front, "{{FrontSide}}", { kind: 1 });
  const values = ["{{c1::Paris}} und {{c2::Rom}}", "{{c2::Tiber}} 川[かわ][sound:fluss.mp3]", "&nbsp;"];
  const first = await renderLayout(source, values, "question", { fields, interaction: { kind: "cloze" }, promptKey: "cloze:1" });
  assert.match(first.srcdoc, /<div class="x"><\/div>/);
  assert.doesNotMatch(first.srcdoc, /zweite Karte/);
  assert.match(first.srcdoc, /<p class="n">Notiz<\/p>/);
  assert.match(first.srcdoc, /<ruby>川<rt>かわ<\/rt><\/ruby><audio controls preload="none" src="fluss\.mp3"><\/audio>/);
  const second = await renderLayout(source, values, "question", { fields, interaction: { kind: "cloze" }, promptKey: "cloze:2" });
  assert.match(second.srcdoc, /<div class="x"><mark class="core-active-cloze core-cloze-asked core-cloze-empty"><span class="core-cloze-edge">\[<\/span>…<span class="core-cloze-edge">\]<\/span><\/mark>/);
  assert.match(second.srcdoc, /<p>zweite Karte<\/p>/);
  const basic: NoteContent["interaction"] = { kind: "reveal", prompts: [{ key: "anki-0", name: "Karte 1", instruction: "", questionFieldIds: ["f0"], answerFieldIds: ["f1"], requires: null, typeInFieldId: null }] };
  const basicCloze = await renderLayout(layoutSource(["Text", "Ort"], '<div class="c">{{cloze:Text}}</div>', "{{FrontSide}}<hr id=answer>{{Ort}}"), ["{{c1::Paris}} liegt an der Seine.", "Frankreich"], "question", { fields: [["Text", "prompt"], ["Ort", "answer"]], interaction: basic, promptKey: "anki-0" });
  assert.match(basicCloze.srcdoc, /<div class="c"><mark class="core-active-cloze core-cloze-asked core-cloze-empty"><span class="core-cloze-edge">\[<\/span>…<span class="core-cloze-edge">\]<\/span><\/mark> liegt an der Seine\.<\/div>/, "ein normaler Notiztyp nutzt die Vorlagennummer");
});

test("Das Originallayout steht in Ankis Kartenrahmen mit dessen Rand und CoRes Grundschrift und behält das Gerüst der Vorlage", async () => {
  const source = layoutSource(["Karte", "Name"], '<main class="front ort">{{Name}}{{Karte}}</main>', "{{Name}}", { css: ".card{display:flex} .front.ort .ziel{display:none}" });
  const question = await renderLayout(source, ['<svg viewBox="0 0 9 9"><path class="ziel" d="M0 0L9 9"/></svg>', "Merton"], "question", { fields: [["Karte", "prompt"], ["Name", "prompt"]], interaction: asks(["f0", "f1"], []) });
  assert.equal(question.layout, "original");
  assert.match(question.srcdoc, /<body class="card card1"><div id="qa"><main class="front ort">Merton<svg viewbox="0 0 9 9"><path class="ziel"/);
  assert.match(question.srcdoc, /html\{font-size:93\.75%\}.*body\{margin:20px;.*body\{font-family:"Manrope Variable"[^}]*;font-size:20px;line-height:1\.5\}/);
});

test("Mehrzeilige und berechnete Schriftgrößen einer Vorlage erreichen die Karte unverändert", async () => {
  const source = layoutSource(["Karte"], '<p class="text">{{Karte}}</p>', "{{FrontSide}}", { css: ".text {font-size:clamp(14px,\n 2vw, 22px)}" });
  const question = await renderLayout(source, ["Merton"], "question", { fields: [["Karte", "prompt"]], interaction: asks(["f0"], []) });
  assert.equal(question.layout, "original");
  assert.match(question.srcdoc, /\.text ?\{font-size:\s*clamp\(14px,\s*2vw,\s*22px\)\}/);
});

test("Im Dark Mode trägt das Originallayout Ankis Nachtklassen und Kartenfarben, die nur gezielte Nachtregeln des Stapels ändern", async () => {
  const plain = await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT), pokemon, "question", { mode: "dark" });
  assert.match(plain.srcdoc, /<html class="nightMode night_mode">/);
  assert.match(plain.srcdoc, /<body class="card card1 nightMode night_mode">/);
  // Like Anki's own rule: stronger than `.card`, weaker than a later `.card.nightMode`.
  const dark = "body.nightMode{background-color:#2c2c2c;color:#fcfcfc}";
  assert.ok(plain.srcdoc.includes(dark));
  const own = await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT, { css: `${POKEMON_CSS}.nightMode .card{color:#eee}` }), pokemon, "question", { mode: "dark" });
  assert.ok(own.srcdoc.indexOf(dark) >= 0 && own.srcdoc.indexOf(dark) < own.srcdoc.indexOf(".nightMode .card{color:#eee}"));
  assert.equal(own.darkens, true);
  const surfaces = await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT, { css: `${POKEMON_CSS}.nightMode .card{background:#222}` }), pokemon, "question", { mode: "dark" });
  assert.equal(surfaces.darkens, undefined);
  assert.equal((await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, POKEMON_FRONT), pokemon, "question")).darkens, undefined);
});

test("Im CoRe-Design spielt kein Ton und kein Video von selbst; ein Originallayout meldet seine Medien", async () => {
  const media = '[sound:ton.mp3]<audio src="a.mp3" autoplay controls></audio><video src="v.mp4" autoplay muted loop></video>';
  const core = await render(content({ kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "", questionFieldIds: ["front"], answerFieldIds: ["back"], requires: null, typeInFieldId: null }] }, [field("front", "prompt", media), field("back", "answer", media)]), "answer");
  assert.match(core.srcdoc, /<audio controls preload="none" src="ton.mp3">/);
  assert.match(core.srcdoc, /<video/);
  assert.doesNotMatch(core.srcdoc, /autoplay/i);
  assert.match(core.srcdoc, /script-src 'none'/);
  // The template's own markup keeps `autoplay` like in Anki; the host does not load such an answer side ahead.
  const original = await renderLayout(layoutSource(POKEMON_NAMES, POKEMON_FRONT, `{{FrontSide}}<hr id=answer><audio autoplay src="b.mp3"></audio>`), pokemon, "answer");
  assert.equal(original.layout, "original");
  assert.match(original.srcdoc, /<audio autoplay/);
  assert.ok(original.interactions.includes("audio"));
  assert.doesNotMatch(original.srcdoc, /<script/i);
});

const bodyOf = (result: { srcdoc: string }) => result.srcdoc.slice(result.srcdoc.indexOf("<body>") + 6, result.srcdoc.indexOf("</body>"));
const PLAIN_CSS = ".card{font-family:arial}";
const asks = (question: string[], answer: string[]): NoteContent["interaction"] => ({ kind: "reveal", prompts: [{ key: "anki-0", name: "Karte 1", instruction: "", questionFieldIds: question, answerFieldIds: answer, requires: null, typeInFieldId: null }] });

test("Das CoRe-Design zeigt Text, Reihenfolge, Abschnitte und Bilder der Vorlage ohne ihr Design", async () => {
  const front = '<style>.x{color:red}</style><div class="kopf">{{Subdeck}}</div><p>Welches Pokémon hat die Nummer {{Nummer}}?</p>{{#Hinweis}}<i>{{Hinweis}}</i>{{/Hinweis}}<img src="_logo.png">';
  const source = layoutSource(POKEMON_NAMES, front, '{{FrontSide}}<hr id=answer><b>Name:</b> {{Name}} (Generation {{Generation}})<br>{{Bild}}', { css: PLAIN_CSS });
  const question = await renderLayout(source, pokemon, "question", { deckName: "Pokémon::Gen I" });
  assert.equal(question.layout, "core");
  assert.equal(question.accessibleText, "Gen I Welches Pokémon hat die Nummer ????");
  assert.match(bodyOf(question), /<img class="core-template-image" src="_logo\.png" \/>/);
  assert.doesNotMatch(question.srcdoc, /color:red/);
  const answer = await renderLayout(source, pokemon, "answer");
  assert.equal(answer.accessibleText, "Name: Karpador (Generation X)", "im Review steht die Frage im eigenen Rahmen darüber");
  assert.match(bodyOf(answer), /^<hr class="core-card-answer-separator"\/><b class="core-heading core-first">Name:/);
});

test("Das CoRe-Design wiederholt am Anfang der Antwort weder Fragefelder noch deren Beschriftung", async () => {
  const answer = async (front: string, back: string) => (await renderLayout(layoutSource(POKEMON_NAMES, front, back, { css: PLAIN_CSS }), pokemon, "answer")).accessibleText;
  assert.equal(await answer("Nummer: {{Nummer}}", "<div>Nummer: {{Nummer}}</div><hr id=answer>Name: {{Name}}"), "Name: Karpador");
  assert.equal(await answer("{{Nummer}}", "{{FrontSide}}<hr id=answer>{{Name}} hat die Nummer {{Nummer}}"), "Karpador hat die Nummer ???", "ein späterer Bezug auf die Frage bleibt");
  const source = layoutSource(["Bild", "Quelle", "Diagnose"], "{{Quelle}} | <b>Blickdiagnose?</b>{{Bild}}", "{{Quelle}} | <b>Blickdiagnose?</b>{{Diagnose}}", { css: PLAIN_CSS });
  const sourced = await renderLayout(source, ["Bild 1", "IMPP", "Perthes"], "answer", { fields: [["Bild", "prompt"], ["Quelle", "source"], ["Diagnose", "answer"]], interaction: asks(["f0"], ["f2"]) });
  assert.equal(sourced.accessibleText, "Perthes Quelle IMPP", "eine vorn verborgene Quelle hält die Wiederholung nicht auf und folgt nach der Antwort");
});

test("Eine Kopfzeile aus Knöpfen hinterlässt weder Trennstriche noch Linie, und Blöcke im Satz brechen ihn nicht um", async () => {
  const header = '<div class="kopf"><div class="knopf">{{#Nummer}}<button onclick="zeige()">Tags</button>{{/Nummer}}</div> &#8203; | <div class="knopf"><strong>{{Quelle}}&#8203;</strong></div> | <button>ID</button> <a href="https://example.com/?id={{Nummer}}"><button>Errata</button></a></div><hr>';
  const css = `${PLAIN_CSS} .muskel { display: inline-block }`;
  const fields = { fields: [["Nummer", "note"], ["Quelle", "source"], ["Muskel", "prompt"], ["Ursprung", "answer"]] as Array<[string, NoteField["role"]]>, interaction: asks(["f2"], ["f3"]) };
  const source = layoutSource(["Nummer", "Quelle", "Muskel", "Ursprung"], `${header}Wo liegt der Ursprung des <div class="muskel">{{Muskel}}</div>? <div class="muskel">Tipp</div>{{Muskel}}`, `${header}{{Ursprung}}`, { css });
  const values = ["7", "Atlas", "M. sartorius", "SIAS"];
  const question = await renderLayout(source, values, "question", fields);
  assert.equal(question.accessibleText, "Wo liegt der Ursprung des M. sartorius? Tipp M. sartorius");
  assert.doesNotMatch(bodyOf(question), /<hr/);
  assert.equal((await renderLayout(source, values, "answer", fields)).accessibleText, "SIAS Quelle Atlas");
  const withheld = async (front: string) => (await renderLayout(layoutSource(["Nummer", "Quelle", "Muskel", "Ursprung"], front, "{{Ursprung}}", { css: PLAIN_CSS }), values, "question", fields)).accessibleText;
  assert.equal(await withheld("{{Quelle}} | <b>{{Muskel}}</b>"), "M. sartorius", "eine vorn verborgene Quelle nimmt ihren Strich mit");
  assert.equal(await withheld("{{Muskel}} | {{Quelle}} | Ansatz"), "M. sartorius | Ansatz", "zwischen zwei gezeigten Teilen bleibt einer");
  assert.equal(await withheld("{{Muskel}} {{Quelle}} | Ansatz"), "M. sartorius | Ansatz");
  assert.equal(await withheld("{{Muskel}} | {{Quelle}} {{Quelle}} | Ansatz"), "M. sartorius | Ansatz");
  const formula = [values[0], "", "|x| oder |y|", "• a"];
  for (const front of ["<div>{{Quelle}}</div><div>{{Muskel}}</div>", "<div>{{Muskel}}</div><div>{{Quelle}}</div>"]) {
    const own = layoutSource(["Nummer", "Quelle", "Muskel", "Ursprung"], front, "{{Ursprung}}", { css: PLAIN_CSS });
    assert.equal((await renderLayout(own, formula, "question", fields)).accessibleText, "|x| oder |y|", "Striche im Feld gehören zum Inhalt");
  }
  const bar = layoutSource(["Nummer", "Quelle", "Muskel", "Ursprung"], "<hr><span>{{Muskel}}</span> | <span>{{Nummer}}</span>", "{{Ursprung}}", { css: PLAIN_CSS });
  const kept = await renderLayout(bar, values, "question", { ...fields, fields: [["Nummer", "prompt"], ...fields.fields.slice(1)] });
  assert.equal(kept.accessibleText, "M. sartorius | 7", "ohne Knöpfe bleiben Strich und Linie des Autors");
  assert.match(bodyOf(kept), /^<hr/);
});

test("Ein Zusatz ohne sichtbaren Inhalt bekommt keine Überschrift", async () => {
  const source = layoutSource(["Frage", "Bild", "Antwort"], "{{Frage}}", "{{Antwort}}", { css: PLAIN_CSS });
  const answer = await renderLayout(source, ["Frage", "<br>&nbsp;", "Antwort"], "answer", { fields: [["Frage", "prompt"], ["Bild", "source"], ["Antwort", "answer"]], interaction: asks(["f0"], ["f2"]) });
  assert.doesNotMatch(answer.srcdoc, /<h3>Bild/);
});

test("Was vorn nur in einem Tag oder eingeklappt steht, zeigt das CoRe-Design als Antwort trotzdem", async () => {
  const answer = async (front: string, back: string) => renderLayout(layoutSource(POKEMON_NAMES, front, back, { css: PLAIN_CSS }), pokemon, "answer");
  const link = '{{Nummer}} <a href="https://example.org/{{Name}}">Suche</a>';
  assert.equal((await answer(link, "{{Name}}")).accessibleText, "Karpador");
  assert.equal((await answer(link, "{{Nummer}}<br>{{Name}}")).accessibleText, "Karpador");
  const folded = "{{Nummer}}<details><summary>Lösung</summary>{{Name}}</details>";
  assert.equal((await answer(folded, "{{Name}}")).accessibleText, "Karpador");
  const repeated = await answer("{{Nummer}}<details><summary>Mehr</summary>{{Generation}}</details>", "{{Nummer}}<details><summary>Mehr</summary>{{Generation}}</details><hr id=answer>{{Name}}");
  assert.equal(repeated.accessibleText, "Karpador");
  assert.doesNotMatch(bodyOf(repeated), /<details/, "der wiederholte Abschnitt hinterlässt keine leere Klappe");
});

test("Im Editor ergänzte Felder eines Imports erscheinen auch neben dem Aufbau seiner Vorlage", async () => {
  const added = async (role: NoteField["role"], side: "question" | "answer", interaction?: NoteContent["interaction"]) => {
    const cloze = interaction?.kind === "cloze";
    const source = cloze ? layoutSource(["Text"], "Merke: {{cloze:Text}}", "{{cloze:Text}}", { kind: 1, css: PLAIN_CSS }) : layoutSource(["Vorn", "Hinten"], "Frage: {{Vorn}}", "{{FrontSide}}<hr id=answer>{{Hinten}}", { css: PLAIN_CSS });
    const fields: NoteField[] = [
      { id: "f0", name: "Vorn", role: "prompt", html: cloze ? "Die {{c1::Sonne}} scheint" : "Hund" },
      ...(cloze ? [] : [{ id: "f1", name: "Hinten", role: "answer" as const, html: "dog" }]), { id: "field-1", name: "Eigenes", role, html: "ergänzt" },
    ];
    const graph = createNote({ content: content(interaction ?? asks(["f0"], ["f1"]), fields), deckId: "deck", translator: { id: "generic", version: 7 }, noteTypeSourceId: "vorlage" });
    return (await renderCard({ note: graph.note, card: graph.cards[0], side, surface: "review", theme, noteTypeSource: source })).accessibleText;
  };
  assert.equal(await added("hint", "question"), "Frage: Hund Eigenes ergänzt");
  assert.equal(await added("extra", "question"), "Frage: Hund");
  assert.equal(await added("extra", "answer"), "dog Eigenes ergänzt");
  assert.equal(await added("source", "answer"), "dog Eigenes ergänzt");
  assert.equal(await added("prompt", "question", { kind: "cloze" }), "Merke: Die […] scheint ergänzt");
  assert.equal(await added("prompt", "answer", { kind: "cloze" }), "Die Sonne scheint ergänzt");
});

test("Im Editor ergänzte Felder stehen im Originallayout unter der Karte, auch wenn ein Script sie aufbaut", async () => {
  const page = (html: string) => ({ html, styles: [], body: {}, root: {} });
  const scripts: CardScripts = { media: new Set(), run: async () => ({ question: page("Gebaut"), answer: page("Gebaut: dog"), errors: [] }) };
  for (const [front, text] of [["Frage: {{Vorn}}", "Frage: Hund"], ["{{Vorn}}<script>build()</script>", "Gebaut"]]) {
    const source = layoutSource(["Vorn", "Hinten"], front, "{{FrontSide}}: {{Hinten}}");
    const fields: NoteField[] = [
      { id: "f0", name: "Vorn", role: "prompt", html: "Hund" }, { id: "f1", name: "Hinten", role: "answer", html: "dog" },
      { id: "field-1", name: "Frage dazu", role: "prompt", html: "Welche Rasse?" }, { id: "field-2", name: "Tipp", role: "hint", html: "bellt" },
      { id: "field-3", name: "Zusatz", role: "extra", html: "<b onclick=\"x()\">Tier</b>" }, { id: "field-4", name: "Intern", role: "note", html: "geheim" },
    ];
    const graph = createNote({ content: content(asks(["f0"], ["f1"]), fields), deckId: "deck", translator: { id: "generic", version: 8 }, noteTypeSourceId: "vorlage" });
    const render = (side: "question" | "answer") => renderCard({ note: graph.note, card: graph.cards[0], side, surface: "review", theme, noteTypeSource: source, scripts });
    const [question, answer] = [await render("question"), await render("answer")];
    assert.equal(question.layout, "original");
    assert.equal(question.accessibleText, `${text} Welche Rasse? Tipp bellt`);
    assert.equal(answer.accessibleText, `${text}: dog Welche Rasse? Tipp bellt Zusatz Tier`);
    assert.doesNotMatch(answer.srcdoc, /onclick/);
  }
  // On the reverse card the additional question belongs to the answer, in both designs.
  for (const css of [POKEMON_CSS, PLAIN_CSS]) {
    const source = layoutSource(["Vorn", "Hinten"], "{{Hinten}}", "{{FrontSide}}: {{Vorn}}", { css });
    const fields: NoteField[] = [{ id: "f0", name: "Vorn", role: "prompt", html: "Hund" }, { id: "f1", name: "Hinten", role: "answer", html: "dog" }, { id: "field-1", name: "Frage dazu", role: "prompt", html: "Rasse?" }];
    const graph = createNote({ content: content(asks(["f1"], ["f0", "field-1"]), fields), deckId: "deck", translator: { id: "generic", version: 8 }, noteTypeSourceId: "vorlage" });
    const text = async (side: "question" | "answer") => (await renderCard({ note: graph.note, card: graph.cards[0], side, surface: "review", theme, noteTypeSource: source })).accessibleText;
    assert.equal(await text("question"), "dog");
    assert.match(await text("answer"), /Hund Frage dazu Rasse\?$/);
  }
});

test("Verstecktes und Bedienelemente der Vorlage verraten vorn nichts und stehen nach der Antwort als Zusatz", async () => {
  const front = '{{Nummer}}<div id="daten" hidden>{{Name}}</div><div class="zu">{{Generation}}</div><a href="#" onclick="show()">Mehr</a><button>Prüfen</button><script>show("{{Name}}")</script>';
  const source = layoutSource(POKEMON_NAMES, front, "{{FrontSide}}<hr id=answer>{{Name}}", { css: `${PLAIN_CSS} .card .zu, .offen { display : none } .offen { display: block }` });
  const question = await renderLayout(source, ["Karpador", "129", "Erste", "", ""], "question");
  assert.equal(question.accessibleText, "129");
  assert.equal((await renderLayout(source, ["Karpador", "129", "Erste", "", ""], "answer")).accessibleText, "Karpador Generation Erste");
});

test("Baut nur ein Script die Vorderseite auf, zeigt das CoRe-Design die Felder nach ihrer Rolle", async () => {
  const source = layoutSource(POKEMON_NAMES, '<div id="ziel"></div><div hidden>{{Nummer}}</div><script>build()</script>', "{{Name}}", { css: PLAIN_CSS });
  assert.equal((await renderLayout(source, ["Karpador", "129", "", "", ""], "question")).accessibleText, "129");
});

test("Ohne ihr Script verrät eine Vorderseite nicht, was erst hinten steht", async () => {
  const text = async (front: string, back: string, values: string[], side: "question" | "answer") => (await renderLayout(layoutSource(["Daten", "Name"], front, back), values, side, {
    fields: [["Daten", "prompt"], ["Name", "prompt"]], interaction: { kind: "reveal", prompts: [{ key: "anki-0", name: "Karte", instruction: "", questionFieldIds: ["f0", "f1"], answerFieldIds: [], requires: null, typeInFieldId: null }] },
  })).accessibleText;
  const only = ["Frage und Lösung", ""];
  assert.equal(await text("<script>zeige({{text:Daten}})</script>", "<script>loese({{text:Daten}})</script>", only, "question"), "Die Frage entsteht durch ein Script, das hier nicht läuft.");
  assert.match(await text("<script>zeige({{text:Daten}})</script>", "<script>loese({{text:Daten}})</script>", only, "answer"), /Frage und Lösung/);
  assert.equal(await text('<p>Welches Land?</p><b hidden>{{Name}}</b><script>karte("{{Daten}}")</script>', "<b>{{Name}}</b>", ["KN", "Nevis"], "question"), "Welches Land? KN");
  assert.equal(await text('<script>karte("{{Daten}}")</script>', "{{Name}}", ["KN", "Nevis"], "question"), "KN Nevis", "Beide Felder fragen.");
  const repeated = (script: string) => text(`{{Daten}} <b>{{Name}}</b><i id="tipp">Tipp</i><script>${script}</script>`, "{{FrontSide}}<hr id=answer>{{Name}}", ["KN", "Nevis"], "question");
  assert.equal(await repeated("document.getElementById('tipp').style.display = 'none'"), "KN");
  assert.equal(await repeated("teile.forEach((teil) => teil.hide())"), "KN Tipp", "Was genau verschwindet, ist nicht zu erkennen.");
});

test("Karten mit Scripts: {{text:}} gibt einem Script den reinen Text ohne Maskierung", async () => {
  const asked: CardScriptSides[] = [];
  await renderLayout(layoutSource(["Daten"], "<script>const daten = {{text:Daten}}</script>", ""), ['{&quot;a&quot;:<b>"&lt;"</b>}'], "question", {
    fields: [["Daten", "prompt"]], interaction: { kind: "reveal", prompts: [{ key: "anki-0", name: "Karte", instruction: "", questionFieldIds: ["f0"], answerFieldIds: [], requires: null, typeInFieldId: null }] },
    scripts: { media: new Set(), run: async (sides) => { asked.push(sides); return null; } },
  });
  assert.match(asked[0].question, /const daten = \{"a":"<"\}<\/script>/);
});

test("Lücken im CoRe-Design folgen der Vorlage und zeigen den Text aufgedeckt nur einmal", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"], ["Thema", "prompt"], ["Extra", "extra"]];
  const source = layoutSource(["Text", "Thema", "Extra"], "Thema: {{Thema}}<br>{{cloze:Text}}", "{{FrontSide}}<hr>{{cloze:Text}}<br>Mehr: {{Extra}}", { kind: 1, css: ".card{direction:rtl}" });
  const values = ["{{c1::Paris}} liegt an der {{c2::Seine}}.", "Städte", "Hauptstadt"];
  const side = (value: "question" | "answer") => renderLayout(source, values, value, { fields, interaction: { kind: "cloze" }, promptKey: "cloze:1" });
  assert.equal((await side("question")).accessibleText, "Thema: Städte […] liegt an der Seine.");
  const answer = await side("answer");
  assert.equal(answer.accessibleText, "Thema: Städte Paris liegt an der Seine. Mehr: Hauptstadt");
  assert.match(bodyOf(answer), /^<div dir="rtl">.*<mark class="core-active-cloze">Paris<\/mark>/);
});

test("Tags, Stapelname und Felder bleiben im Vorlagenaufbau Text und schleusen kein HTML ein", async () => {
  const source = layoutSource(POKEMON_NAMES, '{{Deck}} {{Nummer}}<span title="a>b {{Hinweis}}">x</span><a href="{{Generation}}">Mehr</a>', "{{Name}}", { css: PLAIN_CSS });
  const result = await renderLayout(source, ["Karpador", "1<script>x()</script>", "javascript:x()", "", '" onload="x()'], "question", { deckName: "<img src=x onerror=x()>" });
  assert.doesNotMatch(bodyOf(result), /<script|<img|\son\w+="|javascript:/);
  const plain = await renderLayout(layoutSource(POKEMON_NAMES, "{{Deck}} {{Nummer}}", "{{Name}}", { css: PLAIN_CSS }), pokemon, "question", { deckName: "<img src=x>" });
  assert.equal(plain.accessibleText, "<img src=x> ???");
});

test("Eine Lücke um eine ganze Formel wird verdeckt und aufgedeckt gesetzt, auch neben Lücken in Formeln", async () => {
  const text = field("text", "prompt", "Es gilt {{c1::\\(E = mc^2\\)::Formel}} und \\(a = {{c2::b}}\\).");
  const cloze = content({ kind: "cloze" }, [text]);
  const question = await render(cloze, "question");
  assert.match(bodyOf(question), /<mark class="core-active-cloze core-cloze-asked"><span class="core-cloze-edge">\[<\/span>Formel<span class="core-cloze-edge">\]<\/span><\/mark> und <span class="katex">/);
  assert.doesNotMatch(question.srcdoc, /\{\{c\d/);
  const answer = await render(cloze, "answer");
  assert.match(bodyOf(answer), /<mark class="core-active-cloze"><span class="katex">/);
  assert.deepEqual(answer.diagnostics, []);
});

test("Reaktionsgleichungen und Formeln, deren Klammern die Vorlage setzt, werden gesetzt", async () => {
  const source = layoutSource(POKEMON_NAMES, "\\(\\ce{ {{Nummer}} }\\)", "{{Name}}", { css: PLAIN_CSS });
  const result = await renderLayout(source, ["Wasser", "2H2 + O2 -> 2H2O", "", "", ""], "question");
  assert.match(result.srcdoc, /class="katex"/);
  assert.deepEqual(result.diagnostics, []);
});

test("Eine Antwort bleibt stehen, auch wenn ihr Text Teil der Frage ist oder nach dem Trenner gleich lautet", async () => {
  const names = ["Aussage", "Richtig"];
  const fields: Array<[string, NoteField["role"]]> = [["Aussage", "prompt"], ["Richtig", "answer"]];
  const answer = (front: string, back: string, right: string) => renderLayout(layoutSource(names, front, back, { css: PLAIN_CSS }), ["Wasser ist nass", right], "answer", { fields, interaction: asks(["f0"], ["f1"]) });
  const verdict = "{{FrontSide}}<hr id=answer>{{#Richtig}}Richtig{{/Richtig}}{{^Richtig}}falsch{{/Richtig}}";
  assert.equal((await answer("Richtig oder falsch? {{Aussage}}", verdict, "x")).accessibleText, "Richtig");
  assert.equal((await answer("Richtig oder falsch? {{Aussage}}", verdict, "")).accessibleText, "falsch");
  assert.equal((await answer("<p>Merke</p>{{Aussage}}", "<p>Merke</p>{{Aussage}}<hr id=answer><p>Merke</p>{{Richtig}}", "ja")).accessibleText, "Merke ja");
});

test("Feldnamen mit spitzer Klammer, Hinweise und Quellen hinter Bedienelementen gehen im Vorlagenaufbau nicht verloren", async () => {
  const names = ["DE > EN", "Antwort", "Tipp", "Link"];
  const fields: Array<[string, NoteField["role"]]> = [["DE > EN", "prompt"], ["Antwort", "answer"], ["Tipp", "hint"], ["Link", "source"]];
  const values = ["Haus", "house", "Ein Gebäude", "https://example.com/haus"];
  const card = (front: string, back: string, side: "question" | "answer") => renderLayout(layoutSource(names, front, back, { css: PLAIN_CSS }), values, side, { fields, interaction: asks(["f0"], ["f1"]) });
  const back = `{{FrontSide}}<hr id=answer>{{Antwort}}<button onclick="window.open('{{Link}}')">Quelle</button>`;

  const shown = await card("{{DE > EN}} {{Tipp}}", back, "question");
  assert.match(bodyOf(shown), /^Haus <details><summary>Tipp<\/summary>.*Ein Gebäude/);
  const hidden = await card('{{DE > EN}}<div style="display:none">{{Tipp}}</div>', back, "question");
  assert.match(bodyOf(hidden), /^Haus<details>.*Ein Gebäude/);
  const later = await card("{{DE > EN}}", back + "<div hidden>{{Tipp}}</div>", "question");
  assert.equal(bodyOf(later), "Haus");
  const answer = await card("{{DE > EN}}", back + "<div hidden>{{Tipp}}</div>", "answer");
  assert.match(bodyOf(answer), /house.*Ein Gebäude.*<a class="core-source-link" href="https:\/\/example\.com\/haus"/);
});

test("Ein Ton im Feld zählt beim Eintippen nicht mit", async () => {
  const interaction = asks(["f0"], ["f1"]);
  if (interaction.kind === "reveal") interaction.prompts[0].typeInFieldId = "f1";
  const fields: Array<[string, NoteField["role"]]> = [["Frage", "prompt"], ["Antwort", "answer"]];
  for (const css of [undefined, PLAIN_CSS]) {
    const source = layoutSource(["Frage", "Antwort"], "{{Frage}}{{type:Antwort}}", "{{FrontSide}}<hr id=answer>{{type:Antwort}}", css ? { css } : {});
    const shown = await renderLayout(source, ["dog", "Hund[sound:ton.mp3]"], "answer", { fields, interaction, typedAnswer: "Hund" });
    assert.match(bodyOf(shown), /data-correct="true"/);
    assert.doesNotMatch(bodyOf(shown), /sound:|data-correct="false"/);
  }
});

test("Der Eintippvergleich steht auf der Antwort, auch wenn die Vorlage nur vorn nach der Eingabe fragt", async () => {
  const source = layoutSource(["Frage", "Antwort"], "{{Frage}}{{type:Antwort}}", "{{FrontSide}}<hr id=answer>Merksatz", { css: PLAIN_CSS });
  const interaction = asks(["f0"], ["f1"]);
  const typed = { ...interaction, prompts: interaction.kind === "reveal" ? interaction.prompts.map((prompt) => ({ ...prompt, typeInFieldId: "f1" })) : [] } as NoteContent["interaction"];
  const render = (typedAnswer?: string) => renderLayout(source, ["Hauptstadt?", "Paris"], "answer", { fields: [["Frage", "prompt"], ["Antwort", "answer"]], interaction: typed, typedAnswer });
  assert.match(bodyOf(await render("Pari")), /class="core-typed-comparison" data-correct="false".*Merksatz/);
  assert.doesNotMatch(bodyOf(await render()), /class="core-typed-comparison"/);
});

test("Ein Vorlagenbild, das ein älterer Import nicht mitgenommen hat, hinterlässt keine kaputte Stelle", async () => {
  const source = layoutSource(POKEMON_NAMES, '{{Nummer}}<img src="_logo.png">{{Bild}}', "{{Name}}", { css: PLAIN_CSS });
  assert.match(bodyOf(await renderLayout(source, pokemon, "question")), /_logo\.png/);
  assert.doesNotMatch(bodyOf(await renderLayout(source, pokemon, "question", { layoutMedia: {} })), /_logo\.png/);
  assert.match(bodyOf(await renderLayout({ ...source, media: { "_logo.png": "a".repeat(40) } }, pokemon, "question", { layoutMedia: {} })), /_logo\.png/, "vom Notiztyp");
});

test("Aus Webseiten eingefügte Formeln erscheinen einmal, gesetzt aus ihrer TeX-Quelle", async () => {
  const math = '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>O</mi><mo>(</mo><msup><mi>n</mi><mn>3</mn></msup><mo>)</mo></mrow><annotation encoding="application/x-tex">O(n^3)</annotation></semantics></math>';
  const show = async (html: string) => bodyOf(await render(content({ kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "", questionFieldIds: ["text"], answerFieldIds: [], requires: null, typeInFieldId: null }] }, [field("text", "prompt", html)]), "question"));
  const wikipedia = await show(`<p>Aufwand <span class="mwe-math-element"><span style="display: none;">${math}</span><img alt="O(n^3)" class="mwe-math-fallback-image-inline" src="https://example.org/formel.svg"></span> oder mehr</p>`);
  const katex = await show(`<p>Aufwand <span class="katex"><span class="katex-mathml">${math}</span><span aria-hidden="true" class="katex-html"><span class="base"><span>O</span><span>(n3)</span></span></span></span> oder mehr</p>`);
  for (const shown of [wikipedia, katex]) {
    assert.equal(shown.match(/<span class="katex">/g)?.length, 1);
    assert.doesNotMatch(shown, /<img|display:\s*none/);
    assert.match(notePlainText(shown), /^Aufwand O\(n\^3\) oder mehr$/);
  }
  assert.match(sanitizeNoteHtml(`<span style="color:red;display:none">${math}</span>`), /^<span style="color:red">\\\(O\(n\^3\)\\\)<\/span>$/);
  assert.match(await show("<math><mi>x</mi></math> bleibt"), /<math><mi>x<\/mi><\/math> bleibt/);
  assert.match(await show(`${math} und <img alt="b" class="mwe-math-fallback-image-inline" src="b.png">`), /<img/);
  assert.match(sanitizeNoteHtml(math.replace("<mn>3</mn>", "{{c1::<mn>3</mn>}}")), /\{\{c1::3\}\}/);
});

test("Ein [latex]-Block mit Fließtext wird Text mit Formeln, einer aus einer Formel bleibt eine; ihr Inhalt schleust kein HTML ein", async () => {
  const show = async (html: string) => bodyOf(await render(content({ kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "", questionFieldIds: ["text"], answerFieldIds: [], requires: null, typeInFieldId: null }] }, [field("text", "prompt", html)]), "question"));
  const prose = await show("[latex]% Satz 1<div>Wie lautet die \\textit{\\textbf{Regel}} für $x &lt; 1$ und 5\\%?<br>$$\\int f$$</div>[/latex]");
  assert.match(prose, /Wie lautet die <i><b>Regel<\/b><\/i> für <span class="katex">.* und 5%\? <span class="katex-display">/);
  assert.doesNotMatch(prose, /Satz 1|core-math-error/);
  assert.match(await show("[latex]Wann heißt ein \\emph{Integral} konvergent, \\dots[/latex]"), />Wann heißt ein <i>Integral<\/i> konvergent, …</);
  assert.match(await show("[latex]\\begin{align*}a &amp;= b\\end{align*}[/latex]"), /^<div class="core-note-field"><span class="katex-display">/);
  assert.match(await show("[latex]\\frac{a}{b} \\cdot c \\text{ mit Kraft und Weg}[/latex]"), /^<div class="core-note-field"><span class="katex-display">/);
  const mixed = await show("[latex]Aus der Zeile eins\\\\[1em] folgt \\begin{align*}a &amp;= b\\end{align*} sowie \\[x=1\\][/latex]");
  assert.equal(mixed.match(/class="katex-display"/g)?.length, 2);
  assert.doesNotMatch(mixed, /core-math-error/);
  assert.doesNotMatch(await show("[latex]Text mit \\textbf{&lt;img src=x onerror=x()&gt;} und $y$[/latex]"), /<img/);
});

test("Formeln mit Umlauten und kleinen LaTeX-Ungenauigkeiten werden wie in Anki gesetzt", async () => {
  const result = await render(content({ kind: "cloze" }, [field("text", "prompt", "{{c1::a}} \\(Fläche = a^2\\) \\(\\begin{array}{c} a & b \\end{array}\\)")]), "question");
  assert.deepEqual(result.diagnostics, []);
  assert.match(result.srcdoc, /Fläche|ä/);
});

test("{{type:cloze:}} zeigt im CoRe-Design die Lücke, neben {{cloze:}} aber nicht noch einmal", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Text", "prompt"]];
  const text = async (front: string, side: "question" | "answer") => (await renderLayout(layoutSource(["Text"], front, front, { kind: 1 }), ["Ordner {{c1::/boot}}"], side, {
    fields, interaction: { kind: "cloze" }, promptKey: "cloze:1",
  })).accessibleText;
  for (const front of ["<p>Pfad:</p>{{type:cloze:Text}}", "<p>Pfad:</p>{{cloze:Text}}{{type:cloze:Text}}"]) {
    assert.equal(await text(front, "question"), "Pfad: Ordner […]");
    assert.equal(await text(front, "answer"), "Pfad: Ordner /boot");
  }
});

const OWN_CSS = ".satz{color:#123}";
/** A cloze card whose template asks as {{sides}} say; \`echo\` stands for scripts that leave the page as it is. */
async function typedCloze(front: string, back: string, value: string, side: "question" | "answer", options: {
  typed?: string; css?: string; extra?: string; number?: number; echo?: boolean; translator?: string; surface?: "review" | "preview"; edit?: (html: string) => string;
} = {}) {
  const asked: CardScriptSides[] = [];
  const page = (html: string) => ({ html: (options.edit ?? String)(html.replace(/<(style|script)>[^]*?<\/\1>/g, "")), styles: [], body: {}, root: {}, late: false });
  const script = options.echo ? "<script>los()</script>" : "";
  const result = await renderLayout(layoutSource(["Satz", "Extra"], front + script, back, { css: options.css ?? PLAIN_CSS, kind: 1 }), [value, options.extra ?? ""], side, {
    fields: [["Satz", "prompt"], ["Extra", "extra"]], interaction: { kind: "cloze" }, promptKey: `cloze:${options.number ?? 1}`, translator: options.translator, typedAnswer: options.typed, surface: options.surface,
    scripts: { media: new Set(), run: async (sides) => { asked.push(sides); return { question: page(sides.question), answer: page(sides.answer), errors: [] }; } },
  });
  return { ...result, asked, asks: result.interactions.includes("typed-answer"), comparisons: result.srcdoc.match(/class="core-typed-comparison"/g)?.length ?? 0 };
}
const LISBON = "Die Hauptstadt von Portugal ist {{c1::Lissabon}}.";
const BOTH = "{{cloze:Satz}}<br>{{type:cloze:Satz}}";

test("Verlangt die Vorlage {{type:cloze:}}, steht der ganze Satz da und hinten darunter ein Zeichenvergleich, in jedem Layout", async () => {
  for (const [name, options, layout] of [["CoRe", {}, "core"], ["Original", { css: OWN_CSS }, "original"], ["Script", { echo: true }, "original"], ["ohne Vorlagentexte", { translator: "anking" }, "core"]] as const) {
    for (const front of [BOTH, "{{type:cloze:Satz}}"]) for (const back of [`${front}<br>{{Extra}}`, "{{cloze:Satz}}<br>{{Extra}}"]) {
      const label = `${name}: ${front} / ${back}`;
      const question = await typedCloze(front, back, LISBON, "question", { ...options, extra: "Am Tejo", typed: "Lissabon" });
      assert.deepEqual([question.asks, question.layout, question.comparisons], [true, layout, 0], label);
      assert.match(question.accessibleText, /^Die Hauptstadt von Portugal ist \[(?:…|\.\.\.)\]\.$/, label);
      assert.doesNotMatch(question.srcdoc, /Lissabon/, label);
      for (const [typed, shown] of [["Lissbon", "Deine Antwort Lissbon Richtig Lissabon"], ["Lissabon", "Richtig Lissabon"], ["", "Deine Antwort Keine Eingabe Richtig Lissabon"]]) {
        const answer = await typedCloze(front, back, LISBON, "answer", { ...options, extra: "Am Tejo", typed });
        assert.deepEqual([answer.asks, answer.comparisons], [true, 1], label);
        assert.ok(answer.accessibleText.startsWith("Die Hauptstadt von Portugal ist Lissabon."), label);
        assert.ok(answer.accessibleText.includes(shown), `${label}: ${answer.accessibleText}`);
        assert.match(answer.accessibleText, /Am Tejo/, label);
        assert.doesNotMatch(answer.srcdoc, /[\uE000-\uF8FF]|id="typeans"/, label);
      }
      const plain = await typedCloze(front, back, LISBON, "answer", { ...options, extra: "Am Tejo" });
      assert.deepEqual([plain.comparisons, plain.accessibleText.match(/Lissabon/g)?.length], [0, 1], label);
    }
  }
});

test("Der Vergleich einer Lücke steht direkt unter ihrem Satz, nie in einem zugeklappten Teil", async () => {
  const answer = async (back: string, css?: string) => (await typedCloze("{{type:cloze:Satz}}", back, LISBON, "answer", { typed: "Lissabon", extra: "Am Tejo", css })).accessibleText;
  for (const css of [PLAIN_CSS, OWN_CSS]) {
    assert.equal(await answer("<p>{{cloze:Satz}}</p>{{type:cloze:Satz}}<hr>Merke: {{Extra}}", css), "Die Hauptstadt von Portugal ist Lissabon. Richtig Lissabon Merke: Am Tejo");
    assert.equal(await answer("{{type:cloze:Satz}}<hr><b>{{cloze:Satz}}</b><br><br>{{Extra}}", css), "Die Hauptstadt von Portugal ist Lissabon. Richtig Lissabon Am Tejo");
    assert.equal(await answer("<details><summary>Satz</summary>{{cloze:Satz}}</details>{{type:cloze:Satz}}", css).then((text) => text.replace(/ Extra Am Tejo$/, "")), "Satz Die Hauptstadt von Portugal ist Lissabon. Richtig Lissabon");
  }
  assert.match(await answer("{{Extra}}"), /^Die Hauptstadt von Portugal ist Lissabon\. Richtig Lissabon Am Tejo$/, "eine Rückseite ohne den Satz");
});

test("Der Vergleich einer Lücke bleibt sichtbar, auch wenn die Rückseite den Satz versteckt wiederholt oder in eine Formel setzt", async () => {
  for (const css of [PLAIN_CSS, `${OWN_CSS}.weg{display:none}`]) {
    for (const hidden of ["<!-- {{cloze:Satz}} -->", '<div style="display:none">{{cloze:Satz}}</div>', '<div class="weg">{{cloze:Satz}}</div>']) {
      if (css === PLAIN_CSS && hidden.includes("weg")) continue;
      const shown = await typedCloze(BOTH, `${hidden}<div class="satz">{{cloze:Satz}}</div>{{type:cloze:Satz}}`, LISBON, "answer", { typed: "Lissbon", css });
      assert.equal(shown.comparisons, 1, hidden);
      assert.match(shown.accessibleText, /Lissabon\. Deine Antwort Lissbon Richtig Lissabon$/, hidden);
      assert.doesNotMatch(shown.srcdoc, /(?:display:\s*none"|class="weg")>(?:(?!<\/div>)[^])*core-typed/, hidden);
    }
    for (const front of ["\\({{cloze:Satz}}\\)<br>{{type:cloze:Satz}}", "\\[{{type:cloze:Satz}}\\]"]) for (const echo of [false, true]) {
      const shown = await typedCloze(front, front, "E = {{c1::m}}c^2", "answer", { typed: "n", css, echo });
      assert.equal(shown.comparisons, 1, front);
      assert.deepEqual(shown.diagnostics, [], front);
      assert.match(shown.srcdoc, /class="katex"[^]*<\/span>(?:<br[^>]*>)?<div class="core-typed-cloze"><div class="core-typed-comparison"/, front);
      assert.match(shown.accessibleText, /Deine Antwort n Richtig m$/, front);
    }
  }
});

test("Beim Eintippen zählt die Lücke dieser Karte: mehrere, gleiche, verschachtelte, mit Hinweis, HTML und Ton", async () => {
  const expected = async (value: string, number = 1) => {
    const shown = await typedCloze(BOTH, BOTH, value, "answer", { typed: "", number });
    return shown.comparisons ? / Richtig (.*)$/.exec(shown.accessibleText)?.[1] : null;
  };
  assert.equal(await expected("{{c1::Rom}} und {{c2::Paris}} und {{c1::Bonn}}"), "Rom, Bonn");
  assert.equal(await expected("{{c1::Rom}} und {{c2::Paris}} und {{c1::Bonn}}", 2), "Paris");
  assert.equal(await expected("{{c1::Rom}} ist <b>{{c1::Rom}}</b>"), "Rom");
  assert.equal(await expected("{{c1,2::Rom}} und {{c2::Paris}}", 2), "Rom, Paris");
  assert.equal(await expected("{{c1::Das Herz hat {{c2::vier}} Höhlen}}"), "Das Herz hat vier Höhlen");
  assert.equal(await expected("{{c1::Das Herz hat {{c2::vier}} Höhlen}}", 2), "vier");
  assert.equal(await expected('{{c1::<b style="color:red">A &amp; B</b>&nbsp;&lt; C[sound:ton.mp3]::Tipp}}'), "A & B < C");
  assert.equal(await expected('{{c1::<img src="herz.png">}} schlägt'), null, "ein Bild lässt sich nicht eintippen");
  const hinted = await typedCloze(BOTH, BOTH, "{{c1::Rom::Stadt}} am Tiber", "question");
  assert.equal(hinted.accessibleText, "[Stadt] am Tiber");
  const escaped = await typedCloze(BOTH, BOTH, "{{c1::a &lt; b}}", "answer", { typed: "<img src=x onerror=alert(1)> {{c1::x}} \\(y\\)" });
  assert.doesNotMatch(bodyOf(escaped), /<img|katex/);
  assert.match(escaped.accessibleText, /Deine Antwort <img src=x onerror=alert\(1\)> \{\{c1::x\}\} \\\(y\\\) Richtig a < b$/);
});

test("Nur ein sichtbares {{type:cloze:}} vorn fragt per Tastatur, dessen Bedingung gilt und dessen Feld die Lücke hat", async () => {
  const asks = async (front: string, options: Parameters<typeof typedCloze>[4] = {}, back = BOTH) => {
    const question = await typedCloze(front, back, LISBON, "question", options);
    const answer = await typedCloze(front, back, LISBON, "answer", { ...options, typed: "Lissbon" });
    assert.deepEqual([answer.asks, answer.comparisons], [question.asks, question.asks ? 1 : 0], front);
    return question.asks;
  };
  for (const css of [PLAIN_CSS, OWN_CSS]) {
    assert.equal(await asks("{{cloze:Satz}}", { css }), false, "gewöhnliche Lücke, auch wenn erst die Rückseite eine Eingabe nennt");
    assert.equal(await asks("{{cloze:Satz}}<!-- {{type:cloze:Satz}} -->", { css }), false);
    assert.equal(await asks("{{cloze:Satz}}{{#Extra}}{{type:cloze:Satz}}{{/Extra}}", { css }), false);
    assert.equal(await asks("{{cloze:Satz}}{{#Extra}}{{type:cloze:Satz}}{{/Extra}}", { css, extra: "x" }), true);
    assert.equal(await asks("{{cloze:Satz}}{{^Extra}}{{type:cloze:Satz}}{{/Extra}}", { css }), true);
    assert.equal(await asks("{{cloze:Satz}}{{#c1}}{{type:cloze:Satz}}{{/c1}}", { css }), true);
    assert.equal(await asks("{{cloze:Satz}}{{#c2}}{{type:cloze:Satz}}{{/c2}}", { css }), false);
    assert.equal(await asks("{{cloze:Satz}}{{type:cloze:Extra}}", { css, extra: "{{c2::x}}" }), false);
  }
  const accents = async (filters: string) => (await typedCloze(`{{${filters}:Satz}}`, "{{cloze:Satz}}", "{{c1::café}}", "answer", { typed: "cafe" })).srcdoc.split("<body>")[1].includes('data-correct="true"');
  assert.deepEqual([await accents("type:cloze"), await accents("type:nc:cloze"), await accents("type:cloze:nc")], [false, true, true]);
  const own = createNote({ content: content({ kind: "cloze" }, [field("text", "prompt", LISBON)]), deckId: "deck" });
  const plain = await renderCard({ ...own, card: own.cards[0], side: "answer", surface: "review", theme, typedAnswer: "Lissbon" });
  assert.deepEqual([plain.interactions, plain.accessibleText], [[], "Die Hauptstadt von Portugal ist Lissabon."], "selbst erstellt");
});

test("Karten mit Scripts: die Eingabe einer Lücke erreicht kein Script, und der Vergleich steht genau einmal", async () => {
  const back = "{{FrontSide}}<hr id=answer>{{cloze:Satz}}<br>{{type:cloze:Satz}}";
  const answer = (typed?: string, edit?: (html: string) => string) => typedCloze(BOTH, back, LISBON, "answer", { typed, echo: true, edit });
  const [typed, untyped] = [await answer("Geheim<b>"), await answer()];
  assert.deepEqual(typed.asked, untyped.asked);
  assert.equal(typed.scripted, true);
  assert.equal(typed.accessibleText, "Die Hauptstadt von Portugal ist [...]. Die Hauptstadt von Portugal ist Lissabon. Deine Antwort Geheim<b> Richtig Lissabon");
  for (const edit of [(html: string) => html.replace(/<code[^]*?<\/code>/g, ""), (html: string) => `${html}<code id=typeans>falsch</code>`, (html: string) => `\uE008${html}\uE008`]) {
    const shown = await answer("Lissbon", edit);
    assert.equal(shown.comparisons, 1);
    assert.match(shown.accessibleText, /Deine Antwort Lissbon Richtig Lissabon/);
  }
});

test("Baut ein Script die Vorderseite, fragen die Fragefelder unter ihrem Text und die Rückseite folgt der Vorlage", async () => {
  const front = '<h3>Welche Station?</h3><img src="_logo.png"><div id="karte" data-id="{{Kennung}}"></div><script>zeichne()</script>';
  const source = layoutSource(["Kennung", "Name", "Linien"], front, '<h3>{{Name}}</h3><div hidden>{{Linien}}</div><details open><summary>Thema</summary>{{Tags}}</details><script>zeichne()</script>', {});
  const options = {
    fields: [["Kennung", "prompt"], ["Name", "answer"], ["Linien", "extra"]] satisfies Array<[string, NoteField["role"]]>, tags: ["Metro"],
    interaction: { kind: "reveal", prompts: [{ key: "anki-0", name: "K", instruction: "", questionFieldIds: ["f0"], answerFieldIds: ["f1"], requires: null, typeInFieldId: null }] } satisfies NoteContent["interaction"],
  };
  const question = await renderLayout(source, ["ams-dam", "Dam", "M51"], "question", options);
  assert.equal(question.accessibleText, "Welche Station? ams-dam");
  assert.match(bodyOf(question), /<img class="core-template-image" src="_logo\.png"/);
  const answer = await renderLayout(source, ["ams-dam", "Dam", "M51"], "answer", options);
  assert.equal(answer.accessibleText, "Dam Thema Metro Linien M51");
  assert.match(bodyOf(answer), /<details open>/);
});

test("Farben in gezeigtem Quelltext bleiben Text", async () => {
  const code = '&lt;Pinsel color="white"/&gt; &lt;b style="color:white"&gt;';
  assert.ok((await render(content(basic().interaction, [field("front", "prompt", code), field("back", "answer", "A")]), "question")).srcdoc.includes(code));
});

test("Schreibt erst ein Script die Antwort, folgen seine Felder; zeigt die Rückseite selbst eine, bleiben sie weg", async () => {
  const options = {
    fields: [["Satz", "prompt"], ["Bild", "answer"], ["Übersetzung", "extra"]] satisfies Array<[string, NoteField["role"]]>,
    interaction: { kind: "reveal", prompts: [{ key: "anki-0", name: "K", instruction: "", questionFieldIds: ["f0"], answerFieldIds: ["f1"], requires: null, typeInFieldId: null }] } satisfies NoteContent["interaction"],
  };
  const answer = async (back: string) => (await renderLayout(layoutSource(["Satz", "Bild", "Übersetzung"], "{{Satz}}", `${back}<script>zeige("{{Übersetzung}}")</script>`, {}), ["Он говорит", "Mann", "Er spricht"], "answer", options)).accessibleText;
  assert.match(await answer("{{Satz}}"), /Übersetzung Er spricht$/);
  assert.doesNotMatch(await answer("{{Satz}}{{Bild}}"), /Er spricht/);
  options.fields[2][1] = "answer";
  assert.match(await answer("{{Satz}}{{Bild}}"), /Übersetzung Er spricht$/, "eine andere Karte der Notiz fragt danach");
  assert.equal((await answer('{{Satz}}{{Bild}}<p style="display:none">{{Übersetzung}}</p>')).match(/Er spricht/g)?.length, 1);
});

test("Zeigt die Vorderseite ohne Script nur eingeklappte Hinweise, steht das Fragefeld darüber, wie das CSS es zeigt", async () => {
  const front = "<div hidden>{{Wort}}</div><div id=ziel></div><details><summary>Hinweis</summary>{{Satz}}</details><script>build()</script>";
  const source = layoutSource(["Wort", "Satz", "Antwort"], front, "{{Antwort}}", { css: `${PLAIN_CSS} .wort rt { opacity: 0 }` });
  const side = (value: "question" | "answer") => renderLayout(source, ['<span class="wort"><ruby>詔<rt>しょう</rt></ruby></span>', "Ein Satz", "Erlass"], value, {
    fields: [["Wort", "prompt"], ["Satz", "hint"], ["Antwort", "answer"]],
    interaction: { kind: "reveal", prompts: [{ key: "anki-0", name: "K", instruction: "", questionFieldIds: ["f0"], answerFieldIds: ["f2"], requires: null, typeInFieldId: null }] },
  });
  const question = await side("question");
  assert.equal(question.accessibleText, "詔 Hinweis Ein Satz");
  assert.equal(question.srcdoc.match(/<details/g)?.length, 1);
  assert.match((await side("answer")).accessibleText, /^Erlass Wort 詔 ?しょう$/, "was das CSS vorn versteckt, folgt mit der Antwort");
});

test("Was das CSS der Vorlage in einem Feld versteckt, fehlt vorn und steht in der Antwort", async () => {
  const css = `${PLAIN_CSS} .def { display: none } .def.active { display: block } .frei .def { display: inline }`;
  const names = ["Satz", "Glossar", "Übersetzung"];
  const fields: Array<[string, NoteField["role"]]> = [["Satz", "prompt"], ["Glossar", "prompt"], ["Übersetzung", "answer"]];
  const values = ['Ordo <span class="def">Reihenfolge</span>', '<div class="def">ordo: die Ordnung</div><div class="def active">Tipp</div>', "Ordnung"];
  const text = async (front: string, back: string, side: "question" | "answer") =>
    (await renderLayout(layoutSource(names, `${front}<script>zeige()</script>`, back, { css }), values, side, { fields, interaction: asks(["f0", "f1"], ["f2"]) })).accessibleText;
  assert.equal(await text("{{Satz}} {{Glossar}}", "", "question"), "Ordo Tipp");
  assert.equal(await text('<p class="frei">{{Satz}}</p>', "", "question"), "Ordo Reihenfolge");
  assert.equal(await text("{{Satz}}", "{{FrontSide}}<hr id=answer>{{Übersetzung}}", "answer"), "Ordnung Satz Ordo Reihenfolge");
  assert.equal(await text("{{Satz}}", "{{Satz}}<hr id=answer>{{Übersetzung}}", "answer"), "Ordo Reihenfolge Ordnung");
});

test("Antworten auf Knöpfen stehen in der Frage, und Begründungen folgen hinten ihrer Antwort", async () => {
  const css = `${PLAIN_CSS} .wahl { display: flex } .wahl i { display: block }`;
  const names = ["Frage", "A", "B", "Warum A", "Warum B"];
  const fields = names.map((name, index): [string, NoteField["role"]] => [name, index < 3 ? "prompt" : "answer"]);
  const front = `<p>{{Frage}}</p><button class="wahl"><b>A</b><span>{{A}}</span></button><button class="wahl"><b>B</b><span>{{B}}</span></button><button onclick="los()">Prüfen</button>`;
  const back = `<p>{{Frage}}</p><div class="wahl"><b>A</b><span>{{A}}<i>{{Warum A}}</i></span></div><div class="wahl"><b>B</b><span>{{B}}<i>{{Warum B}}</i></span></div><script>faerbe()</script>`;
  const card = (side: "question" | "answer") => renderLayout(layoutSource(names, front, back, { css }), ["Was ist nass?", "Wasser", "Sand", "flüssig", "trocken"], side, { fields, interaction: asks(["f0", "f1", "f2"], ["f3", "f4"]) });
  assert.equal((await card("question")).accessibleText, "Was ist nass? A Wasser B Sand");
  const answer = await card("answer");
  assert.equal(answer.accessibleText, "A Wasser flüssig B Sand trocken");
  assert.match(bodyOf(answer), /<i class="core-line">flüssig<\/i>/);
});

test("Ein Zusatz, den die Vorlage nur vorn zeigt, folgt nach der Antwort", async () => {
  const source = layoutSource(["Frage", "Extra", "Antwort"], "{{Frage}}<p>{{Extra}}</p>", "{{FrontSide}}<hr id=answer>{{Antwort}}", { css: PLAIN_CSS });
  const text = async (side: "question" | "answer") => (await renderLayout(source, ["Wo?", "Beispiel", "Hier"], side, { fields: [["Frage", "prompt"], ["Extra", "extra"], ["Antwort", "answer"]], interaction: asks(["f0"], ["f2"]) })).accessibleText;
  assert.equal(await text("question"), "Wo?");
  assert.equal(await text("answer"), "Hier Extra Beispiel");
});

test("Eine Farbe aus einem Feld gilt auch auf der Vorderseite, das Feld selbst steht dort nicht", async () => {
  const source = layoutSource(["Wort", "Farbe", "Artikel"], '<span style="color: {{Farbe}}">{{Wort}}</span><p>{{Farbe}}</p>', "{{Artikel}}", { css: PLAIN_CSS });
  const question = await renderLayout(source, ["Haus", "#0055aa", "das"], "question", { fields: [["Wort", "prompt"], ["Farbe", "note"], ["Artikel", "answer"]], interaction: asks(["f0"], ["f2"]) });
  assert.match(bodyOf(question), /<span style="color:#[\da-f]{6}">Haus<\/span>/);
  assert.equal(question.accessibleText, "Haus");
});

test("Setzt die Rückseite die Zeile der Frage fort, steht die Zeile ganz in der Antwort", async () => {
  const fields: Array<[string, NoteField["role"]]> = [["Stoff", "prompt"], ["Masse", "answer"]];
  const answer = (front: string, back: string) => renderLayout(layoutSource(["Stoff", "Masse"], front, back, { css: PLAIN_CSS }), ["Chlor", "35"], "answer", { fields, interaction: asks(["f0"], ["f1"]) });
  assert.equal((await answer("Masse ({{Stoff}})?", "Masse ({{Stoff}}): {{Masse}}")).accessibleText, "Masse (Chlor): 35");
  const formula = await answer("<h3>Stoff</h3>\\({{Stoff}}\\)<p>Masse?</p>", "<h3>Stoff</h3>\\({{Stoff}}\\)<h3>Masse</h3>{{Masse}}");
  assert.match(formula.srcdoc, /class="katex"/);
  assert.doesNotMatch(formula.accessibleText, /^\\\)/);
});

test("Steht die Eingabe nur auf der Vorderseite, zeigt das wiederholte {{FrontSide}} wie in Anki den Vergleich", async () => {
  const source = layoutSource(["Frage", "Antwort"], '<p class="k">{{Frage}}</p> {{type:Antwort}}', "{{FrontSide}}<hr id=answer>", { css: ".k { background: #eef; border-radius: 8px }" });
  const options = { fields: [["Frage", "prompt"], ["Antwort", "answer"]], interaction: { ...asks(["f0"], ["f1"]) } } satisfies Parameters<typeof renderLayout>[3];
  const question = await renderLayout(source, ["2 + 2?", "vier"], "question", options);
  assert.equal(question.layout, "original");
  assert.equal(question.accessibleText, "2 + 2?");
  assert.equal((await renderLayout(source, ["2 + 2?", "vier"], "answer", options)).accessibleText, "2 + 2? vier");
  assert.match((await renderLayout(source, ["2 + 2?", "vier"], "answer", { ...options, typedAnswer: "drei" })).accessibleText, /^2 \+ 2\? Deine Antwort drei Richtig vier$/);
});

test("Eine Bildverdeckung zeigt die Texte ihrer Vorlage um das Bild und die Lösungstexte erst hinten", async () => {
  const names = ["Masken", "Bild", "Titel", "Merksatz"];
  const picture = '<div hidden>{{cloze:Masken}}</div><div>{{Bild}}</div><button onclick="toggle()">Masken umschalten</button>';
  const source = layoutSource(names, `<p>Testat 2</p>{{#Titel}}<h3>{{Titel}}</h3>{{/Titel}}${picture}<p>{{Subdeck}}</p>`, `<p>Testat 2</p><h3>{{Titel}}</h3>${picture}{{#Merksatz}}<p>Merke:</p>{{Merksatz}}{{/Merksatz}}`, { css: PLAIN_CSS, kind: 1 });
  const masks = [{ id: "m1", ordinal: 1, alwaysOccluded: false, shape: { kind: "rect" as const, left: .1, top: .1, width: .2, height: .2, angle: 0 } }];
  const show = async (side: "question" | "answer", front = source) => {
    const fields = [{ ...field("f2", "prompt", "Handwurzel"), name: "Titel" }, { ...field("f3", "extra", "Recessus"), name: "Merksatz" }];
    const graph = createNote({ content: content({ kind: "image-occlusion", image: "hand.png", mode: "hide-one-guess-one", masks }, fields), deckId: "deck", media: { "hand.png": "a".repeat(40) } });
    const note = { ...graph.note, noteTypeSourceId: "vorlage", translator: { id: "anki-image-occlusion", version: 4 } };
    return renderCard({ note, card: graph.cards[0], side, surface: "review", theme, noteTypeSource: front, deckName: "Anatomie::Hand" });
  };
  const question = await show("question");
  assert.equal(question.accessibleText, "Testat 2 Handwurzel Hand");
  assert.match(bodyOf(question), /Handwurzel<\/h3><div><div class="core-occlusion"><img src="hand\.png"[\s\S]*mask-target[\s\S]*<p>Hand<\/p>/);
  const answer = await show("answer");
  assert.equal(answer.accessibleText, "Testat 2 Handwurzel Merke: Recessus");
  assert.equal((answer.srcdoc.match(/class="core-occlusion"/g) ?? []).length, 1);
  const withoutPicture = await show("question", layoutSource(names, "<p>Testat 2</p>{{Titel}}<script>draw()</script>", "{{Titel}}", { css: PLAIN_CSS, kind: 1 }));
  assert.match(bodyOf(withoutPicture), /Handwurzel<div class="core-occlusion">/);
});

test("Eine Auswahlfrage zeigt die Texte ihrer Vorlage, aber keine Beschriftung ihrer Optionen und Lösung", async () => {
  const names = ["Frage", "A", "B", "Lösung", "Warum"];
  const options = '<div class="o">leer</div><div class="o">leer</div>';
  const source = layoutSource(names, `<p>Fach: Chemie</p>{{Frage}}${options}<p>A) {{A}}</p><p><b>B)</b> {{B}}</p><script>build()</script>`, "{{Frage}}<p>Richtig ist: {{Lösung}}</p><p>Begründung:</p>{{Warum}}<script>build()</script>", { css: PLAIN_CSS });
  const interaction = { kind: "choice" as const, mode: "single" as const, options: [{ id: "o1", html: "Gold", correct: true }, { id: "o2", html: "Blei", correct: false }] };
  const show = (side: "question" | "answer", template = source) => {
    const graph = createNote({ content: content(interaction, [{ ...field("f0", "prompt", "Au?"), name: "Frage" }, { ...field("f4", "extra", "Aurum"), name: "Warum" }]), deckId: "deck" });
    const note = { ...graph.note, noteTypeSourceId: "vorlage", translator: { id: "multiple-choice-for-anki", version: 2 } };
    return renderCard({ note, card: graph.cards[0], side, surface: "review", theme, noteTypeSource: template });
  };
  assert.equal((await show("question")).accessibleText, "Fach: Chemie Au?");
  assert.deepEqual((await show("question")).interactions, ["choice"]);
  assert.equal((await show("answer")).accessibleText, "Begründung: Aurum");
  const deletion = layoutSource(names, "<p>{{cloze:Frage}}</p><script>build()</script>", "<p>{{cloze:Frage}}</p><p>{{Warum}}</p><script>build()</script>", { css: PLAIN_CSS });
  assert.equal((await show("question", deletion)).accessibleText, "Au?");
  assert.equal((await show("answer", deletion)).accessibleText, "Aurum", "die Frage steht schon oben");
  const scripted = layoutSource(names, "<div id=q></div><script>build('{{Frage}}')</script>", "<div id=q></div><script>build('{{Warum}}')</script>", { css: PLAIN_CSS });
  assert.equal((await show("question", scripted)).accessibleText, "Au?");
  assert.equal((await show("answer", scripted)).accessibleText, "Warum Aurum");
  const blocks = layoutSource(names, "{{Frage}}<ul><li>{{A}}</li></ul><table><tr><td>A)</td><td>{{A}}</td></tr><tr><td>B)</td><td>{{B}}</td></tr></table>", "<h3>Richtige Antwort</h3><div>{{Lösung}}</div><h3>Warum</h3>{{Warum}}", { css: PLAIN_CSS });
  assert.equal((await show("question", blocks)).accessibleText, "Au?");
  assert.doesNotMatch(bodyOf(await show("question", blocks)), /<(?:li|td)/);
  assert.equal((await show("answer", blocks)).accessibleText, "Warum Aurum");
});

test("Ein Lückenhinweis behält Formatierung und Bild; eine Lücke darin gehört wie in Anki zum Text", async () => {
  const value = content({ kind: "cloze" }, [field("Text", "prompt", '{{c1::Natrium::<i>Metall</i> <img src="na.png">}} und {{c2::Salz::Stoff {{c3::weiß}} fest}}')]);
  assert.match((await render(value, "question", "cloze:1")).srcdoc, /<mark class="core-active-cloze core-cloze-asked"><span class="core-cloze-edge">\[<\/span><i>Metall<\/i> <img src="na\.png"/);
  assert.equal((await render(value, "question", "cloze:2")).accessibleText, "Natrium und [Stoff ]");
  assert.equal((await render(value, "question", "cloze:3")).accessibleText, "Natrium und Salz[…] fest");
  assert.equal((await render(value, "answer", "cloze:2")).accessibleText, "Natrium und Salzweiß fest");
});

test("Ein nur vorgeladenes Bild bleibt vorn weg, wenn die Vorlage dort auf die Rückseite verweist", async () => {
  const source = layoutSource(["Bild"], "<p>Bitte umdrehen.</p><div hidden>{{Bild}}</div><script>load()</script>", "<canvas></canvas>{{Bild}}<script>draw()</script>", { css: PLAIN_CSS });
  const options = { interaction: asks(["f0"], []) };
  assert.equal(bodyOf(await renderLayout(source, ['<img src="beschriftet.png">'], "question", options)).includes("beschriftet.png"), false);
  assert.match(bodyOf(await renderLayout(source, ['<img src="beschriftet.png">'], "answer", options)), /beschriftet\.png/);
  const addressed = layoutSource(["Bild"], '<div id="b" hidden>{{Bild}}</div><script>b.hidden=false</script>', "{{Bild}}", { css: PLAIN_CSS });
  assert.match(bodyOf(await renderLayout(addressed, ['<img src="beschriftet.png">'], "question", options)), /beschriftet\.png/);
  const drawn = layoutSource(["Bild"], '<p>Welche Struktur?</p><div hidden>{{Bild}}</div><canvas></canvas><script>draw(document.querySelector("div[hidden] img"))</script>', "{{Bild}}", { css: PLAIN_CSS });
  assert.match(bodyOf(await renderLayout(drawn, ['<img src="frage.png">'], "question", options)), /frage\.png/);
});

test("Tabellen bekommen Kopf und Zahlenspalten von CoRe, im Autorenlayout bleiben sie unberührt", async () => {
  const sheet = '<table><tr><th>Einheit</th><th>Sekunden</th></tr><tr><td>Minute</td><td>60</td></tr><tr><td>Stunde</td><td style="border:1px solid red">3600</td></tr></table>';
  const core = await render(content({ kind: "cloze" }, [field("Text", "prompt", `{{c1::Zeit}} ${sheet}`)]), "question", "cloze:1");
  assert.match(core.srcdoc, /<th class="core-table-head core-table-number">Sekunden<\/th>/);
  assert.match(core.srcdoc, /<td class="core-table-number" style="border:1px solid red">3600<\/td>/);
  const original = await renderLayout(layoutSource(POKEMON_NAMES, "{{Name}}", "{{FrontSide}}", { css: POKEMON_CSS }), [sheet, "129", ""], "question");
  assert.equal(original.layout, "original");
  assert.ok(original.srcdoc.includes("<th>Sekunden</th>") && !original.srcdoc.includes("core-table"));
});

test("Im Review folgen Fensterhöhen dem Fenster, nicht dem Rahmen, der so hoch wie sein Inhalt ist", async () => {
  const css = '.x{color:red}/* don\'t */img{/* Author\'s */max-height:60vh}@media (min-height:50vh){.y{margin:-1.5vmin 0}}html{height:100vh;min-height:calc(100dvh - 30px)}.z-10vh::after{content:"10vh"}.b{background:url(x/50vh.png)}.i\uE0000\uE000{color:red}';
  const render = async (surface: "review" | "preview") => (await renderLayout(layoutSource(POKEMON_NAMES, '<div class="x" style="height:40vh">{{Nummer}}</div><code>style="height:50vh"</code>', "{{FrontSide}}", { css }), ["", "129", ""], "question", { surface })).srcdoc;
  const review = await render("review");
  for (const rule of ["*/max-height:calc(60*var(--core-vh,1vh))}", "margin:calc(-1.5*min(1vw,var(--core-vh,1vh))) 0", "height:100vh;", "calc(100dvh - 30px)", "(min-height:50vh)", 'content:"10vh"', "url(x/50vh.png)", '.i\uE0000\uE000{color:red}', "<code>style=\"height:50vh\"</code>"]) assert.ok(review.includes(rule), rule);
  assert.match(review, /style="height:calc\(40\*var\(--core-vh,1vh\)\)"/);
  assert.ok((await render("preview")).includes("max-height:60vh"));
});
