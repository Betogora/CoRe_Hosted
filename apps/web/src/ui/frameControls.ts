import { DRAWN_CONTROL } from "#core/cardControls.ts";
import { TARGET_ATTRIBUTE } from "#core/cardScriptProtocol.ts";

const SIZE = 16;
/** Whether a small picture is mostly light or dark, by its address; null where it cannot be read. */
const tones = new Map<string, number | null>();
let paint: CanvasRenderingContext2D | null = null;

function toneOf(image: HTMLImageElement): number | null {
  let tone = tones.get(image.src);
  if (tone !== undefined) return tone;
  tone = null;
  try {
    paint ??= Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE }).getContext("2d", { willReadFrequently: true });
    if (!paint) return null;
    paint.clearRect(0, 0, SIZE, SIZE);
    paint.drawImage(image, 0, 0, SIZE, SIZE);
    const { data } = paint.getImageData(0, 0, SIZE, SIZE);
    let [sum, weight] = [0, 0];
    for (let at = 0; at < data.length; at += 4) {
      sum += (.2126 * data[at] + .7152 * data[at + 1] + .0722 * data[at + 2]) * data[at + 3];
      weight += data[at + 3];
    }
    // A picture that fills its box brings its own ground along.
    if (weight && weight < .85 * 255 * SIZE * SIZE) tone = sum / weight / 255;
  } catch { /* The browser keeps some drawings to itself; they stay as they are. */ }
  if (tones.size > 200) tones.clear();
  tones.set(image.src, tone);
  return tone;
}

/** Turns the lightness of an author's icon, not its hue, where the button's ground would swallow it. */
export function fitControlIcons(frameDocument: Document) {
  const images = Array.from(frameDocument.querySelectorAll<HTMLImageElement>(`${DRAWN_CONTROL} img`)).slice(0, 60);
  for (const image of images) {
    if (!image.complete || !image.naturalWidth) continue;
    const ink = /rgba?\((\d+), (\d+), (\d+)/.exec(frameDocument.defaultView!.getComputedStyle(image.parentElement!).color)?.slice(1).map(Number);
    const tone = ink && toneOf(image);
    if (!ink || tone === null || tone === undefined) continue;
    const lightInk = (.2126 * ink[0] + .7152 * ink[1] + .0722 * ink[2]) / 255 > .5;
    if (lightInk ? tone < .4 : tone > .8) image.style.setProperty("filter", "invert(1) hue-rotate(180deg)");
  }
}

/** A control pressed by a key, which the page that answers it loses together with the focus. */
export interface PressedControl { showing: string | undefined; target: number }

/** Puts the focus back on that control or, once it is gone, on the next one, so that keys go on stepping through the card instead of reaching the app. */
export function refocusControl(frameDocument: Document, target: number) {
  const controls = Array.from(frameDocument.querySelectorAll<HTMLElement>(`:is(button,input,[tabindex])[${TARGET_ATTRIBUTE}]`)).filter((control) => control.getClientRects().length > 0);
  const number = (control: HTMLElement) => Number(control.getAttribute(TARGET_ATTRIBUTE));
  const next = controls.find((control) => number(control) >= target) ?? controls.at(-1);
  next?.focus({ preventScroll: true });
}

/** Whether a key presses a control that the browser itself gives none, such as a link without an address. */
export const pressesControl = ({ key, target }: KeyboardEvent) => (key === "Enter" || key === " ") && (target as Element).matches(`[${TARGET_ATTRIBUTE}][role=button]:not(button,input,select,textarea,summary,a[href])`);
