import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createDeckLearningSettingsDraft, type DeckLearningSettingsDraft } from "#core/settingsDraft.ts";
import { LearningSettingsPanel } from "./LearningSettingsPanel.tsx";

function renderPanel(draft: DeckLearningSettingsDraft) {
  return (["daily", "scheduler"] as const).map((section) => renderToStaticMarkup(
    <LearningSettingsPanel section={section} draft={draft} profiles={[]} defaultProfileName="Biologie" onProfilesChange={() => undefined} onDraftChange={() => undefined} onApplyProfile={() => true} />,
  )).join("");
}

test("each call renders exactly the requested section", () => {
  const draft = createDeckLearningSettingsDraft({});
  const daily = renderToStaticMarkup(<LearningSettingsPanel section="daily" draft={draft} profiles={[]} defaultProfileName="Biologie" onProfilesChange={() => undefined} onDraftChange={() => undefined} onApplyProfile={() => true} />);
  assert.match(daily, /id="deck-daily-profiles"/);
  assert.doesNotMatch(daily, /id="deck-scheduler-core"/);
});

function segmentGroup(html: string, label: string) {
  const start = html.indexOf(`aria-label="${label}"`);
  return html.slice(start, html.indexOf("</div>", start));
}

test("learning settings render as rows without boxed panels", () => {
  const html = renderPanel(createDeckLearningSettingsDraft({}));

  assert.ok((html.match(/class="core-settings-row"/g)?.length ?? 0) >= 11);
  assert.doesNotMatch(html, /core-surface-raised|rounded-panel|bg-core-subtle p-4/);
  assert.doesNotMatch(html, /core-settings-row-hint/, "Erklärungen stehen hinter dem Hinweis, nicht unter dem Titel");
  for (const testId of ["learning-settings-bury-new", "learning-settings-bury-review", "learning-settings-bury-interday"]) assert.match(html, new RegExp(`type="checkbox" role="switch" data-testid="${testId}"`));
  assert.match(html, /<legend[^>]*>.*?>Verwandte Karten am selben Tag<\/span><button type="button" aria-label="Hinweis: Verwandte Karten am selben Tag"/, "die Gruppe erklärt sich über den Hinweis an ihrer Überschrift");
});

test("the learning profile is one row with the selection, its apply action and a menu", () => {
  const draft = createDeckLearningSettingsDraft({});
  const html = renderPanel(draft);
  const row = html.slice(html.indexOf('data-testid="learning-profile-row"'), html.indexOf(">Tagesrunde</h3>"));
  assert.match(row, /aria-label="Lernprofil"[^>]*data-testid="learning-profile-select"/);
  assert.match(row, /aria-label="Weitere Aktionen für Lernprofile"/);
  assert.equal(row.match(/<button/g)?.length, 4, "Hinweis, Auswahl, Anwenden und Menü");
  assert.doesNotMatch(row, /<input|Neuere Fassung/);

  const applied = renderPanel({ ...draft, learningProfileSource: { id: "builtin:standard", contentVersion: 0 } });
  assert.match(applied, /role="status"[^>]*>Neuere Fassung</, "eine ältere angewandte Fassung ist markiert");
  assert.doesNotMatch(applied, /Herkunft:/);
});

test("preset choices mark the stored preset and show its value", () => {
  const html = renderPanel(createDeckLearningSettingsDraft({ variantThresholdDays: 21, maxActiveVariantsPerCard: 2 }));

  assert.match(segmentGroup(html, "Haltbarkeit für Varianten"), /aria-pressed="true"[^>]*>21 Tage</);
  assert.match(segmentGroup(html, "Aktive Varianten pro Karte"), /aria-pressed="true"[^>]*>2</);
  assert.match(segmentGroup(html, "Lernschritte"), /aria-pressed="true"[^>]*>Standard</);
  assert.match(html, />1 → 10 Min\.</);
  assert.match(html, /data-testid="learning-settings-steps"><span class="core-settings-row-value[^"]*">1 → 10 Min\.<\/span><div role="group" aria-label="Lernschritte"/, "der Wert steht links vor der rechtsbündigen Auswahl");
});

test("stored values outside the presets stay visible as own values", () => {
  const html = renderPanel(createDeckLearningSettingsDraft({ variantThresholdDays: 14, maxActiveVariantsPerCard: 5, schedulerProfile: { learningStepsMinutes: [2, 20] } }));

  for (const label of ["Haltbarkeit für Varianten", "Aktive Varianten pro Karte", "Lernschritte"]) assert.doesNotMatch(segmentGroup(html, label), /aria-pressed="true"/);
  assert.match(html, />Eigene: 14 Tage</);
  assert.match(html, />Eigene: 5</);
  assert.match(html, />Eigene: 2 → 20 Min\.</);
});

test("the example day of the first variant follows the retention target and the threshold", () => {
  const day = (desiredRetention: number, variantThresholdDays: number) => renderPanel(createDeckLearningSettingsDraft({ variantThresholdDays, schedulerProfile: { desiredRetention } })).match(/data-testid="learning-settings-first-variant"[^>]*>([^<]*)</)?.[1];
  assert.deepEqual([day(0.9, 21), day(0.93, 21), day(0.93, 60)], ["nach etwa 53 Tagen", "nach etwa 20 Tagen", "nach etwa 64 Tagen"]);
});

test("a high retention target warns in the row text instead of an alert", () => {
  const draft = createDeckLearningSettingsDraft({});
  const html = renderPanel({ ...draft, schedulerProfile: { ...draft.schedulerProfile, desiredRetention: 0.98 } });

  assert.match(html, /aria-valuetext="98 %"/);
  assert.match(html, /Über 97 % werden es sehr viele Wiederholungen\./);
  assert.doesNotMatch(html, /role="alert"/);
});
