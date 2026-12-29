import assert from "node:assert/strict";
import test from "node:test";
import { deckOptionsCss } from "./deckOptions.ts";

test("only a page with several buttons that nothing listens to gets the size of CoRe's options", () => {
  assert.match(deckOptionsCss('<button class="opt">Insulin</button><button class="opt">Cortisol</button>'), /min-height:52px!important/);
  assert.equal(deckOptionsCss('<button class="opt">Insulin</button>'), "");
  assert.equal(deckOptionsCss('<button data-core-target="0">Tipp</button><button class="x" data-core-target="1">Klinik</button>'), "");
  assert.equal(deckOptionsCss("<p>Ohne Knöpfe</p>"), "");
});

test("the rule leaves an author's colours alone, by which a script may show the result", () => {
  assert.doesNotMatch(deckOptionsCss("<button>A</button><button>B</button>"), /(?:color|background|border)\s*:/);
});
