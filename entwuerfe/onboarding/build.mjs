/* Baut aus den Quellen in diesem Ordner eine eigenständige HTML-Datei: node build.mjs <Zieldatei>. Die App holt sich eine einzelne Ansicht über `einzelansicht`. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const HIER = import.meta.dirname;
const lies = (name) => readFileSync(join(HIER, name), "utf8").replaceAll("\r\n", "\n");
const base64 = (name) => readFileSync(join(HIER, name)).toString("base64");
const huelle = (titel, css, js) => `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titel}</title><style>${css}</style></head><body><script>${js}</script></body></html>`;
const js = (...namen) => namen.map((name) => lies(name + ".js")).join("");
const mitSchrift = (html) => html.replace("@@SCHRIFT@@", () => base64("manrope-lateinisch.woff2"));

const ansicht = (geraet) => huelle("Onboarding", lies("ansicht.css") + lies("tour.css") + lies(`ansicht-${geraet}.css`),
  js("figuren", "bewegung", "personen", "campus", "dinge", "fragen", "ansichten", `masse-${geraet}`, "buehne", "bausteine", "tour", `unterwegs-${geraet}`, "reise", `start-${geraet}`));

/** @param {"handy" | "laptop"} geraet */
export const einzelansicht = (geraet) => mitSchrift(ansicht(geraet));

/** Die Schrift bleibt in den Ansichten ein Platzhalter; die Seite setzt ihre eigene ein, damit sie nur einmal in der Datei steht. */
function vergleichsseite() {
  const alsText = (html) => JSON.stringify(html).replaceAll("<", "\\u003c");
  const seiten = `const SEITEN = { handy: ${alsText(ansicht("handy"))}, laptop: ${alsText(ansicht("laptop"))} };\n`;
  const html = mitSchrift(huelle("CoRe Onboarding", lies("seite.css"), seiten + js("fragen", "seite", "pfad")));
  return Object.entries(JSON.parse(lies("bilder.json"))).reduce((text, [marke, datei]) => text.replaceAll(`@@${marke}@@`, () => `data:image/webp;base64,${base64(datei)}`), html);
}

if (import.meta.main) {
  const ziel = process.argv[2];
  if (!ziel) throw new Error("Zieldatei fehlt: node build.mjs <Zieldatei>");
  mkdirSync(dirname(resolve(ziel)), { recursive: true });
  writeFileSync(ziel, vergleichsseite());
}
