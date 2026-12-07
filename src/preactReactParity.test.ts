import assert from "node:assert/strict";
import test from "node:test";
import { options } from "preact";
import { installReactParity } from "./preactReactParity.ts";

function setup() {
  const { diffed, requestAnimationFrame } = options;
  const listeners: Array<{ type: string; listener: (event: Event) => void; capture: boolean }> = [];
  installReactParity({ addEventListener: (type: string, listener: unknown, capture?: unknown) => listeners.push({ type, listener: listener as (event: Event) => void, capture: capture === true }) });
  const dispatch = (type: string, target: unknown = null) => {
    for (const entry of listeners.filter((candidate) => candidate.type === type).sort((a, b) => Number(b.capture) - Number(a.capture))) entry.listener({ target } as unknown as Event);
  };
  const render = (type: string, props: Record<string, unknown>, element: object) => options.diffed?.({ type, props, __e: element } as never);
  const input = async (field: { value: string }, handler: () => void = () => undefined) => {
    dispatch("input", field);
    handler();
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { dispatch, render, input, restore: () => Object.assign(options, { diffed, requestAnimationFrame }) };
}

test("after a user event effects run right after the render, otherwise after the next frame", async () => {
  const { dispatch, restore } = setup();
  try {
    let idle = 0;
    options.requestAnimationFrame!(() => { idle += 1; });
    await Promise.resolve();
    assert.equal(idle, 0);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(idle, 1);

    dispatch("keydown");
    let afterInput = 0;
    queueMicrotask(() => options.requestAnimationFrame!(() => { afterInput += 1; }));
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(afterInput, 1);
  } finally { restore(); }
});

test("a rejected input returns to the rendered value, as React does", async () => {
  const { render, input, restore } = setup();
  try {
    const field = { value: "25" };
    render("input", { type: "number", value: 25 }, field);
    field.value = "1.5";
    await input(field);
    assert.equal(field.value, "25");
  } finally { restore(); }
});

test("accepted input, number drafts and uncontrolled fields keep what was typed", async () => {
  const { render, input, restore } = setup();
  try {
    const text = { value: "a" };
    render("textarea", { value: "a" }, text);
    text.value = "ab";
    await input(text, () => render("textarea", { value: "ab" }, text));
    assert.equal(text.value, "ab");

    const number = { value: "1" };
    render("input", { type: "number", value: 1 }, number);
    number.value = "1.";
    await input(number);
    assert.equal(number.value, "1.");

    const free = { value: "" };
    render("input", { defaultValue: "x" }, free);
    free.value = "frei";
    await input(free);
    assert.equal(free.value, "frei");
  } finally { restore(); }
});
