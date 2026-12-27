import assert from "node:assert/strict";
import test from "node:test";
import { createModalHistory, withoutModalDepth } from "./modalHistory.ts";

/** A browser history whose traversals arrive as popstate only on `deliver`, as in the browser after the current task. */
function fakeBrowser(routes: string[]) {
  const stack: unknown[] = routes.map((route) => ({ route }));
  let index = stack.length - 1;
  const pending: number[] = [];
  const modals = createModalHistory();
  const routePops: unknown[] = [];
  const browser = {
    history: {
      get state() {
        return stack[index];
      },
      pushState(state: unknown) {
        stack.splice(index + 1, stack.length, state);
        index += 1;
      },
      replaceState(state: unknown) {
        stack[index] = state;
      },
      go(delta: number) {
        pending.push(delta);
      },
    },
    /** Writes a route's entry as the app does. */
    write(route: string, replace = false) {
      modals.write((replaceEntry) => {
        if (replaceEntry) browser.history.replaceState({ route });
        else browser.history.pushState({ route });
      }, replace);
    },
    modals,
    routePops,
    get stack() {
      return stack.slice(0, index + 1);
    },
    get forward() {
      return stack.length - index - 1;
    },
    /** The user's Back or Forward. */
    travel(delta: number) {
      pending.push(delta);
      browser.deliver();
    },
    deliver() {
      while (pending.length) {
        index = Math.max(0, Math.min(stack.length - 1, index + pending.shift()!));
        const state = stack[index];
        if (!modals.handlePopState(state)) routePops.push(state);
      }
    },
  };
  modals.attach(browser);
  return browser;
}

test("an opened dialog gets an entry that repeats the route's entry", () => {
  const browser = fakeBrowser(["a"]);
  browser.modals.open(() => {});
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }]);
});

test("Back closes the topmost dialog and leaves the route alone", () => {
  const browser = fakeBrowser(["a"]);
  const closed: string[] = [];
  let releaseLower = () => {};
  let releaseUpper = () => {};
  releaseLower = browser.modals.open(() => {
    closed.push("lower");
    releaseLower();
  });
  releaseUpper = browser.modals.open(() => {
    closed.push("upper");
    releaseUpper();
  });
  browser.travel(-1);
  assert.deepEqual(closed, ["upper"]);
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }]);
  browser.travel(-1);
  assert.deepEqual(closed, ["upper", "lower"]);
  assert.deepEqual(browser.stack, [{ route: "a" }]);
  assert.deepEqual(browser.routePops, [{ route: "a", coreModalDepth: 1 }, { route: "a" }]);
});

test("a dialog that asks before closing keeps its entry, so the next Back reaches it again", () => {
  const browser = fakeBrowser(["a"]);
  let asked = 0;
  browser.modals.open(() => {
    asked += 1;
  });
  browser.travel(-1);
  browser.travel(-1);
  assert.equal(asked, 2);
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }]);
});

test("closing a dialog in the page removes its entry without a route step", () => {
  const browser = fakeBrowser(["a", "b"]);
  const release = browser.modals.open(() => {});
  release();
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "b" }]);
  assert.deepEqual(browser.routePops, []);
});

test("a route written while dialogs are open lands on the route's own entry", () => {
  const browser = fakeBrowser(["a"]);
  const release = browser.modals.open(() => {});
  browser.modals.open(() => {});
  browser.write("b");
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }, { route: "a", coreModalDepth: 2 }]);
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "b" }]);
  release();
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "b" }]);
  assert.deepEqual(browser.routePops, []);
});

test("a new route takes the place of a single dialog's entry at once, so an immediate Back reaches the route below", () => {
  const browser = fakeBrowser(["a", "b"]);
  const release = browser.modals.open(() => {});
  browser.write("c");
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "b" }, { route: "c" }]);
  release();
  browser.travel(-1);
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "b" }]);
  assert.deepEqual(browser.routePops, [{ route: "b" }]);
});

test("a new route leaves no entry of an already closed upper dialog ahead of it", () => {
  const browser = fakeBrowser(["a"]);
  browser.modals.open(() => {});
  browser.modals.open(() => {})();
  browser.deliver();
  browser.write("b");
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "b" }]);
  assert.equal(browser.forward, 0);
});

test("replacing the route under a dialog replaces the route's own entry", () => {
  const browser = fakeBrowser(["a"]);
  browser.modals.open(() => {});
  browser.write("b", true);
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "b" }]);
});

test("route steps count from the route's entry below the open dialogs", () => {
  const browser = fakeBrowser(["a", "b"]);
  browser.modals.open(() => {});
  browser.modals.go(-1);
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }]);
  assert.deepEqual(browser.routePops, [{ route: "a" }]);
});

test("a dialog opened while a step travels gets its entry where the step arrives", () => {
  const browser = fakeBrowser(["a"]);
  const release = browser.modals.open(() => {});
  release();
  browser.modals.open(() => {});
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }]);
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }]);
  assert.equal(browser.forward, 0);
});

test("a dialog that closes before its entry was written gets none", () => {
  const browser = fakeBrowser(["a"]);
  const first = browser.modals.open(() => {});
  first();
  browser.modals.open(() => {})();
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }]);
});

test("Forward onto the entry of a closed dialog returns to the route", () => {
  const browser = fakeBrowser(["a"]);
  const release = browser.modals.open(() => {});
  release();
  browser.deliver();
  browser.travel(1);
  assert.deepEqual(browser.stack, [{ route: "a" }]);
});

test("detach forgets the dialogs and writes nothing more", () => {
  const browser = fakeBrowser(["a"]);
  const detach = browser.modals.attach(browser);
  const release = browser.modals.open(() => {});
  detach();
  release();
  browser.modals.open(() => {});
  browser.deliver();
  assert.deepEqual(browser.stack, [{ route: "a" }, { route: "a", coreModalDepth: 1 }]);
});

test("a route's entry drops the depth a reload on a dialog's entry left in the state", () => {
  assert.deepEqual(withoutModalDepth({ route: "karten", coreModalDepth: 1 }), { route: "karten" });
  assert.equal(withoutModalDepth(null), null);
});
