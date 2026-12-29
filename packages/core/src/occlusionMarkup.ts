import type { NoteInteraction, OcclusionShape } from "./coreTypes.ts";
import { PICTURE_EDGE, PICTURE_RADIUS } from "./presentationFrame.ts";

type OcclusionInteraction = Extract<NoteInteraction, { kind: "image-occlusion" }>;
type Box = { left: number; top: number; width: number; height: number };

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const percent = (value: number) => `${Number((value * 100).toFixed(4))}%`;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

const MAX_MARKED_POINTS = 2000;

/** On the root of the frame on screen: the host shows what the other cards of the picture ask. Never part of the card. */
export const REST_SHOWN_ATTRIBUTE = "data-core-rest-shown";
/** Whether an answer covers anything besides its solution that a card of its own asks, and so may be shown. */
export const hasRestMasks = (html: string) => html.includes(' mask-rest"');

/** Half the side of the largest square around the point that neither an edge of the polygon nor the image's border cuts; 0 outside. */
function clearance(points: Array<[number, number]>, x: number, y: number): number {
  let nearest = Math.min(x, y, 1 - x, 1 - y);
  let inside = false;
  for (let index = 0, last = points.length - 1; index < points.length; last = index++) {
    const [ax, ay] = [points[last][0] - x, points[last][1] - y];
    const [dx, dy] = [points[index][0] - x - ax, points[index][1] - y - ay];
    if ((ay > 0) !== (ay + dy > 0) && ax - ay * dx / dy > 0) inside = !inside;
    // The larger of both distances is smallest at an end, on an axis or on a diagonal.
    for (const at of [0, 1, -ax / dx, -ay / dy, (ay - ax) / (dx - dy), -(ax + ay) / (dx + dy)]) {
      if (at >= 0 && at <= 1) nearest = Math.min(nearest, Math.max(Math.abs(ax + at * dx), Math.abs(ay + at * dy)));
    }
  }
  return inside ? Math.max(0, nearest) : 0;
}

/**
 * A box inside the polygon for its question mark, as close to the middle as the shape allows; null where there is none.
 * It stays inside when the image stretches the 0–1 space, whose real proportions are not known here.
 */
export function polygonMarkBox(points: Array<[number, number]>): Box | null {
  if (points.length < 3 || points.length > MAX_MARKED_POINTS) return null;
  const [xs, ys] = [points.map(([x]) => clamp(x)), points.map(([, y]) => clamp(y))];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [middleX, middleY] = [(left + right) / 2, (top + bottom) / 2];
  let best = { x: middleX, y: middleY, room: 0, score: 0 };
  const consider = (x: number, y: number) => {
    const room = clearance(points, x, y);
    const score = room - .05 * Math.hypot(x - middleX, y - middleY);
    if (room > 0 && (!best.room || score > best.score)) best = { x, y, room, score };
  };
  const steps = 16;
  let [stepX, stepY] = [(right - left) / steps, (bottom - top) / steps];
  consider(middleX, middleY);
  for (let row = 0; row < steps; row += 1) for (let column = 0; column < steps; column += 1) consider(left + (column + .5) * stepX, top + (row + .5) * stepY);
  for (let round = 0; round < 4; round += 1) {
    [stepX, stepY] = [stepX / 2, stepY / 2];
    const { x, y } = best;
    for (const across of [-1, 0, 1]) for (const down of [-1, 0, 1]) consider(x + across * stepX, y + down * stepY);
  }
  return best.room ? { left: best.x - best.room, top: best.y - best.room, width: 2 * best.room, height: 2 * best.room } : null;
}

const place = ({ left, top, width, height }: Box, angle = 0) => `left:${percent(left)};top:${percent(top)};width:${percent(width)};height:${percent(height)}${angle ? `;transform:rotate(${angle}deg)` : ""}`;

/** Upright, also on a turned mask; CSS writes the sign, so it is no text of the card. */
function questionMark(shape: Exclude<OcclusionShape, { kind: "text" | "overlay" }>): string {
  const angle = shape.kind === "polygon" ? 0 : shape.angle;
  let box: Box | null;
  if (shape.kind === "polygon") box = polygonMarkBox(shape.points);
  else if (shape.kind === "ellipse" || angle) box = shape;
  else {
    const [left, top] = [clamp(shape.left), clamp(shape.top)];
    box = { left, top, width: clamp(shape.left + shape.width) - left, height: clamp(shape.top + shape.height) - top };
  }
  return box ? `<span class="mask mask-mark" aria-hidden="true" style="${place(box, angle)}"><i${angle ? ` style="transform:rotate(${-angle}deg)"` : ""}></i></span>` : "";
}

// Rectangles, ellipses and labels are HTML in a layer the size of the image, so they turn in image pixels like in
// Anki; polygons are never rotated and stay in the stretched 0–1 SVG. What marks the solution lies in a layer of its
// own, because it runs around the mask and so may leave the image by a few pixels.
export function occlusionHtml(interaction: OcclusionInteraction, ordinal: number, side: "question" | "answer", alt: string): string {
  const covers = { polygons: "", shapes: "" };
  const outlines = { polygons: "", shapes: "" };
  let marks = "";
  for (const [index, { shape, ordinal: group, alwaysOccluded }] of interaction.masks.entries()) {
    if (shape.kind === "text") {
      // Anki's `fs` is relative to the image height; `cqh` refers to the height of the mask layer.
      const fontSize = shape.fontSize ? `${Number((shape.fontSize * shape.scale * 100).toFixed(4))}cqh` : `${shape.scale}em`;
      covers.shapes += `<span class="mask-label" style="left:${percent(shape.left)};top:${percent(shape.top)};font-size:${fontSize};transform:rotate(${shape.angle}deg)">${escapeHtml(shape.text)}</span>`;
      continue;
    }
    const active = group === ordinal;
    if (shape.kind === "overlay") {
      const overlay = side === "answer" ? shape.answer : shape.question;
      if (active && overlay) covers.shapes += `<img class="mask-overlay" src="${escapeHtml(overlay)}" alt=""/>`;
      continue;
    }
    if (!active && !alwaysOccluded && interaction.mode === "hide-one-guess-one") continue;
    const solved = active && side === "answer";
    // Group 0 has no card of its own: it stays covered for good. Before the answer nothing is marked, so nothing can be shown.
    const rest = side === "answer" && !active && group > 0;
    const className = solved ? "mask-outline" : active ? "mask-target" : rest ? "mask-muted mask-rest" : "mask-muted";
    const layer = solved ? outlines : covers;
    if (active && !solved) marks += questionMark(shape);
    if (shape.kind === "polygon") {
      const points = shape.points.map((point) => point.join(",")).join(" ");
      // A stroke runs along the middle of the edge; what of it lies on or next to the solution is cut out.
      const outside = `core-mask-${index}`;
      const drawn = (name: string) => `<polygon class="${name}" vector-effect="non-scaling-stroke" points="${points}"${solved ? ` mask="url(#${outside})"` : ""}/>`;
      layer.polygons += (solved ? drawn("mask-halo") : "") + drawn(className);
      if (solved) layer.polygons += `<mask id="${outside}" maskUnits="userSpaceOnUse" x="-1" y="-1" width="3" height="3"><rect x="-1" y="-1" width="3" height="3" fill="#fff"/><polygon class="mask-inside" vector-effect="non-scaling-stroke" points="${points}"/></mask>`;
      continue;
    }
    layer.shapes += `<span class="mask mask-${shape.kind} ${className}" style="${place(shape, shape.angle)}"></span>`;
  }
  const svg = (polygons: string) => `<svg aria-hidden="true" viewBox="0 0 1 1" preserveAspectRatio="none">${polygons}</svg>`;
  const solution = outlines.polygons || outlines.shapes ? `<div class="mask-layer mask-solution">${svg(outlines.polygons)}${outlines.shapes}</div>` : "";
  return `<div class="core-occlusion"><img src="${escapeHtml(interaction.image)}" alt="${escapeHtml(alt)}"/><div class="mask-layer">${svg(covers.polygons)}${covers.shapes}${marks}</div>${solution}</div>`;
}

// The thin line of the surface colour around the solution's keeps it visible: an image stays light in the dark design.
export const OCCLUSION_CSS = `
  .core-occlusion{position:relative;display:inline-block;max-width:100%;margin-block:.75rem .5rem;font-size:1rem;border:1px solid ${PICTURE_EDGE};border-radius:${PICTURE_RADIUS};vertical-align:top}
  .core-occlusion img{display:block;max-width:100%;height:auto}
  .core-occlusion>img,.mask-layer{border-radius:calc(${PICTURE_RADIUS} - 1px)}
  .core-occlusion svg,.core-occlusion .mask-overlay,.mask-layer{position:absolute;inset:0;width:100%;height:100%}
  .mask-layer{container-type:size}
  .mask-layer{overflow:hidden}
  .mask-solution{border-radius:0;overflow:clip;overflow-clip-margin:6px}
  .mask-solution svg{overflow:visible}
  .mask-target{fill:var(--core-success);stroke:var(--core-surface);stroke-width:2}
  .mask-muted{fill:var(--core-border-interactive);stroke:var(--core-surface);stroke-width:1.5}
  :root[${REST_SHOWN_ATTRIBUTE}] .mask-rest{visibility:hidden}
  .mask-outline{fill:none;stroke:var(--core-success);stroke-width:8;stroke-linejoin:round}
  .mask-halo{fill:none;stroke:var(--core-surface);stroke-width:10;stroke-linejoin:round}
  .mask-inside{fill:#000;stroke:#000;stroke-width:4;stroke-linejoin:round}
  .mask{position:absolute;box-sizing:border-box;transform-origin:0 0}
  .mask-ellipse{border-radius:50%}
  span.mask-target{border:2px solid var(--core-surface);background:var(--core-success)}
  span.mask-muted{border:1.5px solid var(--core-surface);background:var(--core-border-interactive)}
  span.mask-outline{outline:2px solid var(--core-success);outline-offset:2px}
  span.mask-outline::after{content:"";position:absolute;inset:-5px;border:1px solid var(--core-surface);border-radius:inherit}
  span.mask-outline.mask-rect{border-radius:2px}
  span.mask-outline.mask-rect::after{border-radius:7px}
  .mask-mark{container-type:size;display:grid;place-items:center;color:var(--core-surface)}
  .mask-mark i{font:700 min(85cqmin,1.125rem)/1 "Manrope Variable",Manrope,ui-sans-serif,system-ui,sans-serif}
  .mask-mark i::before{content:"?"}
  @container (max-width:9px){.mask-mark i{display:none}}
  @container (max-height:9px){.mask-mark i{display:none}}
  .mask-label{position:absolute;transform-origin:0 0;padding:0 .2em .15em 0;border-radius:.15em;background:var(--core-surface);color:var(--core-text);font-family:Arial,"Liberation Sans",Arimo,sans-serif;font-weight:400;line-height:1.1;white-space:pre}
`;
