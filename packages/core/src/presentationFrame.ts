import { TARGET_ATTRIBUTE } from "./cardScriptProtocol.ts";
import { ORIGINAL_LAYOUT_TYPOGRAPHY, outsideStrings } from "./cardTypography.ts";

export type CoreTheme = "light" | "dark";

/** Images that a click shows enlarged: not a link's, whose click follows it, and not one under occlusion masks. */
export const ZOOMABLE_IMAGE = "img:not(:is(a, .core-occlusion, #image-occlusion-container) img)";

export const PICTURE_RADIUS = ".75rem";
export const PICTURE_EDGE = "color-mix(in srgb,var(--core-border-interactive) 55%,transparent)";
/** Marks a picture of the note type's template in an original layout, usually a logo. */
export const TEMPLATE_PICTURE = "data-core-template";
/** Images that get CoRe's frame if they are large: not the controls, logos, formulas and masked pictures of a card. */
export const FRAMED_PICTURE = `img:not(:is(a,button,summary,label,header,nav,footer,.header,.core-occlusion,#image-occlusion-container) img,.latex,[class*="math"],.core-template-image,[${TEMPLATE_PICTURE}])`;
/** What the host found for a large picture: "edge", "round" inside a frame of the author's, or "inset" with empty strips beside it. */
export const PICTURE_ATTRIBUTE = "data-core-picture";
// Without specificity: every rule of the author's wins.
const PICTURE_CSS = `:where(img[${PICTURE_ATTRIBUTE}]:not([${PICTURE_ATTRIBUTE}="inset"])){border-radius:${PICTURE_RADIUS}}:where(img[${PICTURE_ATTRIBUTE}="edge"]){box-shadow:0 0 0 1px ${PICTURE_EDGE}}`;

/** Anki keeps the files of a template apart from those of the notes by a leading underscore. */
export const markTemplatePictures = (html: string) => html.replace(/<img\b(?=[^<>]*\ssrc="_)/gi, `<img ${TEMPLATE_PICTURE}=""`);

/** Marks a picture that stays blurred until someone asks for it; the host takes the mark away in the frame on screen, never in the card. */
export const VEIL_ATTRIBUTE = "data-core-veil";
/** What a veiled picture has besides, so that keys and screen readers reach it. */
export const VEIL_NAMES = { role: "button", tabindex: "0", "aria-label": "Unscharfes Bild zeigen" };

/** For pictures of class `blur` whose note type could not be read: better blurred without need than shown without asking. */
export const UNKNOWN_BLUR = "20px";
const BLURRED_IMAGE = /<img\b[^>]*?\sclass="(?:[^"]*\s)?blur(?:\s[^"]*)?"[^>]*>/gi;

/** The pictures of class `blur` under their veil, and the rule for it. Without the template's CSS or script the class alone would show them. */
export function veilPictures(html: string, blur: string | null): { html: string; css: string } {
  let css = "";
  const veiled = blur === null || !html.includes("blur") ? html : html.replace(BLURRED_IMAGE, (image) => {
    // In a layer `!important` wins over the author's own, such as a rule that shows the picture under the pointer.
    css = `@layer core-veil{img[${VEIL_ATTRIBUTE}]{filter:blur(${blur})!important;transition:none!important;cursor:pointer!important}}:where(img[${VEIL_ATTRIBUTE}]){clip-path:inset(0 round ${PICTURE_RADIUS})}:has(>img[${VEIL_ATTRIBUTE}]:focus-visible){outline:2px solid;outline-offset:3px}`;
    // The host answers its clicks, not the card's script.
    return image.replace(new RegExp(`\\s(?:${[TARGET_ATTRIBUTE, ...Object.keys(VEIL_NAMES)].join("|")})="[^"]*"`, "gi"), "")
      .replace(/\sstyle="[^"]*"/i, (style) => style.replace(/\s*!\s*important/gi, ""))
      .replace(/\s*\/?>$/, ` ${VEIL_ATTRIBUTE}=""${Object.entries(VEIL_NAMES).map(([name, value]) => ` ${name}="${value}"`).join("")}>`);
  });
  return { html: veiled, css };
}

/** In front of an option's own attributes, whose `style` then counts only once this one is gone. */
const veiledOption = (blur: string) => ` ${VEIL_ATTRIBUTE}="" style="filter:blur(${blur});clip-path:inset(0 round ${PICTURE_RADIUS})"`;
const VEILED_OPTION = new RegExp(` ${VEIL_ATTRIBUTE}="" style="[^"]*"`, "g");
/** The same for the options of a choice, which stand in the app's own page and whose clicks choose: the host shows all of them at once. */
export const veilOptionPictures = (html: string, blur: string | null) => blur === null ? html : html.replace(BLURRED_IMAGE, (image) => image.replace(/^<img/i, `<img${veiledOption(blur)}`));
export const hasVeiledOption = (html: string) => html.includes(` ${VEIL_ATTRIBUTE}=""`);
export const unveilOptionPictures = (html: string) => html.replace(VEILED_OPTION, "");

/** The element that keeps a line free for a sound. No template can hold one: the sanitizer knows no such element. */
export const SOUND_PLACE = "core-sound";
// Neither `audio` nor visible to the template's rules for it; only a `display` by class or attribute still hides it.
// What stands before it widens a table cell to a usable player, but not a card that is narrower.
const SOUND_PLACE_CSS = `${SOUND_PLACE}{display:block;box-sizing:border-box!important;float:none!important;position:static!important;width:100%!important;min-width:0!important;max-width:none!important;height:52px!important;min-height:0!important;max-height:none!important;margin:12px 0 6px!important;padding:0!important;border:0!important;background:none!important;overflow:hidden!important;pointer-events:auto!important;font-size:0!important}${SOUND_PLACE}>*{display:none!important}${SOUND_PLACE}::before{content:""!important;display:block!important;width:240px!important}`;

/**
 * The browser's own player looks different everywhere and its menus end with the frame, so the host lays CoRe's over a
 * place of the same size. Nothing plays by itself: the place is no media element. A sound without controls stays as it is.
 */
export function placeSounds(srcdoc: string): string {
  const body = srcdoc.indexOf("</style></head>");
  if (body < 0 || !srcdoc.includes("<audio", body)) return srcdoc;
  const open: boolean[] = [];
  const html = srcdoc.slice(body).replace(/<audio\b((?:"[^"]*"|'[^']*'|[^<>"'])*)>|<\/audio>/gi, (tag, attributes?: string) => {
    if (attributes === undefined) return open.pop() ? `</${SOUND_PLACE}>` : tag;
    const controls = /\scontrols(?=[\s=/]|$)/i.test(attributes.replace(/"[^"]*"|'[^']*'/g, '""'));
    open.push(controls);
    if (!controls) return tag;
    return `<${SOUND_PLACE}${attributes}>`;
  });
  return srcdoc.slice(0, body) + SOUND_PLACE_CSS + html;
}

/** Anki's names for the ground and text of its window, which templates and pasted dictionary entries refer to. Any value of the author's wins. */
const ANKI_COLORS = ":where(:root){--canvas:#ffffff;--fg:#020202}:where(:root.nightMode){--canvas:#2c2c2c;--fg:#fcfcfc}";

/** Rules for a dark or light device follow CoRe's theme, as they do for scripts: Safari would ask the device, whose setting may differ. */
const themeMedia = (css: string, theme: CoreTheme) => css.replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_match, wanted: string) => wanted.toLowerCase() === theme ? "(min-width:0)" : "(max-width:0)");

/**
 * `cardClass` marks the original layout of an imported card: body and root carry Anki's `card`/`nightMode` classes and
 * the template's CSS brings its own typography. Anki's `#qa` around the card keeps a `.card` with a flex or grid layout
 * from arranging the template's elements. `around` holds the sanitized attributes that the card's own scripts gave the
 * two.
 */
export function buildSrcdoc(html: string, css: string, theme: CoreTheme, reviewSurface = false, cardClass = "", around?: { body: Record<string, string>; root: Record<string, string> }): string {
  const background = reviewSurface ? "transparent" : theme === "dark" ? "#17151f" : "#ffffff";
  const foreground = theme === "dark" ? "#f4f0ff" : cardClass ? "#020202" : "#211b2b";
  const separator = theme === "dark" ? "#536078" : "#d5dbe5";
  const muted = theme === "dark" ? "#8b96a2" : "#6b7280";
  const thumb = `color-mix(in srgb,${muted} 45%,transparent)`;
  // The frame is its own document, so it repeats the app scrollbar and text selection colours from styles.css.
  const selection = theme === "dark" ? "::selection{background:#7ab8e3;color:#0b1823}" : "::selection{background:#003049;color:#ffffff}";
  const scrollbar = `::-webkit-scrollbar{width:.75rem;height:.75rem}::-webkit-scrollbar-button{display:none;width:0;height:0}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-thumb{border:.25rem solid transparent;border-radius:9999px;background:${thumb} padding-box}::-webkit-scrollbar-thumb:hover{background-color:${muted}}@supports not selector(::-webkit-scrollbar){:root{scrollbar-width:thin;scrollbar-color:${thumb} transparent}}`;
  const night = theme === "dark" ? "nightMode night_mode" : "";
  const typography = cardClass
    // What Anki's own styles set below the template's, because templates count on it, in CoRe's typography. MathJax fits formulas to the x-height of the text.
    ? `${ANKI_COLORS}html{font-size:93.75%}html,body{overflow-wrap:break-word}body{margin:20px;background-position:top;background-size:cover;background-repeat:no-repeat;background-attachment:fixed}a{color:${theme === "dark" ? "#bfdbfe;color:light-dark(#1d4ed8,#bfdbfe)" : "#1d4ed8"};text-decoration:none}li{text-align:start}pre{text-align:left}#qa .katex{font-size:2.262ex}${ORIGINAL_LAYOUT_TYPOGRAPHY}`
    : `body{padding:clamp(1rem,3vw,2rem);font-size:1.25rem}p{margin:0 0 .75rem}p:last-child{margin-bottom:0}ul,ol{margin:.75rem 0;padding-inline-start:1.5rem}li+li{margin-top:.375rem}strong,b{font-weight:600}.core-card-answer-separator{height:1px;margin:1.25rem auto;max-width:12rem;border:0;background:${separator}}.core-field-separator{height:.75rem}`;
  // The original layout keeps the template's card background up to the frame's rounded edge: a reserved scrollbar
  // gutter would leave an unpainted strip there, and the content-sized review frame never scrolls anyway.
  const reviewOverrides = !reviewSurface || cardClass ? "" : "html{scrollbar-gutter:stable}html,body{background:transparent!important}body{font-weight:500}";
  const attributes = (classes: string, scripted?: Record<string, string>) => {
    if (!scripted) return classes && ` class="${classes}"`;
    const { class: added = "", ...others } = scripted;
    const all = [...new Set(`${classes} ${added.replace(/\bis(?:Win|Mac|Lin)\b/g, "")}`.split(/\s+/).filter(Boolean))].join(" ");
    return Object.entries({ ...(all ? { class: all } : {}), ...others }).map(([name, value]) => ` ${name}="${value}"`).join("");
  };
  const rootClass = cardClass ? attributes(night, around?.root) : "";
  const bodyClass = cardClass ? attributes([cardClass, night].filter(Boolean).join(" "), around?.body) : "";
  return `<!doctype html><html${rootClass}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; connect-src 'none'; font-src data: blob:; form-action 'none'; frame-src 'none'; img-src data: blob:; media-src data: blob:; object-src 'none'; script-src 'none'; style-src 'unsafe-inline'"><meta name="color-scheme" content="${theme}"><style>:root{color-scheme:${theme}}${scrollbar}${selection}${ZOOMABLE_IMAGE}{cursor:zoom-in}html,body{margin:0;max-width:100%;overflow-wrap:anywhere}body{box-sizing:border-box;background:${background};color:${foreground};font-family:"Manrope Variable",Manrope,ui-sans-serif,system-ui,sans-serif;font-size:1rem;line-height:1.5}${typography}:where(img,video){height:auto;max-width:100%;max-height:var(--core-media-max-height,none);object-fit:contain}${PICTURE_CSS}${cardClass ? themeMedia(css, theme) : css}${reviewOverrides}</style></head><body${bodyClass}>${cardClass ? `<div id="qa">${html}</div>` : html}</body></html>`;
}

const WINDOW_LENGTH = /(?<![\w.#-])(-?\d{0,9}\.?\d{1,9})([sdl]?vh|vmin|vmax)\b/gi;
/**
 * Lengths that follow the window's height, for a frame that takes the height of its content: there they would follow the
 * frame, and a picture of at most 60vh would vanish while it is measured. The host sets --core-vh. What fills a whole
 * page stays: it would only add empty space.
 */
export function windowLengths(css: string): string {
  if (!/\dv(?:h|min|max)\b|\d[sdl]vh\b/i.test(css)) return css;
  // Neither an address nor a text is a length; an apostrophe in a comment begins none.
  return outsideStrings(css, (masked, { plain }) => masked.split(/([;{}])/).map((part, index, parts) => {
    const property = parts[index + 1] === "{" ? undefined : /^\s*([\w-]+)\s*:/.exec(plain(part))?.[1].toLowerCase();
    if (!property || property === "content") return part;
    return part.replace(WINDOW_LENGTH, (length, amount: string, unit: string) => {
      if (/^(?:min-)?height$/.test(property) && Number(amount) >= 80) return length;
      const one = /^vm/i.test(unit) ? `${unit.slice(1).toLowerCase()}(1vw,var(--core-vh,1vh))` : "var(--core-vh,1vh)";
      return `calc(${amount}*${one})`;
    });
  }).join(""));
}

export function resolvePresentationMedia(srcdoc: string, mediaUrls: Record<string, string>): string {
  const safeUrls = Object.fromEntries(Object.entries(mediaUrls).filter(([, value]) => /^(?:blob:|data:)/i.test(value)));
  const resolve = (raw: string) => {
    // The forms that `sanitizeScriptedHtml` gives characters of a file name.
    const value = raw.replace(/^['"]|['"]$/g, "").replace(/&#9([12]);/g, (_match, digit) => digit === "1" ? "[" : "\\").replace(/&amp;/g, "&").replace(/\\2([789]) /g, (_match, digit) => "'()"[digit - 7]);
    const name = value.split(/[?#]/)[0].replace(/\\/g, "/").split("/").at(-1) ?? value;
    return safeUrls[value] ?? safeUrls[name] ?? null;
  };
  // Each pattern ends at the first character it cannot hold: a card may carry a million openings without an end.
  const attributes = srcdoc.replace(/\s(src|poster)=(?:"([^"\n]*)"|'([^'\n]*)')/gi, (match, attribute, double?: string, single?: string) => {
    const resolved = resolve(double ?? single!);
    const quote = double === undefined ? "'" : '"';
    return resolved ? ` ${attribute}=${quote}${resolved.replace(/&/g, "&amp;").replace(new RegExp(quote, "g"), quote === '"' ? "&quot;" : "&#39;")}${quote}` : match;
  });
  return attributes.replace(/url\(\s*(?:"([^"\n]*)"\s*|'([^'\n]*)'\s*|([^()"'\s][^()"']*))\)/gi, (match, double?: string, single?: string, bare?: string) => {
    const resolved = resolve(double ?? single ?? bare!.trimEnd());
    const quote = double !== undefined ? '"' : single !== undefined ? "'" : "";
    return resolved ? `url(${quote}${resolved}${quote})` : match;
  });
}
