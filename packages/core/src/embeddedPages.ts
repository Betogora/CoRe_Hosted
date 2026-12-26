import { decodeHtmlEntities } from "./htmlEntities.js";

// Neither runs on past the next tag, so that a field full of beginnings takes no longer than any other. Other tags are
// taken whole: code in one of their attributes is no frame of the card.
const TAG = /<[a-z](?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'<>])*>/;
const FRAME = new RegExp(`<iframe\\b((?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'<>])*)>[^]*?(?:</iframe\\s*>|$)|${TAG.source}`, "gi");
/** The code of a frame that was pasted as text; what stands as code stays. */
const MASKED_FRAME = new RegExp(`${/<(pre|code)\b[\s\S]*?(?:<\/\1\s*>|$)|&lt;iframe\b((?:(?!&lt;)[\s\S]){1,4000}?)&gt;(?:(?:(?!&lt;)[\s\S]){0,1000}&lt;\/iframe\s*&gt;)?/.source}|${TAG.source}`, "gi");
const VIDEO_HOST = /^(?:www\.|m\.)?youtube(?:-nocookie)?\.com$/;

const attribute = (attributes: string, name: string) => {
  // One after the other: a title may hold what looks like an address.
  const match = [...attributes.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].find((found) => found[1].toLowerCase() === name);
  return decodeHtmlEntities(match?.[2] ?? match?.[3] ?? match?.[4] ?? "").trim();
};

// A colon or brace could end a deletion around the link.
const escaped = (text: string) => text.replace(/[&<>"'{}:[\]\\]/g, (character) => `&#${character.charCodeAt(0)};`);
/** Nor may an address hold what begins a sound, a formula or a deletion. */
const address = (url: URL) => url.href.replace(/&/g, "&amp;").replace(/["[\]\\{}]|:(?=:)|(?<=:):/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

/** The page on which YouTube shows a video that it would embed, from the same second on. */
function videoPage(url: URL): URL | null {
  const [, id] = VIDEO_HOST.test(url.hostname) ? /^\/(?:embed|v)\/([\w-]+)\/?$/.exec(url.pathname) ?? [] : [];
  if (!id) return null;
  const list = url.searchParams.get("list");
  const page = new URL("https://www.youtube.com/watch");
  if (id === "videoseries") {
    if (!list) return null;
    page.pathname = "/playlist";
    page.searchParams.set("list", list);
    return page;
  }
  page.searchParams.set("v", id);
  const start = /^\d+/.exec(url.searchParams.get("start") ?? "")?.[0];
  if (start && Number(start)) page.searchParams.set("t", `${start}s`);
  return page;
}

function link(attributes: string, masked: boolean): string | null {
  const source = attribute(attributes, "src");
  let url: URL;
  try { url = new URL(source.startsWith("//") ? `https:${source}` : source); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const video = videoPage(url);
  // Other code shown as text may be what the card teaches.
  if (masked && !video) return null;
  const title = attribute(attributes, "title").replace(/\s+/g, " ").slice(0, 200);
  const named = title && !/^(?:youtube|vimeo)?\s*(?:video)?\s*(?:player)?$/i.test(title) ? `: ${title}` : "";
  const label = video ? `Video auf YouTube ansehen${named}` : `Webinhalt auf ${url.hostname} öffnen${named}`;
  return `<a href="${address(video ?? url)}">${escaped(label)}</a>`;
}

/**
 * Pages that an author embedded, as links to them: a frame would load by itself and see who learns when. One without an
 * address on the web stays for the sanitizer, which drops it. Before the card's scripts run, `scripted`, one that has a
 * name for them stays too: they would look for a frame, and without one the card would come out half.
 */
export function linkEmbeddedPages(html: string, scripted = false): string {
  if (!/iframe/i.test(html)) return html;
  return html.replace(FRAME, (frame, attributes?: string) => (attributes === undefined || (scripted && /(?:^|[\s"'])(?:id|class|name)\s*=/i.test(attributes)) ? null : link(attributes, false)) ?? frame)
    .replace(MASKED_FRAME, (code, _block: string, attributes?: string) => {
      const found = attributes && link(decodeHtmlEntities(attributes.replace(/<[^>]*>/g, "")), true);
      // What opens or closes in between belongs to the text around.
      return found ? found + (code.match(/<\/?(?!a\b)[a-z][^>]*>/gi) ?? []).join("") : code;
    });
}
