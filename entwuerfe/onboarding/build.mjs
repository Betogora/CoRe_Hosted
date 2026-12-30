/* Baut aus den Quellen in diesem Ordner eine eigenständige HTML-Datei: node build.mjs <Zieldatei> */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const HIER = import.meta.dirname, ziel = process.argv[2];
if (!ziel) throw new Error("Zieldatei fehlt: node build.mjs <Zieldatei>");
const lies = (name) => readFileSync(join(HIER, name), "utf8").replaceAll("\r\n", "\n");
const base64 = (name) => readFileSync(join(HIER, name)).toString("base64");
const huelle = (titel, css, js) => `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titel}</title><style>${css}</style></head><body><script>${js}</script></body></html>`;

/** Die Schrift bleibt in den Ansichten ein Platzhalter; die Seite setzt ihre eigene ein, damit sie nur einmal in der Datei steht. */
const ansicht = (geraet) => huelle("Onboarding", lies("ansicht.css") + lies(`ansicht-${geraet}.css`),
  ["figuren", "bewegung", "personen", "campus", "dinge", "fragen", "ansichten", "modus", `masse-${geraet}`, "buehne", "bausteine", `unterwegs-${geraet}`, "reise", `start-${geraet}`].map((n) => lies(n + ".js")).join(""));
const alsText = (html) => JSON.stringify(html).replaceAll("<", "\\u003c");
const seiten = `const SEITEN = { handy: ${alsText(ansicht("handy"))}, laptop: ${alsText(ansicht("laptop"))} };\n`;
const bilder = existsSync(join(HIER, "bilder.json")) ? JSON.parse(lies("bilder.json")) : {};
const js = seiten + ["figuren", "bewegung", "personen", "campus", "fragen", "seite", "pfad"].map((n) => lies(n + ".js")).join("");

let html = huelle("CoRe Onboarding", lies("seite.css").replace("@@SCHRIFT@@", () => base64("manrope-lateinisch.woff2")), js);
for (const [marke, datei] of Object.entries(bilder)) html = html.replaceAll(`@@${marke}@@`, () => `data:image/webp;base64,${base64(datei)}`);
mkdirSync(dirname(resolve(ziel)), { recursive: true });
writeFileSync(ziel, html);
