import { decodeHTML } from "entities/lib/decode.js";
import { WORD_BREAK_TAG_PATTERN } from "./htmlSafety.ts";

/**
 * `stripSanitizedHtml` without a DOM, for workers: the same text as `textContent` of sanitized HTML, whose only `<`
 * starts a tag. As in the HTML parser, CR LF and CR become LF before tokenizing, character references decode within
 * one text run, also without a semicolon, and U+0000 is dropped.
 */
export function sanitizedHtmlText(html: string) {
  return html.replace(/\r\n?/g, "\n").replace(WORD_BREAK_TAG_PATTERN, " ").split(/<[^>]*>/).map((text) => decodeHTML(text)).join("").replace(/\0/g, "");
}
