export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|#39|apos);/gi, (_match, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" })[name.toLowerCase()]!)
    .replace(/&#(x[\da-f]+|\d+);/gi, (match, number: string) => {
      const code = number[0].toLowerCase() === "x" ? Number.parseInt(number.slice(1), 16) : Number(number);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    });
}
