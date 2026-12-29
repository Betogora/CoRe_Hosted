import { TARGET_ATTRIBUTE } from "./cardScriptProtocol.ts";

const INERT = `button:not([${TARGET_ATTRIBUTE}],:is(header,nav,.header) *)`;
const INERT_TAG = new RegExp(`<button\\b(?![^<>]*\\s${TARGET_ATTRIBUTE}=)`, "gi");

/**
 * The rule for answers that a card's script draws as buttons: neighbours that nothing listens to. They get the size of
 * CoRe's own options but keep their author's colours, by which a script may show the result. It stands after an author's
 * CSS, and only in a page with such buttons.
 */
export const deckOptionsCss = (html: string) => (html.match(INERT_TAG)?.length ?? 0) < 2 ? ""
  : `body #qa :is(${INERT}:has(+${INERT}),${INERT}+${INERT}){box-sizing:border-box;min-height:52px!important;padding:12px 16px!important;border-radius:12px!important;font-size:17px!important;line-height:26px!important;cursor:default}`;
