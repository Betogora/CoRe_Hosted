import assert from "node:assert/strict";
import test from "node:test";
import { options } from "preact";
import { installReactParity } from "./preactReactParity.ts";

/** The second timer queues behind the flush's own one, even when a stalled event loop fires the 35 ms and 60 ms timers in one pass. */
const frame = () => new Promise((resolve) => setTimeout(() => setTimeout(resolve), 60));
const microtasks = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

function setup() {
  const { diffed, requestAnimationFrame } = options;
  const listeners: Array<{ type: string; listener: (event: Event) => void; capture: boolean }> = [];
  installReactParity({ addEventListener: (type: string, listener: unknown, capture?: unknown) => listeners.push({ type, listener: listener as (event: Event) => void, capture: capture === true }) });
  const dispatch = (type: string, target: unknown = null, isTrusted = true) => {
    for (const entry of listeners.filter((candidate) => candidate.type === type).sort((a, b) => Number(b.capture) - Number(a.capture))) entry.listener({ type, target, isTrusted } as unknown as Event);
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
    await microtasks();
    assert.equal(idle, 0);
    await frame();
    assert.equal(idle, 1);

    dispatch("keydown");
    let afterInput = 0;
    queueMicrotask(() => options.requestAnimationFrame!(() => { afterInput += 1; }));
    await microtasks();
    assert.equal(afterInput, 1);
  } finally { restore(); }
});

test("a user event runs effects still waiting for the frame before its listeners, and only once", async () => {
  const { dispatch, restore } = setup();
  try {
    let flushes = 0;
    options.requestAnimationFrame!(() => { flushes += 1; });
    dispatch("keydown");
    assert.equal(flushes, 1);
    await frame();
    assert.equal(flushes, 1);
  } finally { restore(); }
});

test("focus events and events dispatched by code leave waiting effects to the frame", async () => {
  const { dispatch, restore } = setup();
  try {
    let flushes = 0;
    options.requestAnimationFrame!(() => { flushes += 1; });
    dispatch("focusin");
    dispatch("click", null, false);
    assert.equal(flushes, 0);
    await frame();
    assert.equal(flushes, 1);
  } finally { restore(); }
});

test("effects caused by those effects also run before the next frame", async () => {
  const { dispatch, restore } = setup();
  try {
    let chained = 0;
    dispatch("click");
    options.requestAnimationFrame!(() => options.requestAnimationFrame!(() => { chained += 1; }));
    await microtasks();
    assert.equal(chained, 1);
  } finally { restore(); }
});

test("a rejected input returns to the rendered value, as React does", async () => {
  const { render, input, restore } = setup();
  try {
    const minutes = { value: "25" };
    render("input", { type: "number", value: 25 }, minutes);
    minutes.value = "1.5";
    await input(minutes);
    assert.equal(minutes.value, "25");

    const cleared = { value: "0" };
    render("input", { type: "number", value: 0 }, cleared);
    cleared.value = "";
    await input(cleared);
    assert.equal(cleared.value, "0");

    const text = { value: "10" };
    render("input", { value: 10 }, text);
    text.value = "010";
    await input(text);
    assert.equal(text.value, "10");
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
