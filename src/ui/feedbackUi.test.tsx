import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusMessage, Toast } from "./feedbackUi.tsx";

test("StatusMessage maps every tone and keeps color-independent visible content", () => {
  for (const tone of ["info", "success", "warning", "error"] as const) {
    const markup = renderToStaticMarkup(<StatusMessage tone={tone}>{tone} message</StatusMessage>);
    assert.match(markup, new RegExp(`core-status-${tone}`));
    assert.match(markup, new RegExp(`${tone} message`));
    assert.match(markup, /aria-hidden="true"/);
    assert.doesNotMatch(markup, /role=/);
  }
});

test("StatusMessage owns polite and assertive announcement semantics", () => {
  const polite = renderToStaticMarkup(<StatusMessage tone="info" announce="polite">Bereit</StatusMessage>);
  const assertive = renderToStaticMarkup(<StatusMessage tone="error" announce="assertive">Fehler</StatusMessage>);
  assert.match(polite, /role="status"/);
  assert.match(polite, /aria-live="polite"/);
  assert.match(assertive, /role="alert"/);
  assert.doesNotMatch(assertive, /aria-live=/);
});

test("Toast announces success politely and lasts briefly without an action", () => {
  const markup = renderToStaticMarkup(<Toast onDismiss={() => undefined}>Stapel angelegt.</Toast>);

  assert.match(markup, /data-toast-region="true"/);
  assert.match(markup, /data-tone="success"/);
  assert.match(markup, /data-duration="short"/);
  assert.match(markup, /role="status"/);
  assert.match(markup, /aria-label="Meldung schließen"/);
  assert.match(markup, /Stapel angelegt\./);
});

test("Toast keeps an error until it is closed and announces it as an alert", () => {
  const markup = renderToStaticMarkup(<Toast tone="error" onDismiss={() => undefined}>Rückgängig fehlgeschlagen.</Toast>);

  assert.match(markup, /data-tone="error"/);
  assert.match(markup, /data-duration="until-closed"/);
  assert.match(markup, /role="alert"/);
  assert.doesNotMatch(markup, /aria-live=/);
});

test("Toast offers undo with its icon and other actions without it", () => {
  const undo = renderToStaticMarkup(<Toast onDismiss={() => undefined} undo={() => undefined}>Karte verschoben.</Toast>);
  assert.match(undo, /data-duration="long"/);
  assert.match(undo, /class="core-toast-action[^"]*"><svg[\s\S]*?<\/svg>Rückgängig<\/button>/);

  const action = renderToStaticMarkup(<Toast tone="info" onDismiss={() => undefined} action={{ label: "Bearbeiten", onAction: () => undefined }}>Lernbremse erreicht.</Toast>);
  assert.match(action, /data-tone="info"/);
  assert.match(action, /class="core-toast-action[^"]*">Bearbeiten<\/button>/);
});

test("Toast shortens a long name in quotes to one line and keeps the outcome", () => {
  const markup = renderToStaticMarkup(<Toast onDismiss={() => undefined}>„A. pancreatica magna • Ursprung: A. splenica • Verlauf: Zieht dorsal des Pankreasschwanzes nach kaudal“ mit 2 Karten gelöscht.</Toast>);
  assert.match(markup, /„A\. pancreatica magna • Ursprung…“ mit 2 Karten gelöscht\./);

  const short = renderToStaticMarkup(<Toast onDismiss={() => undefined}>Stapel „Europa“ unter „Welt-Hauptstädte“ verschoben.</Toast>);
  assert.match(short, /Stapel „Europa“ unter „Welt-Hauptstädte“ verschoben\./);

  const word = renderToStaticMarkup(<Toast onDismiss={() => undefined}>Import von „Ankiphil-Vorklinik-Anatomie-Makroskopie-Situs.apkg“ unterbrochen.</Toast>);
  assert.match(word, /Import von „Ankiphil-Vorklinik-Anatomie-Makrosko…“ unterbrochen\./);
});
