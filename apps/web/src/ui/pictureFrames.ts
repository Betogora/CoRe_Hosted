import { FRAMED_PICTURE, PICTURE_ATTRIBUTE, PICTURE_RADIUS } from "#core/presentationFrame.ts";

// Below these the picture is a symbol, a logo or a line of a formula.
const MIN_LONG_SIDE = 120;
const MIN_SHORT_SIDE = 72;
/** A frame of the author's this close around a picture is the picture's own. */
const FRAME_DISTANCE = 24;

export const isLargePicture = (width: number, height: number) => Math.max(width, height) >= MIN_LONG_SIDE && Math.min(width, height) >= MIN_SHORT_SIDE;

/** The empty strips that `object-fit:contain` leaves beside the picture: left and right, top and bottom. */
export function letterbox(width: number, height: number, naturalWidth: number, naturalHeight: number) {
  if (!naturalWidth || !naturalHeight) return { x: 0, y: 0 };
  const scale = Math.min(width / naturalWidth, height / naturalHeight);
  return { x: (width - naturalWidth * scale) / 2, y: (height - naturalHeight * scale) / 2 };
}

const hasLine = (style: CSSStyleDeclaration) => style.boxShadow !== "none" || [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].some((width) => Number.parseFloat(width) > 0);

function isFramedAround(image: HTMLImageElement, view: Window): boolean {
  const own = image.getBoundingClientRect();
  for (let around = image.parentElement; around && around !== image.ownerDocument.body; around = around.parentElement) {
    const box = around.getBoundingClientRect();
    if (Math.max(own.left - box.left, box.right - own.right, own.top - box.top, box.bottom - own.bottom) > FRAME_DISTANCE) return false;
    if (hasLine(view.getComputedStyle(around))) return true;
  }
  return false;
}

/**
 * Gives the card's large pictures round corners and a thin edge. Their size is known only once the frame has loaded and
 * changes with it, so every call starts anew. A picture that the author shaped stays as it is.
 */
export function framePictures(frameDocument: Document) {
  const view = frameDocument.defaultView;
  if (!view) return;
  for (const image of frameDocument.querySelectorAll<HTMLImageElement>(`[${PICTURE_ATTRIBUTE}]`)) {
    if (image.getAttribute(PICTURE_ATTRIBUTE) === "inset") image.style.removeProperty("clip-path");
    image.removeAttribute(PICTURE_ATTRIBUTE);
  }
  const framed: Array<{ image: HTMLImageElement; kind: "edge" | "round" | "inset"; clip: string }> = [];
  for (const image of frameDocument.querySelectorAll<HTMLImageElement>(FRAMED_PICTURE)) {
    const { offsetWidth: width, offsetHeight: height } = image;
    if (!isLargePicture(width, height)) continue;
    const style = view.getComputedStyle(image);
    if (style.clipPath !== "none" || hasLine(style) || style.borderTopLeftRadius !== "0px") continue;
    // The empty strips are symmetric only for a centered picture without padding.
    if (style.objectPosition !== "50% 50%" || [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].some((value) => value !== "0px")) continue;
    const { x, y } = style.objectFit === "contain" ? letterbox(width, height, image.naturalWidth, image.naturalHeight) : { x: 0, y: 0 };
    const inset = x > 1 || y > 1;
    framed.push({ image, kind: inset ? "inset" : isFramedAround(image, view) ? "round" : "edge", clip: inset ? `inset(${y.toFixed(1)}px ${x.toFixed(1)}px round ${PICTURE_RADIUS})` : "" });
  }
  for (const { image, kind, clip } of framed) {
    image.setAttribute(PICTURE_ATTRIBUTE, kind);
    if (clip) image.style.setProperty("clip-path", clip);
  }
}
