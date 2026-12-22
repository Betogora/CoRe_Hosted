import { globSync, readdirSync, readFileSync } from "node:fs";
import { markdownAnchor } from "./docsSite.ts";

export function assembleSpecs(files: Record<string, string>) {
  const anchors = new Map<string, string>();
  const chapters = Object.entries(files).map(([file, source]) => {
    const title = source.match(/^## (\d+)\. (.+)$/m);
    if (!title || !source.startsWith(title[0]) || source.match(/^## /gm)?.length !== 1) {
      throw new Error(`${file}: genau ein nummeriertes Kapitel erwartet`);
    }
    const links = [...source.matchAll(/^#{2,3} (.+)$/gm)].map(([, heading]) => {
      const id = markdownAnchor(heading);
      if (anchors.has(id)) throw new Error(`${file}: doppelter Anker ${id} in ${anchors.get(id)}`);
      anchors.set(id, file);
      return `[${heading}](specs/${file}#${id})`;
    });
    if (links.length < 2) throw new Error(`${file}: Fachabschnitte fehlen`);
    return { file, source, order: Number(title[1]), links };
  }).sort((a, b) => a.order - b.order);
  const index = ["# Specs", "Automatisch erzeugter Themenindex. Änderungen im verlinkten Kapitel vornehmen. [Pflegeregeln](README.md#pflege-der-specs)"];
  const contents = chapters.map(({ file, source, order, links }, i) => {
    if (order !== i + 1) throw new Error(`${file}: Kapitel ${i + 1} erwartet`);
    index.push(`## ${links[0]}\n\n${links.slice(1).join(" / ")}`);
    return source.trim().replace(/\]\(([^)]+)\)/g, (match, href: string) => {
      if (href.startsWith("../")) return `](${href.slice(3)})`;
      if (/^[a-z]+:/i.test(href)) return match;
      const [target, id] = href.split("#");
      if (anchors.get(id) !== (target || file)) throw new Error(`${file}: ungültiger Fachverweis ${href}`);
      return `](#${id})`;
    });
  });
  return { anchors, index: index.join("\n\n") + "\n", markdown: ["# Specs", ...contents].join("\n\n") + "\n" };
}

export function readSpecs() {
  const files = readdirSync("docs/specs").filter((file) => file.endsWith(".md"));
  return assembleSpecs(Object.fromEntries(files.map((file) => [file, readFileSync(`docs/specs/${file}`, "utf8").replace(/\r\n?/g, "\n")])));
}

export function checkTopicLinks(source: string, anchors: Map<string, string>) {
  for (const [, file, id] of source.matchAll(/\]\((?:\.\/)?specs\/([^)#]+)#([^)]+)\)/g)) {
    if (anchors.get(id) !== file) throw new Error(`Ungültiger Fachverweis specs/${file}#${id}`);
  }
}

export function longSections(source: string) {
  return source.split(/(?=^#{1,6} )/m).flatMap((section) => {
    const [title, ...body] = section.split("\n");
    const words = body.join(" ").match(/\S+/g)?.length ?? 0;
    return words > 600 ? [`${title} (${words} Wörter)`] : [];
  });
}

export function missingModules(source: string) {
  return [...source.matchAll(/^\| (`[^|]+) \|/gm)].flatMap(([, owners]) =>
    [...owners.matchAll(/`([^`]+)`/g)].map(([, file]) => file)
      .filter((file) => !globSync([file, `{apps/web,packages/core,packages/data}/src/${file}`]).length));
}
