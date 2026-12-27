import React from "react";
import { clearPomodoroTimer, createPomodoroTimerFromSeconds, getPomodoroTimerStorageKey, pausePomodoroTimer, readPomodoroTimer, resumePomodoroTimer, writePomodoroTimer, type PomodoroTimer } from "./pomodoroTimer.ts";
import { platform } from "./platform.ts";
import { useToast } from "./ui/feedbackUi.tsx";

export function usePomodoroTimer(userId: string | undefined) {
  const showToast = useToast();
  const [pomodoroTimer, setPomodoroTimer] = React.useState<PomodoroTimer | null>(null);
  const pomodoroTimerRef = React.useRef<PomodoroTimer | null>(null);

  const adopt = React.useCallback((timer: PomodoroTimer | null) => {
    pomodoroTimerRef.current = timer;
    setPomodoroTimer(timer);
  }, []);

  const adoptStored = React.useCallback((accountUserId: string) => {
    const change = platform.outside?.takeTimerChange();
    if (change && readPomodoroTimer(accountUserId)?.id === change.id) {
      if (change.timer) writePomodoroTimer(accountUserId, change.timer);
      else clearPomodoroTimer(accountUserId, change.id);
    }
    const timer = readPomodoroTimer(accountUserId);
    const expired = timer && timer.pausedAt === undefined && timer.endsAt <= Date.now();
    adopt(expired ? null : timer);
    if (expired && clearPomodoroTimer(accountUserId, timer.id)) showToast("Lerntimer abgelaufen.", { tone: "info" });
  }, [adopt, showToast]);

  const startPomodoro = React.useCallback((minutes: number) => {
    if (!userId) return;
    const timer = createPomodoroTimerFromSeconds(Math.round(minutes * 60));
    if (!timer) return;
    adopt(timer);
    writePomodoroTimer(userId, timer);
  }, [adopt, userId]);

  const changePomodoroPause = React.useCallback((paused: boolean) => {
    if (!userId) return;
    const timer = paused ? pausePomodoroTimer(pomodoroTimerRef.current) : resumePomodoroTimer(pomodoroTimerRef.current);
    if (!timer) return;
    adopt(timer);
    writePomodoroTimer(userId, timer);
  }, [adopt, userId]);

  const resetPomodoro = React.useCallback(() => {
    const timer = pomodoroTimerRef.current;
    if (!userId || !timer) return;
    adopt(null);
    clearPomodoroTimer(userId, timer.id);
  }, [adopt, userId]);

  React.useEffect(() => {
    if (userId) adoptStored(userId);
    else adopt(null);
  }, [adopt, adoptStored, userId]);

  React.useEffect(() => {
    if (!userId) return undefined;
    const storageKey = getPomodoroTimerStorageKey(userId);
    const handleStorage = (event: StorageEvent) => { if (event.key === storageKey) adoptStored(userId); };
    window.addEventListener("storage", handleStorage);
    const unsubscribe = platform.outside?.onTimerChange(() => adoptStored(userId));
    return () => {
      window.removeEventListener("storage", handleStorage);
      unsubscribe?.();
    };
  }, [adoptStored, userId]);

  React.useEffect(() => {
    const timer = pomodoroTimer;
    if (!userId || !timer || timer.pausedAt !== undefined) return undefined;
    let timeoutId = 0;

    const checkExpiry = () => {
      if (pomodoroTimerRef.current !== timer) return;
      const remainingMilliseconds = timer.endsAt - Date.now();
      if (remainingMilliseconds > 0) {
        timeoutId = window.setTimeout(checkExpiry, Math.min(remainingMilliseconds, 60_000));
        return;
      }

      clearPomodoroTimer(userId, timer.id);
      adopt(null);
      showToast("Lerntimer abgelaufen.", { tone: "info" });
    };

    checkExpiry();
    return () => window.clearTimeout(timeoutId);
  }, [adopt, pomodoroTimer, showToast, userId]);

  return { pomodoroTimer, startPomodoro, changePomodoroPause, resetPomodoro };
}
