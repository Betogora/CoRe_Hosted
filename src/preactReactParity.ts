import { options } from "preact";

/** `__e` is Preact's mangled `_dom`, the same field Preact Signals reads. */
type RenderedVNode = { type: unknown; props: { type?: unknown; value?: unknown }; __e?: unknown };
type TextField = { value: string };

const UNCONTROLLED_INPUT_TYPES = new Set(["checkbox", "radio", "file"]);
const DISCRETE_EVENTS = ["beforeinput", "change", "click", "contextmenu", "copy", "cut", "dblclick", "drop", "focusin", "focusout", "input", "keydown", "keyup", "mousedown", "mouseup", "paste", "pointerdown", "pointerup", "popstate", "submit", "touchend", "touchstart"];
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
  const markDiscrete = () => {
    if (discrete) return;
    discrete = true;
    setTimeout(() => { discrete = false; });
  };
  for (const type of DISCRETE_EVENTS) target.addEventListener(type, markDiscrete, true);
  options.requestAnimationFrame = (flush) => (discrete ? queueMicrotask(flush) : afterNextFrame(flush));

  const renderedValues = new WeakMap<object, unknown>();
  const previousDiffed = options.diffed;
  options.diffed = (vnode) => {
    const { type, props, __e: element } = vnode as unknown as RenderedVNode;
    if ((type === "input" && !UNCONTROLLED_INPUT_TYPES.has(String(props.type))) || type === "textarea") {
      if (props.value == null) renderedValues.delete(element as object);
      else renderedValues.set(element as object, props.value);
    }
    previousDiffed?.(vnode);
  };
  const restore = (event: Event) => {
    const field = event.target as unknown as TextField | null;
    if (!field || !renderedValues.has(field)) return;
    // Queued after the handler's state update, whose render Preact also runs in a microtask.
    queueMicrotask(() => {
      const value = renderedValues.get(field);
      // Loose like React, so a number field keeps "1." for the rendered 1.
      if (value != null && field.value != value) field.value = String(value);
    });
  };
  target.addEventListener("input", restore);
  target.addEventListener("change", restore);
}
