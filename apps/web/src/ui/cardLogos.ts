import { TEMPLATE_PICTURE } from "#core/presentationFrame.ts";

const LOGO_HEIGHT = 36;
/** Above this a picture of the template may be a drawing that someone learns from. */
const MAX_LOGO_HEIGHT = 60;

/** Small logos of a template take no more room than a line and its air. Only the loaded frame knows their size. */
export function quietLogos(frameDocument: Document) {
  const images = [...frameDocument.querySelectorAll<HTMLImageElement>(`img[${TEMPLATE_PICTURE}]:not(:is(a,button,summary,header,.header) img)`)]
    .filter(({ offsetHeight: height }) => height > LOGO_HEIGHT && height <= MAX_LOGO_HEIGHT);
  for (const { style } of images) {
    style.setProperty("height", `${LOGO_HEIGHT}px`, "important");
    style.setProperty("width", "auto", "important");
  }
}
