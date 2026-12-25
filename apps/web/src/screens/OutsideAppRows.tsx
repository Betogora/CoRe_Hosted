import React from "react";
import { Plus } from "lucide-react";
import { DEFAULT_REMINDER_TIME, readReminderTime, storeReminderTime } from "../learnReminders.ts";
import { isOutsideSwitchOn, storeOutsideSwitch } from "../outsideApp.ts";
import type { Platform } from "../platform.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { CoreSwitch } from "../ui/formControls.tsx";
import { InfoHint } from "../ui/InfoHint.tsx";

/** Choices of this device, so they apply at once and outside the settings draft. */
export function OutsideAppRows({ outside }: { outside: NonNullable<Platform["outside"]> }) {
  const [time, setTime] = React.useState(readReminderTime);
  const [live, setLive] = React.useState(() => isOutsideSwitchOn("live"));
  const [iconCount, setIconCount] = React.useState(() => isOutsideSwitchOn("iconCount"));
  const [allowed, setAllowed] = React.useState(false);
  const [offers, setOffers] = React.useState({ widget: false, iconCount: false });
  const showToast = useToast();

  React.useEffect(() => {
    let active = true;
    void outside.allowed().then((granted) => { if (active) setAllowed(granted); });
    void outside.offers().then((offered) => { if (active) setOffers(offered); });
    return () => { active = false; };
  }, [outside]);

  function changeTime(next: string | null) {
    storeReminderTime(next);
    setTime(next);
  }

  function changeLive(on: boolean) {
    storeOutsideSwitch("live", on);
    setLive(on);
  }

  async function withPermission(switchOn: () => void) {
    const granted = await outside.allow();
    setAllowed(granted);
    if (granted) switchOn();
    else showToast("Benachrichtigungen sind für CoRe ausgeschaltet. Erlaube sie in den Einstellungen deines Geräts.", { tone: "error" });
  }

  // Without the permission nothing appears, whatever was chosen before.
  const reminding = allowed && time !== null;
  return (<>
    <div className="core-settings-row" data-layout="inline">
      <span className="core-settings-row-title">Tägliche Lernerinnerung</span>
      <div className="core-settings-row-control">
        {reminding ? <input type="time" required aria-label="Uhrzeit der Lernerinnerung" className="core-field w-28" value={time} onChange={(event) => { if (event.target.value) changeTime(event.target.value); }} /> : null}
        <CoreSwitch aria-label="Tägliche Lernerinnerung" checked={reminding} onCheckedChange={(checked) => { if (checked) void withPermission(() => changeTime(time ?? DEFAULT_REMINDER_TIME)); else changeTime(null); }} />
      </div>
    </div>
    <div className="core-settings-row" data-layout="inline">
      <div className="core-settings-row-heading">
        <span className="core-settings-row-title">Laufendes Lernen anzeigen</span>
        <InfoHint label="Laufendes Lernen anzeigen">Verlässt du CoRe während einer Lernsitzung oder bei laufendem Lerntimer, siehst du den Stand in den Benachrichtigungen und kommst mit einem Tippen zurück.</InfoHint>
      </div>
      <div className="core-settings-row-control">
        <CoreSwitch aria-label="Laufendes Lernen anzeigen" checked={allowed && live} onCheckedChange={(checked) => { if (checked) void withPermission(() => changeLive(true)); else changeLive(false); }} />
      </div>
    </div>
    {offers.iconCount ? (
      <div className="core-settings-row" data-layout="inline">
        <span className="core-settings-row-title">Offene Karten am App-Symbol</span>
        <div className="core-settings-row-control">
          <CoreSwitch aria-label="Offene Karten am App-Symbol" checked={iconCount} onCheckedChange={(checked) => { storeOutsideSwitch("iconCount", checked); setIconCount(checked); }} />
        </div>
      </div>
    ) : null}
    {offers.widget ? (
      <div className="core-settings-row" data-layout="inline">
        <span className="core-settings-row-title">Widget für den Startbildschirm</span>
        <div className="core-settings-row-control">
          <ActionButton type="button" variant="secondary" icon={Plus} onClick={() => void outside.addWidget()}>Hinzufügen</ActionButton>
        </div>
      </div>
    ) : null}
  </>);
}
