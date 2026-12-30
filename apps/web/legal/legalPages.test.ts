import assert from "node:assert/strict";
import test from "node:test";
import { LEGAL_PAGES } from "../src/ui/LegalLinks.tsx";
import { renderLegalPages } from "./legalPages.ts";

const operator = { name: "Erika <Muster>", address: "Musterweg 1, 12345 Musterstadt", email: "post@core.example" };

test("the app links exactly the pages that are built", () => {
  assert.deepEqual(Object.keys(renderLegalPages(operator)).map((file) => `/${file}`), LEGAL_PAGES.map(({ href }) => href));
});

test("the operator's details reach the pages escaped, with one line per part of the address", () => {
  const { "impressum.html": html } = renderLegalPages(operator);
  assert.match(html, /Erika &#60;Muster&#62;<br \/>Musterweg 1<br \/>12345 Musterstadt/);
  assert.match(html, /<a href="mailto:post@core\.example">post@core\.example<\/a>/);
  assert.doesNotMatch(html, /<mark>|class="draft"|noindex|\{\{/);
});

test("missing details stay visible as a draft and out of search engines", () => {
  for (const html of Object.values(renderLegalPages({ name: " ", address: " , " }))) {
    for (const label of ["Name", "Anschrift", "E-Mail-Adresse"]) assert.ok(html.includes(`<mark>[${label}]</mark>`));
    assert.match(html, /class="draft"/);
    assert.match(html, /<meta name="robots" content="noindex" \/>/);
  }
});

test("the pages need no request to another host and link each other", () => {
  for (const html of Object.values(renderLegalPages(operator))) {
    assert.doesNotMatch(html, /(?:src|url\(|@import)[=\s("']*https?:/);
    for (const { href } of LEGAL_PAGES) assert.ok(html.includes(`href="${href}"`));
  }
});
