import { colorContrast, ensureTextContrast, hexToHsv, hsvToHex, resolveCssColor } from "./colorMath.ts";

/** CSS colours as the browser computes them; `picture` tells of a background image or gradient, whose colours are unknown. */
export interface CardColors { ink: string; ground: string; picture: boolean }

/** An element of a card in an original layout. Parents stand before their children; the first two are the page and its body. */
export interface CardColorNode {
  parent: number;
  /** What it shows by itself: words, only signs such as "✓", or an image. */
  shows: "text" | "sign" | "image" | null;
  shown: CardColors;
  /** The same without the night classes; the template's design for light pages. */
  day: CardColors;
  /** Lies over an image that is not around it. */
  floats: boolean;
  /** Belongs to the question that an answer repeats. */
  asked?: boolean;
  /** Colours that a drawing brings along and that do not follow the text. */
  strokes?: string[];
}

export interface CardColorChange {
  index: number;
  ink?: string;
  ground?: string;
  /** Text that the author hides in the colour of its ground: what hides it on the ground it has now. */
  hidden?: string;
}

interface CardColorOptions {
  /** Whether the template has no dark surfaces of its own although the theme is dark. */
  darkens: boolean;
  /** What shines through a page without a ground. */
  behind: string;
  /** The theme's ground for the page and for grey boxes on it. */
  surface: string;
  raised: string;
}

const READABLE = 4.5;
/** For the question that CoRe tones down beside its answer, and for the card's main text, which has to stand out from it. */
const QUIET = 5.3;
const MAIN = 8;
const VISIBLE = 3;
/** Below this distance nobody tells two colours apart on a card, such as #eee on white. */
const ALIKE = 30;

const channels = (hex: string) => hex.slice(1).match(/../g)!.map((channel) => Number.parseInt(channel, 16));
const alike = (first: string, second: string) => {
  const other = channels(second);
  return Math.hypot(...channels(first).map((channel, index) => channel - other[index])) < ALIKE;
};
/** Black, white, grey and the bluish or brownish tones that serve as such: no colour that emphasizes. */
const isNeutral = (hex: string) => Math.max(...channels(hex)) - Math.min(...channels(hex)) < 40;
const isLight = (hex: string) => (Math.max(...channels(hex)) + Math.min(...channels(hex))) / 2 >= 140;

function alphaOf(color: string) {
  if (color === "transparent") return 0;
  const alpha = /^rgba\(.*[,/]\s*([\d.]+)\)$/.exec(color)?.[1];
  return alpha === undefined ? 1 : Number(alpha);
}

/** A card repeats few pairs of colours in thousands of elements. */
function remembered<Result>(calculate: (first: string, second: string, least?: number) => Result) {
  const known = new Map<string, Result>();
  return (first: string, second = "", least?: number) => {
    const key = `${first}|${second}|${least}`;
    let result = known.get(key);
    if (result === undefined) known.set(key, result = calculate(first, second, least));
    return result;
  };
}

/** Keeps the hue; `null` for a grey, which takes the theme's own surface. */
function darkened(hex: string): string | null {
  const { hue, saturation } = hexToHsv(hex);
  return saturation < .03 ? null : hsvToHex({ hue, saturation: Math.min(.62, saturation * 1.6 + .2), value: .26 });
}

/**
 * Which colours of a card in an original layout have to change so that its words are readable. The author's colours stay
 * wherever they are; a hue always does. With `darkens`, a template without dark surfaces of its own gets some: light boxes
 * turn dark, a dark ground of the author replaces Anki's grey. Text the author hides stays hidden.
 */
export function cardColorChanges(nodes: CardColorNode[], { darkens, behind, surface, raised }: CardColorOptions): CardColorChange[] {
  const mix = remembered(resolveCssColor);
  const contrast = remembered(colorContrast);
  const same = remembered(alike);
  const alpha = remembered(alphaOf);
  const light = remembered(isLight);
  const neutral = remembered(isNeutral);
  const readable = remembered(ensureTextContrast);
  /** The ground of a layer over another; `null` where only a picture is known to be. */
  const layer = ({ ground, picture }: CardColors, below: string | null) => {
    if (picture) return null;
    const covers = alpha(ground);
    return covers === 0 ? below : below || covers === 1 ? mix(ground, below ?? behind) : null;
  };

  const carries = nodes.map(({ shows }) => shows !== null);
  for (let index = nodes.length - 1; index > 0; index -= 1) if (carries[index]) carries[nodes[index].parent] = true;

  const changes: CardColorChange[] = [];
  /** Per element: the ground now and by day, the light box that turned dark, and the last change of ink above, which its children may follow. */
  const states: Array<{ ground: string | null; day: string | null; box: string | null; loose: boolean; turned: string | null }> = [];
  const page = nodes[1];
  /** Only CoRe's own toning down makes the ink of a question see-through; a colour of the author's stays as it is. */
  const quiet = nodes.map(({ asked, shown }) => Boolean(asked) && alpha(shown.ink) < 1 && alpha(shown.ink) > .5);
  const main = new Set([page?.day.ink, ...nodes.flatMap(({ parent }, index) => quiet[index] && !quiet[parent] ? [nodes[parent].day.ink] : [])]);
  const asks = quiet.includes(true);
  const pageDay = page && layer(page.day, layer(nodes[0].day, behind));
  nodes.forEach((node, index) => {
    const { shown, day, shows, floats, strokes } = node;
    const above = states[node.parent] ?? { ground: behind, day: behind, box: null, loose: false, turned: null };
    const change: CardColorChange = { index };
    const own = alpha(shown.ground) > 0;
    const dayGround = floats && alpha(day.ground) < 1 ? null : layer(day, above.day);
    let ground = floats && alpha(shown.ground) < 1 ? null : layer(shown, above.ground);
    let box = own || shown.picture ? null : above.box;

    if (darkens) {
      if (index === 1) {
        // Anki lays its grey over every card; the design's own dark ground or picture comes back.
        const kept = day.picture || (dayGround !== null && !light(dayGround));
        change.ground = kept ? day.ground : surface;
        ground = day.picture ? null : kept ? dayGround : surface;
      } else {
        const plain = alpha(shown.ground) >= .5 && !shown.picture && carries[index] ? mix(shown.ground, "#ffffff") : null;
        if (plain && light(plain)) {
          const dark = index === 0 ? surface : darkened(plain) ?? (above.ground === raised ? surface : raised);
          change.ground = dark;
          ground = dark;
          box = plain;
        } else if (shows === "image" && above.box && !own) {
          // A picture without a ground of its own was made for the light one, a drawing only if its strokes would vanish.
          const lost = strokes?.some((stroke) => {
            const [now, before] = [mix(stroke, above.ground!), mix(stroke, above.box!)];
            return now && before && contrast(now, above.ground!) < VISIBLE && contrast(before, above.box!) >= VISIBLE;
          });
          if (!strokes || lost) {
            change.ground = above.box;
            if (strokes) change.ink = day.ink;
          }
        }
      }
    }

    const loose = ground === null && (floats || above.loose);
    // Body text on the page's own ground is no secret, whatever its colour: that would hide the whole card.
    const dayInk = dayGround && mix(day.ink, dayGround);
    const secret = Boolean(dayInk && same(dayInk, dayGround!)) && !(page && day.ink === page.day.ink && dayGround === pageDay);
    let ink = shown.ink;
    if (index === 1 && darkens && ground !== surface) ink = day.ink;
    if (shows === "text" || shows === "sign" || index === 1) {
      const now = ground && mix(shown.ink, ground);
      if (secret) {
        const veiled = alpha(day.ink) < .1 && day.ink === shown.ink;
        if (ground && now && !veiled && (darkens || day.ink === shown.ink) && now !== ground && dayGround !== ground) change.hidden = ground;
        else if (darkens && dayGround === ground) ink = day.ink;
      } else if (!ground) {
        if (darkens && !loose) ink = day.ink;
      } else if (now) {
        const sameGround = darkens && ground === dayGround;
        const candidates = sameGround ? [day.ink, shown.ink] : [ink, day.ink];
        const grey = neutral(mix(candidates[0], ground) ?? now);
        const leads = grey && !quiet[index] && main.has(day.ink);
        const wanted = shows === "sign" ? Math.min(VISIBLE, dayInk ? contrast(dayInk, dayGround!) : VISIBLE) : leads && asks ? MAIN : leads || (grey && quiet[index]) ? QUIET : READABLE;
        const fits = candidates.find((candidate) => { const mixed = mix(candidate, ground!); return mixed && contrast(mixed, ground!) >= wanted; });
        if (fits) ink = fits;
        else {
          const base = mix(candidates[0], ground) ?? now;
          // A grey keeps its rank: the author's near-black stays the strong text, a pale grey the quiet one.
          // Weak main text gets its strength on the front already, so no question grows stronger when its answer comes.
          ink = readable(base, ground, Math.max(leads ? MAIN : wanted, READABLE, grey && dayInk ? contrast(dayInk, dayGround!) : 0));
        }
      }
      // A child may take its colour from its parent's, whose change would follow it onto another ground.
      const follows = above.turned !== null && above.turned !== ink && (shows === "text" || secret);
      if (!change.hidden && !loose && (ink !== shown.ink || follows)) change.ink = ink;
    }
    states.push({
      ground, day: dayGround, box, loose,
      turned: change.hidden ?? (shows === "image" ? undefined : change.ink) ?? above.turned,
    });
    if (change.ink || change.ground || change.hidden) changes.push(change);
  });
  return changes;
}
