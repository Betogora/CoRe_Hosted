import { decodeHtmlEntities } from "./htmlEntities.js";

// Neither runs on past the next tag, so that a field full of beginnings takes no longer than any other.
const FRAME = /<iframe\b((?:"[^"]{0,2000}"|'[^']{0,2000}'|[^"'<>])*)>[\s\S]*?(?:<\/iframe\s*>|$)/gi;
/** The code of a frame that was pasted as text; what stands as code stays. */
const MASKED_FRAME = /<(pre|code)\b[\s\S]*?(?:<\/\1\s*>|$)|&lt;iframe\b((?:(?!&lt;)[\s\S]){1,4000}?)&gt;(?:(?:(?!&lt;)[\s\S]){0,1000}&lt;\/iframe\s*&gt;)?/gi;
const VIDEO_HOST = /^(?:www\.|m\.)?youtube(?:-nocookie)?\.com$/;

const attribute = (attributes: string, name: string) => {
  const match = new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attributes);
  return decodeHtmlEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "").trim();
};

// A colon or brace could end a deletion around the link.
const escaped = (text: string) => text.replace(/[&<>"'{}:[\]\\]/g, (character) => `&#${character.charCodeAt(0)};`);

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
  return `<a href="${(video ?? url).href.replace(/&/g, "&amp;").replace(/"/g, "%22")}">${escaped(label)}</a>`;
}

/**
 * Pages that an author embedded, as links to them: a frame would load by itself and see who learns when. One without an
 * address on the web stays for the sanitizer, which drops it. Before the card's scripts run, `scripted`, one with an id
 * stays too: they would look for a frame, and without one the card would come out half.
 */
export function linkEmbeddedPages(html: string, scripted = false): string {
  if (!/iframe/i.test(html)) return html;
  return html.replace(FRAME, (frame, attributes: string) => (scripted && /\sid\s*=/i.test(attributes) ? null : link(attributes, false)) ?? frame)
    .replace(MASKED_FRAME, (code, _block: string, attributes?: string) => {
      const found = attributes && link(decodeHtmlEntities(attributes.replace(/<[^>]*>/g, "")), true);
      // What opens or closes in between belongs to the text around.
      return found ? found + (code.match(/<\/?(?!a\b)[a-z][^>]*>/gi) ?? []).join("") : code;
    });
}
