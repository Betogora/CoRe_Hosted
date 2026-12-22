import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FeedbackButton } from "./FeedbackButton.tsx";
import { FeedbackEntryContext } from "./feedbackEntry.ts";

test("der Feedback-Knopf erscheint nur, wo ein Konto Feedback senden kann", () => {
  assert.equal(renderToStaticMarkup(<FeedbackButton />), "");
  const markup = renderToStaticMarkup(<FeedbackEntryContext.Provider value={() => undefined}><FeedbackButton /></FeedbackEntryContext.Provider>);
  assert.match(markup, /<button[^>]*aria-label="Feedback"/);
});
