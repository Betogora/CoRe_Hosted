import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CardSoundPlayer, followScrolling, placedSounds, soundTime, type PlacedSound } from "./CardSoundPlayer.tsx";

type Box = [left: number, top: number, width: number, height: number];
interface Around { box: Box; overflowX?: string; overflowY?: string; position?: string; display?: string; scrollWidth?: number }
interface Place { attributes?: Record<string, string>; sources?: Array<Record<string, string>>; box?: Box; style?: { direction?: string; textAlign?: string }; visible?: boolean; covered?: boolean; around?: Around[] }

const rect = ([left, top, width, height]: Box) => ({ left, top, width, height, right: left + width, bottom: top + height });
const withAttributes = (attributes: Record<string, string>) => ({ getAttribute: (name: string) => attributes[name] ?? null, hasAttribute: (name: string) => name in attributes });

/** A page of 1000 × 800 pixels; `around` goes from the inside out. */
function frameWith(...places: Place[]) {
  const elements = places.map(({ attributes = {}, sources = [], box = [20, 60, 300, 52], style, visible = true, covered = false, around = [] }) => {
    const parents = around.map(({ box, overflowX = "visible", overflowY = "visible", position = "static", display = "block", scrollWidth = box[2] }) => ({
      parentElement: null as unknown, style: { overflowX, overflowY, position, display }, getBoundingClientRect: () => rect(box),
      clientLeft: 0, clientTop: 0, clientWidth: box[2], clientHeight: box[3], scrollWidth, scrollHeight: box[3], scrollLeft: 0, scrollTop: 0,
    }));
    parents.forEach((parent, index) => { parent.parentElement = parents[index + 1] ?? null; });
    return {
      ...withAttributes(attributes), parentElement: parents[0] ?? null,
      querySelectorAll: () => sources.map(withAttributes),
      checkVisibility: () => visible,
      getBoundingClientRect: () => rect(box),
      contains(other: unknown) { return !covered && other === this; },
      style: { direction: "ltr", textAlign: "start", ...style },
    };
  });
  return {
    documentElement: { clientWidth: 1000, clientHeight: 800 },
    querySelectorAll: () => elements,
    elementFromPoint: (x: number, y: number) => elements.find((element) => { const box = element.getBoundingClientRect(); return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom; }) ?? null,
    defaultView: { getComputedStyle: (element: { style: object }) => element.style },
  } as unknown as Document;
}

const src = "blob:https://core.local/ton";
const sound = (changes: Partial<PlacedSound> = {}): PlacedSound => ({ index: 0, place: null as unknown as Element, sources: [{ src }], loop: false, left: 0, top: 0, width: 300, height: 52, hidden: false, ...changes });

test("a sound gets a player only where the card shows its place, and keeps its number", () => {
  const { placed } = placedSounds(frameWith(
    { attributes: { src }, box: [0, 0, 0, 0] },
    { attributes: { src }, box: [20, 200, 300, 52], visible: false },
    { attributes: { src, loop: "" } },
    { attributes: { src }, box: [20, 300, 300, 52], covered: true },
  ));
  assert.deepEqual(placed.map(({ index, loop, hidden, clip, left, top, width, height }) => ({ index, loop, hidden, clip, left, top, width, height })), [
    { index: 2, loop: true, hidden: false, clip: undefined, left: 20, top: 60, width: 300, height: 52 },
    { index: 3, loop: false, hidden: true, clip: undefined, left: 20, top: 300, width: 300, height: 52 },
  ]);
});

test("a player shows only the part of its place that the card shows", () => {
  const at = (around: Around[], box?: Box) => { const { placed: [{ clip, hidden }], scrollers } = placedSounds(frameWith({ attributes: { src }, box, around })); return { clip, hidden, scrollers: scrollers.length }; };
  const table = { overflowX: "auto", overflowY: "auto" };
  assert.deepEqual(at([{ box: [20, 0, 220, 200], ...table, scrollWidth: 400 }]), { clip: "inset(0px 80px 0px 0px)", hidden: false, scrollers: 1 });
  assert.deepEqual(at([{ box: [20, 0, 600, 200], ...table }]), { clip: undefined, hidden: false, scrollers: 0 });
  // Scrolled away it can come back, and the keyboard still reaches it; cut off for good it cannot.
  assert.deepEqual(at([{ box: [400, 0, 220, 200], ...table, scrollWidth: 700 }]), { clip: "inset(50%)", hidden: false, scrollers: 1 });
  assert.deepEqual(at([{ box: [20, 60, 300, 0], overflowX: "hidden", overflowY: "hidden" }]), { clip: "inset(50%)", hidden: true, scrollers: 0 });
  assert.deepEqual(at([{ box: [20, 60, 300, 30], overflowX: "hidden", overflowY: "hidden" }]), { clip: "inset(0px 0px 22px 0px)", hidden: false, scrollers: 0 });
  // The edge of the page cuts off too; an absolute element is not cut off by a static one around it.
  assert.deepEqual(at([], [900, 60, 300, 52]), { clip: "inset(0px 200px 0px 0px)", hidden: false, scrollers: 0 });
  const small: Around = { box: [20, 60, 100, 52], overflowX: "hidden", overflowY: "hidden" };
  assert.equal(at([{ box: [20, 60, 300, 52], position: "absolute" }, small]).clip, undefined);
  assert.equal(at([{ box: [20, 60, 300, 52], position: "absolute" }, { ...small, position: "relative" }]).clip, "inset(0px 200px 0px 0px)");
  assert.equal(at([{ ...small, display: "inline" }]).clip, undefined);
});

test("scrolling is followed without listeners and ends with the page", () => {
  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  let due: FrameRequestCallback | null = null;
  globalThis.requestAnimationFrame = (callback) => { due = callback; return 1; };
  globalThis.cancelAnimationFrame = () => { due = null; };
  try {
    let moved = 0;
    const table = { scrollLeft: 0, scrollTop: 0 };
    followScrolling([], () => { moved += 1; });
    assert.equal(due, null);
    const stop = followScrolling([table as Element], () => { moved += 1; });
    const draw = () => (due as FrameRequestCallback | null)?.(0);
    draw();
    assert.equal(moved, 0);
    table.scrollLeft = 40;
    draw();
    draw();
    assert.equal(moved, 1);
    stop();
    assert.equal(due, null);
  } finally {
    if (requestAnimationFrame === undefined) Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    else globalThis.requestAnimationFrame = requestAnimationFrame;
    if (cancelAnimationFrame === undefined) Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
    else globalThis.cancelAnimationFrame = cancelAnimationFrame;
  }
});

test("the host loads nothing that the frame's own policy forbids", () => {
  for (const address of ["https://tracker.example/ton.mp3", "//tracker.example/ton.mp3", "fehlt.mp3", "javascript:alert(1)", " blob:x"]) {
    assert.deepEqual(placedSounds(frameWith({ attributes: { src: address } })).placed[0].sources, [], address);
  }
  const markup = renderToStaticMarkup(<CardSoundPlayer label="Ton" mediaUrls={{}} sound={sound({ sources: [] })} />);
  assert.doesNotMatch(markup, /<audio|Lautstärke|Weitere Tonoptionen/);
  assert.match(markup, /<button[^>]*disabled[^>]*aria-label="Ton abspielen"/);
  assert.match(markup, /Ton nicht verfügbar/);
});

test("of several sources the browser chooses, as in the card; `src` rules them out", () => {
  const sources: Place["sources"] = [{ src: "fehlt.ogg", type: "audio/ogg" }, { src: "blob:a", type: "audio/ogg" }, { src: "data:audio/mpeg;base64,AA" }];
  const [placed] = placedSounds(frameWith({ sources })).placed;
  assert.deepEqual(placed.sources, [{ src: "blob:a", type: "audio/ogg" }, { src: "data:audio/mpeg;base64,AA", type: undefined }]);
  assert.match(renderToStaticMarkup(<CardSoundPlayer label="Ton" mediaUrls={{}} sound={sound({ sources: placed.sources })} />), /<source src="blob:a" type="audio\/ogg"\/><source src="data:audio\/mpeg;base64,AA"\/><\/audio>/);
  assert.deepEqual(placedSounds(frameWith({ attributes: { src }, sources })).placed[0].sources, [{ src, type: undefined }]);
});

test("in a wide card the player keeps its width and follows the text's alignment", () => {
  const left = (style?: Place["style"]) => placedSounds(frameWith({ box: [100, 60, 712, 52], style })).placed.map((sound) => [sound.left, sound.width]);
  assert.deepEqual(left(), [[100, 512]]);
  assert.deepEqual(left({ textAlign: "center" }), [[200, 512]]);
  assert.deepEqual(left({ textAlign: "right" }), [[300, 512]]);
  assert.deepEqual(left({ textAlign: "end" }), [[300, 512]]);
  assert.deepEqual(left({ direction: "rtl" }), [[300, 512]]);
  assert.deepEqual(left({ direction: "rtl", textAlign: "end" }), [[100, 512]]);
  assert.deepEqual(left({ direction: "rtl", textAlign: "left" }), [[100, 512]]);
});

test("the player starts nothing by itself and names its controls", () => {
  const markup = renderToStaticMarkup(<CardSoundPlayer label="Ton 2" mediaUrls={{}} sound={sound()} />);
  const audio = markup.match(/<audio[^>]*>/)?.[0] ?? "";
  assert.match(audio, /preload="metadata"/);
  assert.doesNotMatch(audio, /autoplay|controls/i);
  assert.match(markup, /role="group" aria-label="Ton 2"/);
  for (const name of ["Ton abspielen", "Stelle im Ton", "Lautstärke", "Weitere Tonoptionen"]) assert.match(markup, new RegExp(`aria-label="${name}"`));
});

test("times count seconds, minutes and hours", () => {
  assert.deepEqual([0, 0.9, 72.4, 185, 3725].map(soundTime), ["0:00", "0:00", "1:12", "3:05", "1:02:05"]);
});
