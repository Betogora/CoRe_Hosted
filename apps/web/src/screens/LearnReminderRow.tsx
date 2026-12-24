import React from "react";
import { DEFAULT_REMINDER_TIME, readReminderTime, storeReminderTime } from "../learnReminders.ts";
import type { Platform } from "../platform.ts";
import { useToast } from "../ui/feedbackUi.tsx";
import { CoreSwitch } from "../ui/formControls.tsx";

/** A choice of this device, so it applies at once and outside the settings draft. */
export function LearnReminderRow({ allowed, allow }: Omit<NonNullable<Platform["reminders"]>, "replace">) {
  const [time, setTime] = React.useState(readReminderTime);
  const showToast = useToast();

  function change(next: string | null) {
    storeReminderTime(next);
    setTime(next);
  }

  // Without the permission nothing would appear, although the switch said so.
  React.useEffect(() => {
    let active = true;
    if (readReminderTime()) void allowed().then((granted) => { if (active && !granted) change(null); });
    return () => { active = false; };
  }, [allowed]);

  async function switchOn() {
    if (await allow()) change(DEFAULT_REMINDER_TIME);
    else showToast("Benachrichtigungen sind für CoRe ausgeschaltet. Erlaube sie in den Einstellungen deines Geräts.", { tone: "error" });
  }

  return (
    <div className="core-settings-row" data-layout="inline">
      <span className="core-settings-row-title">Tägliche Lernerinnerung</span>
      <div className="core-settings-row-control">
        {time ? <input type="time" required aria-label="Uhrzeit der Lernerinnerung" className="core-field w-28" value={time} onChange={(event) => { if (event.target.value) change(event.target.value); }} /> : null}
        <CoreSwitch aria-label="Tägliche Lernerinnerung" checked={time !== null} onCheckedChange={(checked) => { if (checked) void switchOn(); else change(null); }} />
      </div>
    </div>
  );
}
