import assert from "node:assert/strict";
import test from "node:test";
import { createSyncEngine } from "./syncEngine.ts";
import { SYNC_MUTATION_TYPES } from "./syncMutationPlanner.ts";

function createMemoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

function createTestOutbox(storage = createMemoryStorage()) {
  const read = () => JSON.parse(storage.getItem("outbox") ?? "[]") as any[];
  const write = (rows: any[]) => { storage.setItem("outbox", JSON.stringify(rows)); return rows; };
  return {
    enqueue(input: any) {
      const existing = read().find((row) => row.id === input.id);
      if (existing) return existing;
      const mutation = { userId: "user-1", deviceId: null, table: null, entityId: null, baseRevision: null, payload: {}, createdAt: "2026-07-09T09:00:00.000Z", flushedAt: null, retryCount: 0, ...input };
      write([...read(), mutation]);
      return mutation;
    },
    listPending: () => read().filter((row) => !row.flushedAt),
    markFailed(ids: string[], error: unknown) { const selected = new Set(ids); return write(read().map((row) => selected.has(row.id) ? { ...row, retryCount: row.retryCount + 1, lastError: String((error as Error)?.message ?? error) } : row)); },
    remove(ids: string[]) { const selected = new Set(ids); return write(read().filter((row) => !selected.has(row.id))); },
    count: () => read().filter((row) => !row.flushedAt).length,
    hasUnsaved: () => false,
    readEntities: async () => new Map(),
    confirmRevisions() {},
    flushPersistence: async () => {},
    exclusive: <T>(work: () => Promise<T>) => work(),
  };
}

/** Queues like a repository write: the mutation lands in the outbox, then the engine hears of the local change. */
function createTestEngine(options: any) {
  const engine = createSyncEngine(options);
  let created = 0;
  return Object.assign(engine, {
    queue(input: any) {
      created += 1;
      options.outbox.enqueue({ id: `mutation-${created}`, deviceId: options.device?.id ?? null, entityId: input.payload?.event?.id ?? null, ...input });
      engine.requestSync();
    },
  });
}

function createNetworkTarget(initialOnline = true) {
  const listeners = new Map<string, Set<() => void>>();
  return {
    navigator: { onLine: initialOnline },
    addEventListener(type: string, listener: () => void) {
      const selected = listeners.get(type) ?? new Set();
      selected.add(listener);
      listeners.set(type, selected);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    setOnline(online: boolean) {
      this.navigator.onLine = online;
      for (const listener of listeners.get(online ? "online" : "offline") ?? []) listener();
    },
    dispatch(type: string) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
}

function createDocumentTarget(initialVisibility: "visible" | "hidden" = "visible") {
  const listeners = new Map<string, Set<() => void>>();
  return {
    visibilityState: initialVisibility,
    addEventListener(type: string, listener: () => void) {
      const selected = listeners.get(type) ?? new Set();
      selected.add(listener);
      listeners.set(type, selected);
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
    setVisibility(visibilityState: "visible" | "hidden") {
      this.visibilityState = visibilityState;
      for (const listener of listeners.get("visibilitychange") ?? []) listener();
    },
  };
}

function createFakeTimers() {
  let nextId = 1;
  const tasks = new Map<number, () => void>();
  const delays: number[] = [];
  return {
    delays,
    setTimer(callback: () => void, delay: number) {
      const id = nextId++;
      tasks.set(id, callback);
      delays.push(delay);
      return id;
    },
    clearTimer(id: number) { tasks.delete(id); },
    count() { return tasks.size; },
    async runNext() {
      const [id, callback] = tasks.entries().next().value ?? [];
      if (!callback) return;
      tasks.delete(id as number);
      callback();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

function waitForAsyncWork() {
  return new Promise((resolve) => setImmediate(resolve));
}

const device = Object.freeze({ id: "device-a", label: "Chrome", userAgent: "Test" });

function acknowledgingAdapter(onBatch?: (mutations: any[]) => void) {
  return {
    async registerDevice() {},
    async applyMutationBatch(mutations: any[]) {
      onBatch?.(mutations);
      return {
        acknowledgedMutationIds: mutations.map((mutation) => mutation.id),
        failedMutationIds: [],
      };
    },
  };
}

test("manual sync pulls cloud deltas even when the outbox is empty", async () => {
  let pulls = 0;
  const engine = createTestEngine({
    adapter: {},
    outbox: createTestOutbox(),
    device,
    async pullChanges() { pulls += 1; },
  });

  const result = await engine.syncNow();

  assert.equal(pulls, 1);
  assert.equal(result.mutations, 0);
  assert.equal(result.syncStatus.status, "saved");
});

function prefilledOutbox(mutations: any[]) {
  const storage = createMemoryStorage();
  storage.setItem("outbox", JSON.stringify(mutations.map((mutation) => ({ userId: "user-1", deviceId: device.id, table: null, entityId: null, baseRevision: null, payload: {}, createdAt: "2026-07-09T09:00:00.000Z", flushedAt: null, retryCount: 0, ...mutation }))));
  return createTestOutbox(storage);
}

const noteMutations = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `note-${String(index).padStart(4, "0")}`, type: SYNC_MUTATION_TYPES.entityMutation, entityId: `note-${index}`, table: "notes", payload: {} }));

test("a large outbox goes out in slices, each confirmed locally before the next is sent", async () => {
  const outbox = prefilledOutbox(noteMutations(2_500));
  const pendingBeforeSlice: number[] = [];
  const engine = createTestEngine({
    adapter: acknowledgingAdapter((mutations) => { pendingBeforeSlice.push(outbox.count()); assert.equal(mutations.length <= 1_000, true); }),
    outbox,
    device,
  });

  const result = await engine.syncNow();

  assert.deepEqual(pendingBeforeSlice, [2_500, 1_500, 500]);
  assert.equal(outbox.count(), 0);
  assert.equal(result.syncStatus.status, "saved");
});

test("a take-back waits when its answer failed in an earlier slice", async () => {
  const outbox = prefilledOutbox([
    ...Array.from({ length: 999 }, (_, index) => ({ id: `review_event-${index}`, type: SYNC_MUTATION_TYPES.reviewAtomic, payload: { event: { id: `event-${index}` } } })),
    { id: "review_event-a", type: SYNC_MUTATION_TYPES.reviewAtomic, payload: { event: { id: "event-a" } } },
    { id: "review_undo_event-a", type: SYNC_MUTATION_TYPES.reviewUndo, payload: { event: { id: "event-a" } } },
  ]);
  const sent: string[] = [];
  const engine = createTestEngine({
    adapter: {
      async registerDevice() {},
      async applyMutationBatch(mutations: any[]) {
        sent.push(...mutations.map((mutation) => mutation.id));
        const failed = mutations.filter((mutation) => mutation.id === "review_event-a").map((mutation) => mutation.id);
        return {
          acknowledgedMutationIds: mutations.map((mutation) => mutation.id).filter((id) => !failed.includes(id)),
          failedMutationIds: failed,
          failures: failed.map((mutationId) => ({ mutationId, error: new Error("offline") })),
        };
      },
    },
    outbox,
    device,
    setTimer: () => 1,
    clearTimer: () => undefined,
  });

  const result = await engine.syncNow();
  assert.equal(result.deferred, true);

  assert.equal(sent.includes("review_undo_event-a"), false);
  assert.deepEqual(outbox.listPending().map((mutation) => mutation.id).sort(), ["review_event-a", "review_undo_event-a"]);
});

test("after sending, conflicts are listed alongside the pull and stored once it applied", async () => {
  const order: string[] = [];
  let finishPull!: () => void;
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(),
    async listConflicts() { order.push("list"); return [{ id: "conflict-a" }]; },
    outbox: createTestOutbox(),
    device,
    pullChanges: () => { order.push("pull"); return new Promise<void>((resolve) => { finishPull = () => { order.push("pulled"); resolve(); }; }); },
    async persistConflictState(conflicts: unknown[]) { order.push(`store ${conflicts.length}`); },
  });
  engine.queue({ id: "review-a", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-a", table: "cards", payload: {} });

  const flushed = engine.syncNow();
  await waitForAsyncWork();
  assert.deepEqual(order, ["list", "pull"]);
  finishPull();
  const result = await flushed;

  assert.deepEqual(order, ["list", "pull", "pulled", "store 1"]);
  assert.equal(result.syncStatus.status, "conflict");
});

test("a failed pull reports its own error and leaves the parallel conflict listing without an unhandled rejection", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const stored: unknown[] = [];
    const engine = createTestEngine({
      adapter: acknowledgingAdapter(),
      async listConflicts() { throw new Error("conflicts down"); },
      outbox: createTestOutbox(),
      device,
      async pullChanges() { throw new Error("pull down"); },
      async persistConflictState(conflicts: unknown[]) { stored.push(conflicts); },
    });
    engine.queue({ id: "card-a", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-a", table: "cards", payload: {} });

    await assert.rejects(engine.syncNow(), /pull down/);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(stored, []);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("a sync the server reported conflict-free skips listing conflicts only while nothing was sent", async () => {
  let listed = 0;
  const persisted: unknown[][] = [];
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(),
    async listConflicts() { listed += 1; return []; },
    outbox: createTestOutbox(),
    device,
    async persistConflictState(conflicts: unknown[]) { persisted.push(conflicts); },
  });

  const idle = await engine.syncNow({ conflictsKnownEmpty: true });
  assert.equal(listed, 0);
  assert.deepEqual(persisted, [[]]);
  assert.equal(idle.syncStatus.status, "saved");

  engine.queue({ id: "card-a", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-a", table: "cards", payload: {} });
  await engine.syncNow({ conflictsKnownEmpty: true });
  assert.equal(listed, 1);
});

test("a change the cloud holds in another version is merged and sent again within the same sync", async () => {
  const outbox = createTestOutbox();
  const merged: unknown[] = [];
  const batches: Array<Array<[string, number | null]>> = [];
  let pulls = 0;
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        batches.push(mutations.map((mutation) => [mutation.id, mutation.baseRevision]));
        const changed = mutations.filter((mutation) => mutation.id === "card-a" && mutation.baseRevision === 1);
        return {
          acknowledgedMutationIds: mutations.filter((mutation) => !changed.includes(mutation)).map((mutation) => mutation.id),
          failedMutationIds: [],
          versions: changed.map((mutation) => ({ table: "cards", entityId: mutation.entityId })),
        };
      },
    },
    outbox: Object.assign(outbox, {
      async applyCloudVersions(versions: unknown[]) {
        merged.push(...versions);
        const [mutation] = outbox.listPending().filter((pending) => pending.id === "card-a");
        outbox.remove(["card-a"]);
        outbox.enqueue({ ...mutation, baseRevision: 5 });
        return ["card-a"];
      },
    }),
    device,
    async pullChanges() { pulls += 1; },
  });
  engine.queue({ id: "card-a", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-a", table: "cards", baseRevision: 1, payload: {} });
  engine.queue({ id: "card-b", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-b", table: "cards", baseRevision: 1, payload: {} });

  const result = await engine.syncNow();

  assert.deepEqual(merged, [{ table: "cards", entityId: "card-a" }]);
  assert.deepEqual(batches, [[["card-a", 1], ["card-b", 1]], [["card-a", 5]]]);
  assert.deepEqual([pulls, engine.pendingCount(), result.syncStatus.status], [1, 0, "saved"]);
});

test("autosync interval controls both periodic and debounced local triggers", () => {
  const activeTimers = createFakeTimers();
  const active = createTestEngine({
    adapter: acknowledgingAdapter(), outbox: createTestOutbox(), device,
    setTimer: activeTimers.setTimer, clearTimer: activeTimers.clearTimer,
  });
  const stopActive = active.startSyncLifecycle({ intervalMinutes: 5, onStatus() {} });
  active.requestSync();
  assert.deepEqual(activeTimers.delays, [300_000, 400]);
  stopActive();

  const manualTimers = createFakeTimers();
  const manual = createTestEngine({
    adapter: acknowledgingAdapter(), outbox: createTestOutbox(), device,
    setTimer: manualTimers.setTimer, clearTimer: manualTimers.clearTimer,
  });
  const stopManual = manual.startSyncLifecycle({ intervalMinutes: 0, onStatus() {} });
  manual.requestSync();
  assert.equal(manualTimers.count(), 0);
  stopManual();
});

test("a change queued before the lifecycle started goes out when it starts, not with the interval", async () => {
  const timers = createFakeTimers();
  let batches = 0;
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(() => { batches += 1; }), outbox: createTestOutbox(), device,
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });
  engine.queue({ id: "early", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  assert.equal(timers.count(), 0);
  const stop = engine.startSyncLifecycle({ intervalMinutes: 5, onStatus() {} });
  await waitForAsyncWork();
  assert.deepEqual([batches, engine.pendingCount(), timers.delays], [1, 0, [300_000]]);
  stop();
});

test("a lifecycle started offline schedules its interval once the network returns", () => {
  const timers = createFakeTimers();
  const networkTarget = createNetworkTarget(false);
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(), outbox: createTestOutbox(), device, networkTarget,
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });
  const stop = engine.startSyncLifecycle({ intervalMinutes: 5, onStatus() {} });
  assert.equal(timers.delays.includes(300_000), false);
  networkTarget.setOnline(true);
  assert.equal(timers.delays.includes(300_000), true);
  stop();
});

test("focus and visibility run a full sync only for active automatic lifecycle", async () => {
  const networkTarget = createNetworkTarget();
  const documentTarget = createDocumentTarget();
  let pulls = 0;
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(), outbox: createTestOutbox(), device,
    networkTarget, documentTarget,
    async pullChanges() { pulls += 1; },
  });
  const stop = engine.startSyncLifecycle({ intervalMinutes: 5, onStatus() {} });

  networkTarget.dispatch("focus");
  await waitForAsyncWork();
  assert.equal(pulls, 1);
  documentTarget.setVisibility("hidden");
  networkTarget.dispatch("focus");
  await waitForAsyncWork();
  assert.equal(pulls, 1);
  documentTarget.setVisibility("visible");
  await waitForAsyncWork();
  assert.equal(pulls, 2);

  stop();
  networkTarget.dispatch("focus");
  await waitForAsyncWork();
  assert.equal(pulls, 2);
});

test("hiding or leaving the page sends pending changes at once", async () => {
  const networkTarget = createNetworkTarget();
  const documentTarget = createDocumentTarget();
  const timers = createFakeTimers();
  let batches = 0;
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(() => { batches += 1; }), outbox: createTestOutbox(), device,
    networkTarget, documentTarget, setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });
  const stop = engine.startSyncLifecycle({ intervalMinutes: 5, onStatus() {} });

  documentTarget.setVisibility("hidden");
  await waitForAsyncWork();
  assert.equal(batches, 0, "nothing pending, nothing sent");
  engine.queue({ id: "hidden", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  documentTarget.setVisibility("hidden");
  await waitForAsyncWork();
  assert.deepEqual([batches, engine.pendingCount()], [1, 0], "hidden before the debounce ran");
  engine.queue({ id: "pagehide", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  networkTarget.dispatch("pagehide");
  await waitForAsyncWork();
  assert.deepEqual([batches, engine.pendingCount()], [2, 0]);
  stop();
});

test("entity batches preserve foreign-key order", async () => {
  const order: string[] = [];
  const engine = createTestEngine({
    adapter: acknowledgingAdapter((batch) => order.push(...batch.map((mutation) => mutation.table))),
    outbox: createTestOutbox(),
    device,
  });

  for (const table of ["review_events", "card_variants", "cards", "note_sources", "notes", "decks", "note_type_sources"]) {
    engine.queue({
      id: `mutation-${table}`,
      type: SYNC_MUTATION_TYPES.entityMutation,
      entityId: table,
      table, payload: {},
    });
  }
  await engine.flush();

  assert.deepEqual(order, ["note_type_sources", "decks", "notes", "note_sources", "cards", "card_variants", "review_events"]);
});

test("removals follow every change, and a card its content no longer asks for goes before the card that takes its place", async () => {
  const order: string[] = [];
  const engine = createTestEngine({
    adapter: acknowledgingAdapter((batch) => order.push(...batch.map((mutation) => `${mutation.payload.tombstone ? "delete" : "upsert"}:${mutation.table}`))),
    outbox: createTestOutbox(),
    device,
  });
  const tombstone = { deletedAt: "2026-07-09T09:00:00.000Z", tombstone: true };

  engine.queue({ id: "delete-deck", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "decks-old", table: "decks", baseRevision: 1, payload: tombstone });
  engine.queue({ id: "delete-note", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "notes-old", table: "notes", baseRevision: 1, payload: tombstone });
  engine.queue({ id: "delete-card", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "cards-old", table: "cards", baseRevision: 1, payload: tombstone });
  engine.queue({ id: "replaced-card", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "cards-replaced", table: "cards", baseRevision: 1, payload: { ...tombstone, promptGone: { noteId: "note-new", promptKey: "forward" } } });
  engine.queue({ id: "upsert-card", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-new", table: "cards", payload: {} });
  engine.queue({ id: "upsert-note", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "note-new", table: "notes", payload: {} });
  await engine.flush();

  assert.deepEqual(order, ["upsert:notes", "delete:cards", "upsert:cards", "delete:decks", "delete:notes", "delete:cards"]);
});

test("confirmed rows update only affected local records before acknowledgement", async () => {
  const persisted: any[] = [];
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        return {
          acknowledgedMutationIds: mutations.map((mutation) => mutation.id),
          failedMutationIds: [],
          persistedRows: [{ table: "cards", row: { id: "card-1", revision: 4 } }],
        };
      },
    },
    outbox: createTestOutbox(),
    device,
    async persistMutationAcknowledgements(rows: any[]) {
      persisted.push(...rows);
    },
  });
  engine.queue({ id: "card", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });

  await engine.flush();

  assert.deepEqual(persisted, [{ table: "cards", row: { id: "card-1", revision: 4 } }]);
  assert.equal(engine.pendingCount(), 0);
});

test("partial acknowledgement retries only the remaining mutation", async () => {
  const batches: string[][] = [];
  let attempt = 0;
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        batches.push(mutations.map((mutation) => mutation.id));
        attempt += 1;
        return attempt === 1
          ? { acknowledgedMutationIds: ["first"], failedMutationIds: ["second"], failures: [{ mutationId: "second", error: Object.assign(new Error("später"), { status: 503 }) }] }
          : { acknowledgedMutationIds: ["second"], failedMutationIds: [] };
      },
    },
    outbox: createTestOutbox(),
    device,
  });
  engine.queue({ id: "first", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  engine.queue({ id: "second", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });

  const first = await engine.flush();
  assert.equal(first.deferred, true);
  assert.equal(engine.pendingCount(), 1);
  await engine.flush({ force: true });

  assert.deepEqual(batches, [["first", "second"], ["second"]]);
  assert.equal(engine.pendingCount(), 0);
});

test("a change that replaces one already sent goes out in the same flush", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const batches: string[][] = [];
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        batches.push(mutations.map((mutation) => mutation.id));
        if (batches.length === 1) await gate;
        return { acknowledgedMutationIds: mutations.map((mutation) => mutation.id), failedMutationIds: [] };
      },
    },
    outbox: createTestOutbox(),
    device,
  });
  engine.queue({ id: "first", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });
  const active = engine.flush();
  await waitForAsyncWork();
  engine.queue({ id: "second", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });
  release();
  await active;
  assert.equal(engine.pendingCount(), 0);
  assert.deepEqual(batches, [["first"], ["second"]]);
});

test("a card changed again before its turn still goes out before the reviews that refer to it", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const batches: string[][] = [];
  const outbox = createTestOutbox();
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        batches.push(mutations.map((mutation) => mutation.id));
        if (batches.length === 1) await gate;
        return { acknowledgedMutationIds: mutations.map((mutation) => mutation.id), failedMutationIds: [] };
      },
    },
    outbox,
    device,
  });
  engine.queue({ id: "note", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "note-1", table: "notes", payload: {} });
  engine.queue({ id: "card", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });
  engine.queue({ id: "review", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "review-1", table: "review_events", payload: {} });
  const active = engine.flush();
  await waitForAsyncWork();
  outbox.remove(["card"]);
  engine.queue({ id: "card-again", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });
  release();
  await active;

  assert.deepEqual(batches, [["note"], ["card-again"], ["review"]]);
});

test("a flush requested during an active flush sends mutations queued meanwhile", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const batches: string[][] = [];
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        batches.push(mutations.map((mutation) => mutation.id));
        if (batches.length === 1) await gate;
        return { acknowledgedMutationIds: mutations.map((mutation) => mutation.id), failedMutationIds: [] };
      },
    },
    outbox: createTestOutbox(),
    device,
  });
  engine.queue({ id: "card", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });
  const active = engine.flush();
  await waitForAsyncWork();
  engine.queue({ id: "variant", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "variant-1", table: "card_variants", payload: {} });
  void engine.flush({ force: true });
  release();
  await active;
  await waitForAsyncWork();

  assert.deepEqual(batches, [["card"], ["variant"]]);
  assert.equal(engine.pendingCount(), 0);
});

test("concurrent flush calls share one request", async () => {
  let calls = 0;
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(() => { calls += 1; }),
    outbox: createTestOutbox(),
    device,
  });
  engine.queue({ id: "one", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });

  await Promise.all([engine.flush(), engine.flush()]);
  assert.equal(calls, 1);
});

test("offline lifecycle keeps the outbox and flushes once after reconnect", async () => {
  const networkTarget = createNetworkTarget(false);
  let calls = 0;
  const statuses: string[] = [];
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(() => { calls += 1; }),
    outbox: createTestOutbox(),
    device,
    networkTarget,
  });
  engine.queue({ id: "offline", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  const stop = engine.startSyncLifecycle({ intervalMinutes: 5, onStatus: (status: any) => statuses.push(status.status) });

  assert.equal((await engine.flush()).offline, true);
  assert.equal(engine.pendingCount(), 1);
  networkTarget.setOnline(true);
  await waitForAsyncWork();

  assert.equal(calls, 1);
  assert.equal(engine.pendingCount(), 0);
  assert.equal(statuses.includes("offline"), true);
  stop();
});

test("offline warnt der Status, wenn Änderungen wegen vollen Speichers nur im Arbeitsspeicher liegen", async () => {
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(() => {}),
    outbox: { ...createTestOutbox(), hasUnsaved: () => true },
    device,
    isOnline: () => false,
  });
  engine.queue({ id: "one", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  assert.match((await engine.flush()).syncStatus.message, /kann gerade nichts speichern/);
});

test("retryable failures use capped backoff and manual flush bypasses it", async () => {
  const timers = createFakeTimers();
  let fail = true;
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        if (fail) return { acknowledgedMutationIds: [], failedMutationIds: mutations.map((mutation) => mutation.id), failures: mutations.map((mutation) => ({ mutationId: mutation.id, error: Object.assign(new Error("server"), { status: 503 }) })) };
        return { acknowledgedMutationIds: mutations.map((mutation) => mutation.id), failedMutationIds: [] };
      },
    },
    outbox: createTestOutbox(),
    device,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    retryBaseDelayMs: 1_000,
    retryMaxDelayMs: 1_500,
    random: () => 1,
  });
  engine.queue({ id: "retry", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  const stop = engine.startSyncLifecycle({ onStatus() {} });

  await engine.flush();
  assert.deepEqual(timers.delays, [1_000]);
  fail = false;
  await engine.flush({ force: true });
  assert.equal(timers.count(), 0);
  assert.equal(engine.pendingCount(), 0);
  stop();
});

test("ein gescheitertes Holen meldet sich auch ohne eigene Änderungen und wird wiederholt, vor dem Lifecycle wie danach", async () => {
  const timers = createFakeTimers();
  let pulls = 0;
  const engine = createTestEngine({
    adapter: {},
    outbox: createTestOutbox(),
    device,
    async pullChanges() {
      pulls += 1;
      if (pulls < 3) throw Object.assign(new Error("server"), { status: 503 });
    },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    random: () => 1,
  });
  await engine.syncNow();
  assert.equal(engine.status().status, "pending", "nicht „läuft“ und nicht „synchronisiert“");

  const stop = engine.startSyncLifecycle({ onStatus() {}, intervalMinutes: 5 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([pulls, engine.status().status], [2, "pending"], "der Lifecycle holt den ersten Versuch nach");
  await timers.runNext();
  await timers.runNext();
  assert.deepEqual([pulls, engine.status().status], [3, "saved"]);
  stop();
});

test("non-retryable failures surface without scheduling a timer", async () => {
  const timers = createFakeTimers();
  const engine = createTestEngine({
    adapter: {
      async applyMutationBatch(mutations: any[]) {
        return { acknowledgedMutationIds: [], failedMutationIds: mutations.map((mutation) => mutation.id), failures: [{ mutationId: mutations[0].id, error: Object.assign(new Error("bad request"), { status: 400 }) }] };
      },
    },
    outbox: createTestOutbox(),
    device,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  engine.queue({ id: "invalid", type: SYNC_MUTATION_TYPES.entityMutation, entityId: "card-1", table: "cards", payload: {} });
  const stop = engine.startSyncLifecycle({ onStatus() {} });

  await assert.rejects(() => engine.flush({ force: true }), /bad request/);
  assert.equal(timers.count(), 0);
  assert.equal(engine.pendingCount(), 1);
  stop();
});

test("initialize loads the cloud without blocking on the durable outbox", async () => {
  const storage = createMemoryStorage();
  const first = createTestEngine({ adapter: {}, outbox: createTestOutbox(storage), device });
  first.queue({ id: "persisted", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  const calls: string[] = [];
  const restarted = createTestEngine({
    adapter: {
      async registerDevice() { calls.push("register"); },
      async applyMutationBatch() { calls.push("flush"); return { acknowledgedMutationIds: [], failedMutationIds: [] }; },
    },
    outbox: createTestOutbox(storage),
    device,
    async initialize() { calls.push("initialize"); },
  });

  await restarted.initialize();
  assert.deepEqual(calls, ["register", "initialize"]);
  assert.equal(restarted.pendingCount(), 1);
});

test("a bundled decision resolves only the named conflicts and reloads the open ones afterwards, not per conflict", async () => {
  const open = new Set(Array.from({ length: 500 }, (_, index) => `deleted-${index}`).concat("other"));
  const decided: string[] = [];
  let listed = 0;
  const engine = createTestEngine({
    adapter: {},
    async resolveConflict(id: string) { decided.push(id); open.delete(id); },
    async listConflicts() { listed += 1; return [...open].map((id) => ({ id, status: "open" })); },
    outbox: createTestOutbox(),
    device,
  });

  const ids = Array.from({ length: 500 }, (_, index) => `deleted-${index}`);
  const result = await engine.resolveConflicts(ids, { action: "keep-remote" });

  assert.deepEqual(decided, ids);
  assert.equal(listed, 2, "with the sync that sends the decisions and after it");
  assert.deepEqual(result.conflicts, [{ id: "other", status: "open" }]);
  assert.equal(result.syncStatus.status, "conflict");
});

test("a decision whose text could not be sent yet is not reported as synchronized", async () => {
  const outbox = createTestOutbox();
  const engine = createTestEngine({
    adapter: { async applyMutationBatch() { throw new TypeError("Failed to fetch"); } },
    async resolveConflict() { outbox.enqueue({ id: "decided", type: SYNC_MUTATION_TYPES.entityMutation, table: "notes", entityId: "note", payload: {} }); },
    async listConflicts() { return []; },
    outbox,
    device,
    setTimer: () => 1,
    clearTimer: () => undefined,
  });
  const result = await engine.resolveConflicts(["note"], { action: "keep-local" });
  assert.notEqual(result.syncStatus.status, "saved");
  assert.equal(engine.pendingCount(), 1);
});

test("a card its content no longer asks for stays queued until the content arrived", async () => {
  const outbox = prefilledOutbox([
    { id: "content", type: SYNC_MUTATION_TYPES.entityMutation, table: "notes", entityId: "note", payload: {} },
    { id: "gone", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", entityId: "card", payload: { tombstone: true, deletedAt: "2026-12-20T08:00:00.000Z", promptGone: { noteId: "note", promptKey: "forward" } } },
  ]);
  const engine = createTestEngine({
    adapter: { async applyMutationBatch(mutations: any[]) {
      return { acknowledgedMutationIds: [], failedMutationIds: mutations.map((mutation) => mutation.id), failures: mutations.map((mutation) => ({ mutationId: mutation.id, error: new Error("offline") })) };
    } },
    outbox, device, setTimer: () => 1, clearTimer: () => undefined,
  });
  await engine.syncNow().catch(() => undefined);
  assert.deepEqual(outbox.listPending().map((mutation) => mutation.id).sort(), ["content", "gone"]);
});

test("a bundled decision that fails midway still reloads the open conflicts before it reports the error", async () => {
  const open = new Set(["first", "second", "third"]);
  const persistedStates: string[][] = [];
  const engine = createTestEngine({
    adapter: {},
    async resolveConflict(id: string) {
      if (id === "second") throw new Error("Cloud-Stand geändert");
      open.delete(id);
    },
    async listConflicts() { return [...open].map((id) => ({ id, status: "open" })); },
    outbox: createTestOutbox(),
    device,
    async persistConflictState(conflicts: Array<{ id: string }>) { persistedStates.push(conflicts.map((conflict) => conflict.id)); },
  });

  await assert.rejects(engine.resolveConflicts(["first", "second", "third"], { action: "keep-remote" }), /Cloud-Stand geändert/);
  assert.deepEqual(persistedStates, [["second", "third"]]);
});

test("lifecycle cleanup prevents reconnect writes", async () => {
  const networkTarget = createNetworkTarget(false);
  let calls = 0;
  const engine = createTestEngine({
    adapter: acknowledgingAdapter(() => { calls += 1; }),
    outbox: createTestOutbox(),
    device,
    networkTarget,
  });
  engine.queue({ id: "pending", type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", payload: {} });
  const stop = engine.startSyncLifecycle({ onStatus() {} });
  stop();
  networkTarget.setOnline(true);
  await waitForAsyncWork();

  assert.equal(calls, 0);
  assert.equal(engine.pendingCount(), 1);
});
