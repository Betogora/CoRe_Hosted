import assert from "node:assert/strict";
import test from "node:test";
import {
  POMODORO_TIMER_STORAGE_KEY,
  clearPomodoroTimer,
  createPomodoroTimerFromSeconds,
  pausePomodoroTimer,
  resumePomodoroTimer,
  getPomodoroTimerSnapshot,
  getPomodoroTimerStorageKey,
  normalizePomodoroTimer,
  readPomodoroTimer,
  writePomodoroTimer,
} from "./pomodoroTimer.ts";

function createMemoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, String(value));
    },
    removeItem(key: string) {
      values.delete(key);
    },
  };
}

test("second-precision timer pauses across reload and resumes without losing remaining time", () => {
  const storage = createMemoryStorage();
  const timer = createPomodoroTimerFromSeconds(91, 1000, "seconds");
  assert.ok(timer);
  assert.equal(timer.endsAt, 92000);
  const paused = pausePomodoroTimer(timer, 1500)!;
  assert.equal(getPomodoroTimerSnapshot(paused, 500000).remainingMilliseconds, 90500);
  assert.equal(getPomodoroTimerSnapshot(paused, 500000).running, false);
  writePomodoroTimer("pause-user", paused, storage);
  const restored = readPomodoroTimer("pause-user", storage);
  assert.deepEqual(restored, paused);
  const resumed = resumePomodoroTimer(restored, 500000)!;
  assert.equal(getPomodoroTimerSnapshot(resumed, 500000).remainingMilliseconds, 90500);
  assert.equal(getPomodoroTimerSnapshot(resumed, 590500).running, false);
  assert.deepEqual(normalizePomodoroTimer(resumed), resumed);
  assert.equal(normalizePomodoroTimer({ ...timer, pausedAt: timer.endsAt }), null);
  assert.equal(normalizePomodoroTimer({ ...timer, pausedAt: 0 }), null);
  for (const invalid of [0, -1, 1.5, Number.POSITIVE_INFINITY]) assert.equal(createPomodoroTimerFromSeconds(invalid), null);
  assert.equal(pausePomodoroTimer(paused, 500000), paused);
  assert.equal(resumePomodoroTimer(timer, 500000), timer);
});

test("pomodoro timer derives drift-free remaining minutes and progress", () => {
  const timer = createPomodoroTimerFromSeconds(25 * 60, 1_000, "pomodoro_test");
  assert.ok(timer);
  assert.deepEqual(getPomodoroTimerSnapshot(timer, 1_000), {
    running: true,
    remainingMilliseconds: 1_500_000,
    remainingMinutes: 25,
    progress: 1,
  });
  assert.deepEqual(getPomodoroTimerSnapshot(timer, 61_000), {
    running: true,
    remainingMilliseconds: 1_440_000,
    remainingMinutes: 24,
    progress: 0.96,
  });
  assert.deepEqual(getPomodoroTimerSnapshot(timer, timer.endsAt), {
    running: false,
    remainingMilliseconds: 0,
    remainingMinutes: 0,
    progress: 0,
  });
  assert.deepEqual(getPomodoroTimerSnapshot(timer, 0), {
    running: true,
    remainingMilliseconds: 1_500_000,
    remainingMinutes: 25,
    progress: 1,
  });
});

test("starting again replaces the active account timer", () => {
  const storage = createMemoryStorage();
  const firstTimer = createPomodoroTimerFromSeconds(25 * 60, 1_000, "pomodoro_first");
  const replacement = createPomodoroTimerFromSeconds(10 * 60, 2_000, "pomodoro_replacement");
  assert.ok(firstTimer);
  assert.ok(replacement);

  assert.equal(writePomodoroTimer("user-a", firstTimer, storage), true);
  assert.equal(writePomodoroTimer("user-a", replacement, storage), true);
  assert.deepEqual(readPomodoroTimer("user-a", storage), replacement);
});

test("pomodoro timer validates and keeps account storage separate", () => {
  const storage = createMemoryStorage();
  const timerA = createPomodoroTimerFromSeconds(25 * 60, 1_000, "pomodoro_a");
  const timerB = createPomodoroTimerFromSeconds(10 * 60, 2_000, "pomodoro_b");
  assert.ok(timerA);
  assert.ok(timerB);

  assert.equal(writePomodoroTimer("user-a", timerA, storage), true);
  assert.equal(writePomodoroTimer("user-b", timerB, storage), true);
  assert.deepEqual(readPomodoroTimer("user-a", storage), timerA);
  assert.deepEqual(readPomodoroTimer("user-b", storage), timerB);
  assert.notEqual(getPomodoroTimerStorageKey("user-a", storage), getPomodoroTimerStorageKey("user-b", storage));

  assert.equal(clearPomodoroTimer("user-a", timerB.id, storage), false);
  assert.deepEqual(readPomodoroTimer("user-a", storage), timerA);
  assert.equal(clearPomodoroTimer("user-a", timerA.id, storage), true);
  assert.equal(readPomodoroTimer("user-a", storage), null);
});

test("pomodoro storage discards malformed external data", () => {
  const storage = createMemoryStorage();
  const key = getPomodoroTimerStorageKey("user-a", storage);
  storage.setItem(key, JSON.stringify({ id: "broken", durationMinutes: 25, startedAt: 0, endsAt: 12 }));

  assert.equal(readPomodoroTimer("user-a", storage), null);
  assert.equal(storage.getItem(key), null);
  assert.equal(normalizePomodoroTimer({}), null);
  assert.equal(POMODORO_TIMER_STORAGE_KEY, "core.pomodoroTimer.v1");
});
