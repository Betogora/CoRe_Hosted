import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChoiceOptionList } from "./ChoiceOptionList.tsx";

const options = [
  { id: "a", label: "Erste Aussage", correct: true },
  { id: "b", label: "Zweite Aussage", correct: false },
  { id: "c", label: "Dritte Aussage", correct: true },
];
const render = (mode: "single" | "multiple" | "kprim", answers: Record<string, boolean>, revealed: boolean) => renderToStaticMarkup(<ChoiceOptionList mode={mode} options={options} answers={answers} revealed={revealed} />);
const tones = (markup: string) => [...markup.matchAll(/data-tone="(\w+)"/g)].map((match) => match[1]);

test("the resolved choice tells a chosen right option from a missed one without relying on colour", () => {
  assert.deepEqual(tones(render("multiple", { a: true, b: true }, false)), ["selected", "selected", "idle"]);
  const markup = render("multiple", { a: true, b: true }, true);
  assert.deepEqual(tones(markup), ["correct", "wrong", "missed"]);
  assert.deepEqual([...markup.matchAll(/lucide-(\w+) core-mcq-state-icon/g)].map((match) => match[1]), ["check", "x", "check"]);
  assert.match(markup, /aria-label="Antwortoption C: Dritte Aussage \(richtig, nicht gewählt\)"/);
});

test("a Kprim statement names its verdict and shows neither result nor solution before the answer is checked", () => {
  const markup = render("kprim", { a: false }, false);
  assert.deepEqual(tones(markup), ["idle", "idle", "idle"]);
  assert.doesNotMatch(markup, /Lösung|beurteilt|Nicht beantwortet|core-mcq-state-icon/);
  const groups = [...markup.matchAll(/role="radiogroup" aria-label="Aussage ([ABC])" aria-describedby="([^"]+)"/g)];
  assert.deepEqual(groups.map((match) => match[1]), ["A", "B", "C"]);
  for (const [index, match] of groups.entries()) assert.match(markup, new RegExp(`id="${match[2]}"[^>]*><div[^>]*>${options[index].label}<`));
  assert.equal(markup.match(/<\/svg>(?:Richtig|Falsch)<\/button>/g)?.length, 6, "visible names");
  assert.equal(markup.match(/tabindex="0"/g)?.length, 3, "one tab stop per statement");
  assert.match(markup, /aria-checked="true" tabindex="0"[^>]*><svg.*?<\/svg>Falsch/);
});

test("the resolved Kprim keeps the choice beside the solution and marks open statements only among answered ones", () => {
  const markup = render("kprim", { a: false, b: false }, true);
  assert.deepEqual(tones(markup), ["wrong", "correct", "idle"]);
  assert.deepEqual([...markup.matchAll(/Lösung: (\w+)/g)].map((match) => match[1]), ["richtig", "falsch", "richtig"]);
  assert.equal(markup.match(/aria-checked="true"/g)?.length, 2);
  assert.equal(markup.match(/Falsch beurteilt/g)?.length, 1);
  assert.equal(markup.match(/Richtig beurteilt/g)?.length, 1);
  assert.equal(markup.match(/Nicht beantwortet/g)?.length, 1);
  assert.equal(markup.match(/ disabled=""/g)?.length, 6);
  assert.doesNotMatch(render("kprim", {}, true), /Nicht beantwortet/);
});
