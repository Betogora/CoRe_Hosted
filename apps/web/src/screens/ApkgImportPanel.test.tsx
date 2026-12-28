import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createApkgImportPreview, type ApkgImportPreview } from "../apkgImport.ts";
import { createEmptyApkgImportSession, type ApkgImportSession } from "../apkgImportSession.ts";
import { createCoreDeck } from "#core/coreModel.ts";
import { ApkgImportPanel } from "./ApkgImportPanel.tsx";

async function fixturePreview(path: string): Promise<ApkgImportPreview> {
  const bytes = await readFile(new URL(`../../../../fixtures/apkg/${path}`, import.meta.url));
  return createApkgImportPreview(new File([bytes], path.split("/").at(-1)!));
}

function renderPanel(session: ApkgImportSession, props: Partial<React.ComponentProps<typeof ApkgImportPanel>> = {}) {
  return renderToStaticMarkup(
    <ApkgImportPanel
      decks={[]}
      workflow={{} as React.ComponentProps<typeof ApkgImportPanel>["workflow"]}
      session={session}
      onSessionChange={() => undefined}
      isSessionCurrent={() => true}
      onResetSession={() => undefined}
      onCompleted={() => undefined}
      onTextFile={() => undefined}
      {...props}
    />,
  );
}

function previewSession(preview: ApkgImportPreview, overrides: Partial<ApkgImportSession> = {}): ApkgImportSession {
  const file = new File([], preview.fileName);
  return {
    ...createEmptyApkgImportSession(),
    selectedFile: file,
    job: { fileName: preview.fileName, fileSize: preview.fileSize, status: "preview", warnings: [], errors: [] },
    preview,
    ...overrides,
  };
}

test("die Übernahme zeigt einen Balken ohne interne Schritte", async () => {
  const preview = await fixturePreview("matrix/standard-latest.apkg");
  const markup = renderPanel(previewSession(preview, {
    job: { fileName: preview.fileName, fileSize: preview.fileSize, status: "committing", warnings: [], errors: [] },
    isParsing: true,
    phaseProgress: { phase: "committing", percent: 40 },
  }));

  assert.match(markup, /role="progressbar" aria-label="Übernahme von standard-latest\.apkg" aria-valuemin="0" aria-valuemax="100" aria-valuenow="40"/);
  assert.match(markup, />40 %</);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>[\s\S]*?Import übernehmen/);
  assert.doesNotMatch(markup, /Importstatus|Cloud|Medien werden synchronisiert/);
});

test("die Vorschau zeigt eine Zahlenzeile, eine blätterbare Beispielkarte mit ihrem Notiztyp und die übrigen zugeklappt", async () => {
  const preview = await fixturePreview("matrix/standard-latest.apkg");
  const markup = renderPanel(previewSession(preview));

  assert.match(markup, />Matrix Standard</);
  assert.match(markup, />Import übernehmen</);
  const { imported, notetypes } = preview.report;
  assert.match(markup, new RegExp(`data-testid="apkg-metrics">${imported.cards} Karten, ${imported.decks} Stapel, keine Medien<`));
  const shown = notetypes.find((notetype) => notetype.ankiNotetypeId === preview.samples[0].noteTypeSource!.ankiNotetypeId)!;
  assert.match(markup, new RegExp(`Notiztyp <span[^>]*>${shown.name}</span>`));
  assert.match(markup, new RegExp(`<details class="core-disclosure[^"]*"><summary[^>]*>[\\s\\S]*?Alle ${notetypes.length} Notiztypen</summary>`));
  assert.doesNotMatch(markup, /Originalkarte|apkg-notices|Nur beim Bearbeiten sichtbar/);
  assert.match(markup, /<h3 id="[^"]+" class="core-heading-2 text-core-text">Vorschau<\/h3>/);
  assert.match(markup, /aria-label="Vorige Karte"[^>]*disabled=""|disabled=""[^>]*aria-label="Vorige Karte"/);
  assert.match(markup, />1 von 3</);
  assert.doesNotMatch(markup, /Warnung/);
});

test("die Vorschau zeigt CoRe-Schalter und Umfang immer; ein Reimport beginnt mit der Einstellung des vorhandenen Stapels", async () => {
  const preview = await fixturePreview("matrix/standard-latest.apkg");
  const switchOf = (markup: string) => /<input[^>]*aria-label="CoRe"[^>]*>|<button[^>]*aria-label="CoRe"[^>]*>/.exec(markup)?.[0] ?? "";
  const scopeOf = (markup: string) => [...markup.matchAll(/<button[^>]*>(?=Nächste Karten|Alle fälligen)/g)].map(([tag]) => tag);
  const fresh = renderPanel(previewSession(preview));
  assert.match(switchOf(fresh), /checked/);
  assert.equal(scopeOf(fresh).length, 2);
  assert.match(scopeOf(fresh)[0], /aria-pressed="true"/);
  assert.doesNotMatch(scopeOf(fresh).join(""), /disabled/);

  const existing = createCoreDeck({ id: "deck", name: "Matrix Standard", source: "anki-apkg", ankiDeckId: preview.ankiDeckIds[0], deckSettings: { coreMode: "off" } });
  const off = renderPanel(previewSession(preview), { decks: [existing] });
  assert.doesNotMatch(switchOf(off), /checked=""/);
  assert.equal(scopeOf(off).filter((tag) => tag.includes('disabled=""')).length, 2, "ausgeschaltet bleibt der Umfang sichtbar, aber gesperrt");
  assert.match(switchOf(renderPanel(previewSession(preview, { coreMode: "on" }), { decks: [existing] })), /checked=""/, "die eigene Wahl geht vor");
});

test("fehlende Medien stehen einmal als Hinweis mit ihrem Notiztyp da, übrige Warnungen zugeklappt", async () => {
  const preview = await fixturePreview("matrix/media-latest.apkg");
  const media = renderPanel(previewSession(preview));
  assert.match(media, /Im Paket fehlt 1 Datei\. Auf manchen Karten kann deshalb Bild oder Ton fehlen\./);
  assert.equal((media.match(/Im Paket fehlt/g) ?? []).length, 1);
  const affected = preview.report.notetypes.find((notetype) => notetype.missingMedia.length)!;
  assert.ok(media.includes(`Betroffen: „${affected.name}“`));
  assert.doesNotMatch(media, /1 Warnung/);
  const warned = renderPanel(previewSession({ ...preview, report: { ...preview.report, warnings: [{ message: "2 Karten wurden neu abgeleitet.", notetypes: [] }] } }));
  assert.match(warned, /<details(?![^>]* open)[^>]*><summary[^>]*>[\s\S]*?1 Warnung<\/summary>[\s\S]*?<li>2 Karten wurden neu abgeleitet\.<\/li>/);
  assert.equal((warned.match(/core-status-warning/g) ?? []).length, 1, "ein Kasten für alle Hinweise");
});

test("viele betroffene Notiztypen stehen vollständig hinter ihrer Zahl", async () => {
  const preview = await fixturePreview("matrix/media-latest.apkg");
  const [notetype] = preview.report.notetypes;
  const names = Array.from({ length: 12 }, (_, index) => `Medizin Examen Block ${index + 1}`);
  const markup = renderPanel(previewSession({ ...preview, report: { ...preview.report, notetypes: names.map((name, index) => ({ ...notetype, ankiNotetypeId: `${index}`, name, missingMedia: ["fehlt.png"] })) } }));
  const notice = /data-testid="apkg-notices">([\s\S]*?)<\/details>/.exec(markup)![1];
  assert.match(notice, /<details(?![^>]* open)[^>]*>[\s\S]*?12 betroffene Notiztypen<\/summary>/);
  assert.deepEqual([...notice.matchAll(/<li>([^<]+)<\/li>/g)].map(([, name]) => name), names);
});

test("Feldlisten-Rückfälle stehen als eine Summe über alle Notiztypen da", async () => {
  const preview = await fixturePreview("world-capitals.apkg");
  const [notetype] = preview.report.notetypes;
  const markup = renderPanel(previewSession({
    ...preview,
    report: {
      ...preview.report,
      notetypes: [{ ...notetype, translator: { id: "field-list", version: 1 }, fallbackNotes: 2 }, { ...notetype, ankiNotetypeId: `${notetype.ankiNotetypeId}-b`, fallbackNotes: 1 }],
    },
  }));

  assert.equal((markup.match(/zeigt CoRe die Felder als Liste/g) ?? []).length, 1);
  assert.match(markup, /Bei 3 Inhalten zeigt CoRe die Felder als Liste\./);
});

test("ein Analysefehler wird als Alarm ohne Vorschau angezeigt", () => {
  const markup = renderPanel({
    ...createEmptyApkgImportSession(),
    selectedFile: new File([], "gross.apkg"),
    job: { fileName: "gross.apkg", fileSize: 0, status: "error", warnings: [], errors: ["Die Datei ist zu groß (höchstens 2 GB). Exportiere in Anki einzelne Stapel."] },
  });

  assert.match(markup, /role="alert"[^>]*><p>Die Datei ist zu groß \(höchstens 2 GB\)\. Exportiere in Anki einzelne Stapel\.<\/p>/);
  assert.equal((markup.match(/>Fehlgeschlagen</g) ?? []).length, 1);
  assert.doesNotMatch(markup, /Import übernehmen/);
});

test("eine laufende Analyse lässt sich abbrechen und endet ohne übernommene Karten", () => {
  const file = { name: "gross.apkg", size: 900_000_000 } as File;
  const analyzing = renderPanel({
    ...createEmptyApkgImportSession(),
    selectedFile: file,
    job: { fileName: file.name, fileSize: file.size, status: "parsing", warnings: [], errors: [] },
    isParsing: true,
    analysisAbort: new AbortController(),
    phaseProgress: { phase: "analyzing", percent: 25 },
  });
  assert.match(analyzing, /aria-label="Analyse abbrechen"/);
  assert.match(analyzing, /role="progressbar" aria-label="Analyse von gross\.apkg"[^>]*aria-valuenow="25"/);

  const cancelled = renderPanel({
    ...createEmptyApkgImportSession(),
    selectedFile: file,
    job: { fileName: file.name, fileSize: file.size, status: "cancelled", warnings: [], errors: [] },
  });
  assert.match(cancelled, /Abgebrochen\. Es wurden keine Karten importiert\./);
  assert.match(cancelled, />Abgebrochen</);
  assert.doesNotMatch(cancelled, /aria-label="Analyse abbrechen"/);
});

test("ein unterbrochener Import wird vor der Dateiauswahl gemeldet", () => {
  const interruptedImport = { fileName: "Anki.apkg", fileSize: 1_234, deckIds: ["deck"], cardCount: 2_500, committedCards: 1_000 };
  const markup = renderPanel(createEmptyApkgImportSession(), { interruptedImport });
  assert.match(markup, /1\.000 von 2\.500 Karten importiert\. Wähle „Anki\.apkg“ erneut, um die übrigen zu importieren\./);

  const running = renderPanel({ ...createEmptyApkgImportSession(), selectedFile: new File([], "Anki.apkg"), isParsing: true, job: { fileName: "Anki.apkg", fileSize: 0, status: "parsing", warnings: [], errors: [] } }, { interruptedImport });
  assert.doesNotMatch(running, /um die übrigen zu importieren/);
});
