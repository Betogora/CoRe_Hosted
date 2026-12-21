/** Images that a click shows enlarged: not a link's, whose click follows it, and not one under occlusion masks. */
const ZOOMABLE_IMAGE = "img:not(:is(a, .core-occlusion, #image-occlusion-container) img)";

/** The card image a click on `target` enlarges, or null. */
export function zoomableImage(target: EventTarget | null) {
  // The target belongs to the frame's own window, so `instanceof Element` of this one would never match it.
  const element = target as Partial<Element> | null;
  return element?.matches?.(ZOOMABLE_IMAGE) ? element as HTMLImageElement : null;
}

/**
 * `cardClass` marks the original layout of an imported card: body and root carry Anki's `card`/`nightMode` classes and
 * the template's CSS brings its own typography.
 */
export function buildSrcdoc(html: string, css: string, theme: "light" | "dark", reviewSurface = false, cardClass = ""): string {
  const background = reviewSurface ? "transparent" : theme === "dark" ? "#17151f" : "#ffffff";
  const foreground = theme === "dark" ? "#f4f0ff" : "#211b2b";
  const separator = theme === "dark" ? "#536078" : "#d5dbe5";
  const muted = theme === "dark" ? "#8b96a2" : "#6b7280";
  const thumb = `color-mix(in srgb,${muted} 45%,transparent)`;
  // The frame is its own document, so it repeats the app scrollbar and text selection colours from styles.css.
  const selection = theme === "dark" ? "::selection{background:#7ab8e3;color:#0b1823}" : "::selection{background:#003049;color:#ffffff}";
  const scrollbar = `::-webkit-scrollbar{width:.75rem;height:.75rem}::-webkit-scrollbar-button{display:none;width:0;height:0}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-thumb{border:.25rem solid transparent;border-radius:9999px;background:${thumb} padding-box}::-webkit-scrollbar-thumb:hover{background-color:${muted}}@supports not selector(::-webkit-scrollbar){:root{scrollbar-width:thin;scrollbar-color:${thumb} transparent}}`;
  const night = theme === "dark" ? "nightMode night_mode" : "";
  const typography = cardClass
    ? "body{padding:20px}"
    : `body{padding:clamp(1rem,3vw,2rem)}p{margin:0 0 .75rem}p:last-child{margin-bottom:0}ul,ol{margin:.75rem 0;padding-inline-start:1.5rem}li+li{margin-top:.375rem}strong,b{font-weight:600}.core-card-answer-separator{height:1px;margin:1.25rem auto;max-width:12rem;border:0;background:${separator}}.core-field-separator{height:.75rem}`;
  // The original layout keeps the template's card background up to the frame's rounded edge: a reserved scrollbar
  // gutter would leave an unpainted strip there, and the content-sized review frame never scrolls anyway.
  const reviewOverrides = !reviewSurface || cardClass ? "" : "html{scrollbar-gutter:stable}html,body{background:transparent!important}";
  const rootClass = cardClass && night ? ` class="${night}"` : "";
  const bodyClass = cardClass ? ` class="${[cardClass, night].filter(Boolean).join(" ")}"` : "";
  return `<!doctype html><html${rootClass}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; connect-src 'none'; font-src data: blob:; form-action 'none'; frame-src 'none'; img-src data: blob:; media-src data: blob:; object-src 'none'; script-src 'none'; style-src 'unsafe-inline'"><meta name="color-scheme" content="${theme}"><style>:root{color-scheme:${theme}}${scrollbar}${selection}${ZOOMABLE_IMAGE}{cursor:zoom-in}html,body{margin:0;max-width:100%;overflow-wrap:anywhere}body{box-sizing:border-box;background:${background};color:${foreground};font-family:"Manrope Variable",Manrope,ui-sans-serif,system-ui,sans-serif;font-size:1rem;line-height:1.5}${typography}:where(img,video){height:auto;max-width:100%;max-height:var(--core-media-max-height,none);object-fit:contain}${css}${reviewOverrides}</style></head><body${bodyClass}>${html}</body></html>`;
}

export function resolvePresentationMedia(srcdoc: string, mediaUrls: Record<string, string>): string {
  const safeUrls = Object.fromEntries(Object.entries(mediaUrls).filter(([, value]) => /^(?:blob:|data:)/i.test(value)));
  const resolve = (raw: string) => {
    const value = raw.replace(/^['"]|['"]$/g, "");
    const name = value.split(/[?#]/)[0].replace(/\\/g, "/").split("/").at(-1) ?? value;
    return safeUrls[value] ?? safeUrls[name] ?? null;
  };
  const attributes = srcdoc.replace(/\s(src|poster)=(["'])(.*?)\2/gi, (match, attribute, quote, value) => {
    const resolved = resolve(value);
    return resolved ? ` ${attribute}=${quote}${resolved.replace(/&/g, "&amp;").replace(new RegExp(quote, "g"), quote === '"' ? "&quot;" : "&#39;")}${quote}` : match;
  });
  return attributes.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (match, quote, value) => {
    const resolved = resolve(value);
    return resolved ? `url(${quote}${resolved}${quote})` : match;
  });
}
