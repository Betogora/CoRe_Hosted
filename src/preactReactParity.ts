import { options } from "preact";

/** `__e` is Preact's mangled `_dom`, the same field Preact Signals reads. */
type RenderedVNode = { type: unknown; props: { type?: unknown; value?: unknown }; __e?: unknown };
type TextField = { value: string };

const UNCONTROLLED_INPUT_TYPES = new Set(["checkbox", "radio", "file"]);
const DISCRETE_EVENTS = ["beforeinput", "change", "click", "contextmenu", "copy", "cut", "dblclick", "drop", "focusin", "focusout", "input", "keydown", "keyup", "mousedown", "mouseup", "paste", "pointerdown", "pointerup", "popstate", "submit", "touchend", "touchstart"];
/** Input the browser delivers as a task of its own, never in the middle of a render as focus events can be. */
const DEVICE_EVENTS = new Set(["click", "contextmenu", "dblclick", "keydown", "keyup", "mousedown", "mouseup", "pointerdown", "pointerup", "touchend", "touchstart"]);
/** Preact's own fallback when no frame comes, for example in a hidden tab. */
const FRAME_TIMEOUT_MS = 35;

function afterNextFrame(callback: () => void) {
  const done = () => {
    clearTimeout(timeout);
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    setTimeout(callback);
  };
  const timeout = setTimeout(done, FRAME_TIMEOUT_MS);
  const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(done) : 0;
}

/**
 * Gives `preact/compat` two React behaviors the app relies on. After a user event, React runs effects and unmount
 * cleanups right after the render, before the next event; Preact waits for the next frame, so a quick second input
 * met state from before the first. And React writes a controlled field's value back after an input its state rejects;
 * Preact renders nothing when the state stays the same, so the rejected text stayed visible.
 */
export function installReactParity(target: Pick<EventTarget, "addEventListener">) {
  let discrete = false;
  /** Preact's flush while one waits for the next frame: Preact schedules again only once its queue has run empty. */
  let frameFlush: (() => void) | null = null;
  let flushQueued = false;
  const markDiscrete = (event: Event) => {
    // As React does, effects still waiting for the frame run before the event reaches its listeners, so a listener an
    // effect adds (a dialog's Escape) already hears a key pressed right after the render. A focus event that `focus()`
    // raises during a render must not run them before Preact has set that render's refs.
    if (event.isTrusted && DEVICE_EVENTS.has(event.type)) frameFlush?.();
    if (discrete) return;
    discrete = true;
    setTimeout(() => { discrete = false; });
  };
  // Effects that the event's effects cause run in the same task too: React runs them in a task right after, Preact
  // only after the next frame, which let a key pressed meanwhile meet the old focus.
  const flushAfterRender = (flush: () => void) => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      flush();
    });
  };
  for (const type of DISCRETE_EVENTS) target.addEventListener(type, markDiscrete, true);
  options.requestAnimationFrame = (flush) => {
    if (discrete) {
      flushAfterRender(flush);
      return;
    }
    const scheduled = () => {
      if (frameFlush !== scheduled) return;
      frameFlush = null;
      flush();
    };
    frameFlush = scheduled;
    afterNextFrame(scheduled);
  };

  const renderedValues = new WeakMap<object, { value: unknown; number: boolean }>();
  const previousDiffed = options.diffed;
  options.diffed = (vnode) => {
    const { type, props, __e: element } = vnode as unknown as RenderedVNode;
    if ((type === "input" && !UNCONTROLLED_INPUT_TYPES.has(String(props.type))) || type === "textarea") {
      if (props.value == null) renderedValues.delete(element as object);
      else renderedValues.set(element as object, { value: props.value, number: props.type === "number" });
    }
    previousDiffed?.(vnode);
  };
  const restore = (event: Event) => {
    const field = event.target as unknown as TextField | null;
    if (!field || !renderedValues.has(field)) return;
    // Queued after the handler's state update, whose render Preact also runs in a microtask.
    queueMicrotask(() => {
      const rendered = renderedValues.get(field);
      if (!rendered) return;
      const { value, number } = rendered;
      // As in React: a number field compares loosely, so it keeps "1." for the rendered 1, but an empty field shows 0.
      const differs = number ? (value === 0 && field.value === "") || field.value != value : field.value !== String(value);
      if (differs) field.value = String(value);
    });
  };
  target.addEventListener("input", restore);
  target.addEventListener("change", restore);
}
