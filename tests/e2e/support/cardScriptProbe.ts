import type { CardScriptInput } from "#core/cardScriptProtocol.ts";

const code = `p.textContent = [Math.random(), Date.now(), new Date().toString(), performance.now(), new Date(2026, 6, 1).getTimezoneOffset(), navigator.language, navigator.userAgent, innerWidth, [3, 1, 2].sort(() => Math.random() - 0.5), (0.1 + 0.2) ** 0.5, Math.sin(1e6), Math.exp(1.1), (0 / 0).toString(), Object.keys(window).length].join("|")`;
const page = `<p id="p"></p><script>${code}</script>`;

/** A card that shows everything in which devices, languages and browsers differ. */
export const cardScriptProbe: CardScriptInput = { question: page, answer: page, css: "", ordinal: 1, night: false, seed: "karte:0", media: [], files: {}, unstored: [], events: [] };
/** Start of the SHA-256 over its result as JSON: the same in Node, Chromium and WebKit. */
export const CARD_SCRIPT_PROBE_HASH = "f6a3666b4d315b77";
