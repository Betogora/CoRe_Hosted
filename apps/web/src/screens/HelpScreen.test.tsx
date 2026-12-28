import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { appRouteToUrl, createViewRoute, HELP_TOPICS, parseAppRouteFromUrl, type HelpTopic } from "../appNavigation.ts";
import { projectAppRoute } from "../useAppNavigation.ts";
import { HelpScreen } from "./HelpScreen.tsx";
import { cardAfter, EXAMPLE_ANSWERS, GOOD_CONTACTS, YEARS_BY_TARGET } from "./help/exampleSchedule.ts";

const render = (topic: HelpTopic | null) => renderToStaticMarkup(<HelpScreen topic={topic} onSelectTopic={() => undefined} />);

test("the help shows its three parts, the example and a real link to each method", () => {
  const markup = render(null);

  assert.match(markup, /<h2[^>]*data-screen-heading[^>]*>Hilfe<\/h2>/);
  assert.doesNotMatch(markup, /Hilfe<\/button>/);
  assert.match(markup, /<nav[^>]*aria-label="Inhalt der Hilfe"[\s\S]*?aria-current="location"[^>]*>Beispielkarte<[\s\S]*?>Methoden<[\s\S]*?>Nachschlagen<[\s\S]*?<\/nav>/);
  for (const step of ["Aktiv abrufen", "Bewerten", "Wiederholen"]) assert.match(markup, new RegExp(`<h4[^>]*>[\\s\\S]{0,60}${step}</h4>`));
  assert.match(markup, /aria-pressed="true"[^>]*aria-label="Bewertung Gut: 44\sTage"/);
  assert.match(markup, /href="\/hilfe\?topic=active-recall"[\s\S]*?Warum ändert sich die Frage\?[\s\S]*?Content Variation[\s\S]*?href="\/hilfe\?topic=spaced-repetition"[\s\S]*?Warum werden die Abstände länger\?[\s\S]*?Spaced Repetition/);
  assert.equal(markup.match(/aria-expanded="false"/g)?.length, 5);
});

test("every address of the help leads to its page or opens its question", () => {
  const pages: Readonly<Record<HelpTopic, [title: string, content: RegExp]>> = {
    "active-recall": ["Content Variation", /Deine Originalkarte bleibt immer erhalten\./],
    varianten: ["Content Variation", /<h3 id="core-help-varianten"[^>]*>Wann bekomme ich eine Variante\?/],
    "spaced-repetition": ["Spaced Repetition", /Abstände bei einer neuen Karte, jedes Mal „Gut“/],
    planung: ["Spaced Repetition", /<h3 id="core-help-planung"[\s\S]*href="https:\/\/github\.com\/open-spaced-repetition\/awesome-fsrs\/wiki\/ABC-of-FSRS"/],
    pruefungssitzung: ["Hilfe", /id="core-help-pruefungssitzung"[^>]*aria-expanded="true"[\s\S]*Deine Aufgaben für heute bleiben bestehen\./],
    kartenverwaltung: ["Hilfe", /id="core-help-kartenverwaltung"[^>]*aria-expanded="true"[\s\S]*<code>is:due<\/code>/],
  };
  for (const topic of HELP_TOPICS) {
    const [title, content] = pages[topic];
    const markup = render(topic);
    assert.match(markup, new RegExp(`data-help-topic="${topic}"`));
    assert.match(markup, new RegExp(`<h2[^>]*data-screen-heading[^>]*>${title}</h2>`), topic);
    assert.match(markup, content, topic);
    assert.equal(/<nav[^>]*aria-label="Inhalt der Hilfe"/.test(markup), title === "Hilfe", topic);
  }
});

test("the examples of the help come from the scheduler at the default deck settings", () => {
  assert.deepEqual(GOOD_CONTACTS.map(({ span }) => `${span.value} ${span.unit}`), ["10 Min.", "4 Tage", "16 Tage", "44 Tage", "112 Tage"]);
  assert.deepEqual(GOOD_CONTACTS.slice(0, 4).map(({ variant }) => variant), [0, 1, 2, 3]);
  const card = cardAfter(EXAMPLE_ANSWERS);
  assert.equal(card.day, 20);
  assert.equal(card.outcomes.again.dueDays < 1, true);
  assert.deepEqual((["hard", "good", "easy"] as const).map((rating) => Math.round(card.outcomes[rating].dueDays)), [16, 44, 84]);
  assert.equal(Math.round(card.outcomes.good.recallAt(card.outcomes.good.dueDays)), 93);
  assert.deepEqual(YEARS_BY_TARGET.map(({ percent, days }) => [percent, days.length]), [[90, 3], [93, 4], [95, 6]]);
});

test("entry, topic and back are browser history entries with shareable URLs", () => {
  const entry = parseAppRouteFromUrl("/hilfe");
  assert.equal(projectAppRoute(entry).helpTopic, null);

  const topic = createViewRoute("hilfe", { helpTopic: "spaced-repetition" });
  assert.equal(appRouteToUrl(topic), "/hilfe?topic=spaced-repetition");
  assert.deepEqual(parseAppRouteFromUrl(appRouteToUrl(topic)), topic);
  assert.equal(projectAppRoute(parseAppRouteFromUrl("/hilfe?topic=spaced-repetition")).helpTopic, "spaced-repetition");

  assert.equal(appRouteToUrl(createViewRoute("hilfe")), "/hilfe");
  assert.equal(projectAppRoute(parseAppRouteFromUrl("/hilfe?topic=unbekannt")).helpTopic, null);
  assert.equal(projectAppRoute(parseAppRouteFromUrl("/lernen?topic=planung")).helpTopic, null);
});
