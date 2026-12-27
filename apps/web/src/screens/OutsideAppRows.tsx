import * as Popover from "@radix-ui/react-popover";
import React from "react";
import { CalendarClock, Flame, Pin, Plus, Sun, type LucideIcon } from "lucide-react";
import { DEFAULT_REMINDER_TIME, readReminderTime, storeReminderTime } from "../learnReminders.ts";
import { HOME_WIDGETS, isOutsideSwitchOn, isQuietTimerOn, storeOutsideSwitch, storeQuietTimer, type HomeWidgetId } from "../outsideApp.ts";
import type { Platform } from "../platform.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { CoreSwitch } from "../ui/formControls.tsx";
import { InfoHint } from "../ui/InfoHint.tsx";
import { useAppServices } from "../useAppServices.ts";

const NOTIFICATIONS_OFF = "Benachrichtigungen sind für CoRe ausgeschaltet. Erlaube sie in den Einstellungen deines Geräts.";
const QUIET_OFF = "CoRe darf „Nicht stören“ nicht einschalten. Erlaube es in den Einstellungen deines Geräts.";
const WIDGET_ICONS: Record<HomeWidgetId, LucideIcon> = { today: Sun, decks: Pin, exam: CalendarClock, streak: Flame };

/** Choices of this device, so they apply at once and outside the settings draft. */
export function OutsideAppRows({ outside }: { outside: NonNullable<Platform["outside"]> }) {
  const [time, setTime] = React.useState(readReminderTime);
  const [live, setLive] = React.useState(() => isOutsideSwitchOn("live"));
  const [iconCount, setIconCount] = React.useState(() => isOutsideSwitchOn("iconCount"));
  const [allowed, setAllowed] = React.useState(false);
  const [offers, setOffers] = React.useState({ widgets: false, iconCount: false, quiet: false, quietAllowed: false });
  const [quiet, setQuiet] = React.useState(isQuietTimerOn);
  const timer = useAppServices().pomodoro.pomodoroTimer;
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
    else showToast(NOTIFICATIONS_OFF, { tone: "error" });
  }

  async function changeQuiet(on: boolean) {
    if (on && !await outside.allowQuiet()) {
      showToast(QUIET_OFF, { tone: "error" });
      return;
    }
    storeQuietTimer(on);
    setQuiet(on);
    setOffers((current) => ({ ...current, quietAllowed: current.quietAllowed || on }));
    await outside.setQuiet(on && timer && timer.pausedAt === undefined ? timer.endsAt : null);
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
        <InfoHint label="Laufendes Lernen anzeigen">Wenn du beim Lernen oder mit laufendem Timer die App wechselst, zeigt dir eine Benachrichtigung deinen Stand. Tippe darauf, um zurückzukehren.</InfoHint>
      </div>
      <div className="core-settings-row-control">
        <CoreSwitch aria-label="Laufendes Lernen anzeigen" checked={allowed && live} onCheckedChange={(checked) => { if (checked) void withPermission(() => changeLive(true)); else changeLive(false); }} />
      </div>
    </div>
    {offers.quiet ? (
      <div className="core-settings-row" data-layout="inline">
        <div className="core-settings-row-heading">
          <span className="core-settings-row-title">„Nicht stören“ beim Lerntimer</span>
          <InfoHint label="„Nicht stören“ beim Lerntimer">Dein Gerät bleibt still, bis der nächste Lerntimer abläuft oder du ihn pausierst. Hattest du „Nicht stören“ schon selbst eingeschaltet, bleibt es an.</InfoHint>
        </div>
        <div className="core-settings-row-control">
          <CoreSwitch aria-label="„Nicht stören“ beim Lerntimer" checked={quiet && offers.quietAllowed} onCheckedChange={(checked) => void changeQuiet(checked)} />
        </div>
      </div>
    ) : null}
    {offers.iconCount ? (
      <div className="core-settings-row" data-layout="inline">
        <span className="core-settings-row-title">Offene Karten am App-Symbol</span>
        <div className="core-settings-row-control">
          <CoreSwitch aria-label="Offene Karten am App-Symbol" checked={iconCount} onCheckedChange={(checked) => { storeOutsideSwitch("iconCount", checked); setIconCount(checked); }} />
        </div>
      </div>
    ) : null}
    {offers.widgets ? (
      <div className="core-settings-row" data-layout="inline">
        <span className="core-settings-row-title">Widgets für den Startbildschirm</span>
        <div className="core-settings-row-control">
          <Popover.Root>
            <Popover.Trigger asChild><ActionButton type="button" variant="secondary" icon={Plus}>Hinzufügen</ActionButton></Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={6} collisionPadding={16} aria-label="Widget wählen" className="core-overlay z-[90] grid w-[min(18rem,calc(100vw-1.5rem))] gap-0.5 rounded-panel p-1.5">
                {HOME_WIDGETS.map(({ id, label }) => {
                  const Icon = WIDGET_ICONS[id];
                  return <Popover.Close key={id} asChild><button type="button" className="core-menu-row" onClick={() => void outside.addWidget(id)}><Icon size={16} aria-hidden="true" />{label}</button></Popover.Close>;
                })}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>
    ) : null}
  </>);
}
