import assert from "node:assert/strict";
import test from "node:test";
import type React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuthGateScreen, authFieldErrors } from "./AuthGateScreen.tsx";

test("auth gate exposes named fields, a busy state and a non-duplicated alert region", () => {
  const markup = renderToStaticMarkup(
    <AuthGateScreen
      busy
      message="E-Mail oder Passwort stimmt nicht."
      messageType="alert"
      onSignIn={() => undefined}
    />,
  );

  assert.match(markup, /<form[^>]*aria-busy="true"/);
  assert.match(markup, />E-Mail</);
  assert.match(markup, />Passwort</);
  assert.match(markup, /<h2 class="sr-only">Login<\/h2>/);
  assert.match(markup, /Anmelden läuft/);
  assert.doesNotMatch(markup, /<button[^>]*type="button"[^>]*>\s*Anmelden\s*<\/button>/);
  assert.equal(markup.match(/<input\b[^>]*class="core-field/g)?.length, 2);
  assert.match(markup, /role="alert"/);
  assert.doesNotMatch(markup, /aria-live="assertive"/);
  assert.match(markup, /<main class="core-centered-viewport grid min-h-dvh/);
  assert.match(markup, /<div class="mb-8 text-center"><img src="\/core-brain\.svg" alt="" class="core-auth-mascot mx-auto mb-6 w-auto"\/><h1 class="core-auth-wordmark"><span class="font-bold text-core-text">Co<span class="text-core-action">Re<\/span><\/span><\/h1>/);
  assert.match(markup, /<div class="mt-4 flex flex-wrap justify-center gap-2">/);
  assert.doesNotMatch(markup, /core-auth-(?:shell|frame|heading)|rounded-\[22px\]|backdrop-blur-xl/);
  assert.match(markup, /<div class="core-auth-panel">/);
  assert.doesNotMatch(markup, /core-surface|rounded-panel/);
  assert.match(markup, /<button type="submit"[^>]*class="core-action-primary">Anmelden läuft<\/button>/);
});

test("auth gate names every further mode with a visible heading in the same panel-free form", () => {
  const markup = renderToStaticMarkup(<AuthGateScreen recoveryMode onUpdatePassword={() => undefined} />);
  assert.match(markup, /<div class="core-auth-panel"><h2 class="mb-5 core-heading-2[^"]*">Neues Passwort setzen<\/h2>/);
  assert.match(markup, /<button type="submit"[^>]*class="core-action-primary">Passwort speichern<\/button>/);
  assert.doesNotMatch(markup, /lucide-mail/);
  assert.match(markup, /<button[^>]*aria-label="Passwort anzeigen"/);
});

test("every mode of the auth gate links the legal pages", () => {
  for (const recoveryMode of [false, true]) {
    const markup = renderToStaticMarkup(<AuthGateScreen recoveryMode={recoveryMode} />);
    for (const page of ["impressum", "datenschutz"]) assert.match(markup, new RegExp(`<a href="/${page}\\.html" target="_blank" rel="noopener"`));
  }
});

test("the login offers only the configured providers, and none while a new password is set", () => {
  const offered = (props: React.ComponentProps<typeof AuthGateScreen>) => [...renderToStaticMarkup(<AuthGateScreen {...props} />).matchAll(/data-provider="(\w+)"/g)].map(([, provider]) => provider);
  assert.deepEqual(offered({}), []);
  assert.deepEqual(offered({ providers: ["google"] }), ["google"]);
  assert.deepEqual(offered({ providers: ["google", "apple"], recoveryMode: true }), []);
});

test("auth fields report in German what keeps the form from being sent, only for the fields shown", () => {
  const shown = { needsEmail: true, needsPassword: true, needsRepeat: false };
  assert.deepEqual(authFieldErrors({ email: "", password: "", passwordRepeat: "", ...shown }), {
    email: "Gib deine E-Mail-Adresse ein.",
    password: "Gib dein Passwort ein.",
  });
  assert.deepEqual(authFieldErrors({ email: "lea", password: "kurz", passwordRepeat: "", ...shown }), {
    email: "Gib eine gültige E-Mail-Adresse ein.",
    password: "Das Passwort braucht mindestens 8 Zeichen.",
  });
  assert.deepEqual(authFieldErrors({ email: " lea@example.org ", password: "langes Passwort", passwordRepeat: "", ...shown }), {});
  assert.deepEqual(authFieldErrors({ email: "", password: "", passwordRepeat: "", needsEmail: true, needsPassword: false, needsRepeat: false }), { email: "Gib deine E-Mail-Adresse ein." });
  assert.deepEqual(authFieldErrors({ email: "", password: "langes Passwort", passwordRepeat: "", needsEmail: false, needsPassword: true, needsRepeat: true }), { passwordRepeat: "Wiederhole das Passwort." });
});
