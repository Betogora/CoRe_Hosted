import React from "react";
import { BellOff } from "lucide-react";
import { isOutsideSwitchOn } from "../outsideApp.ts";
import type { Platform } from "../platform.ts";
import { IconButton } from "../ui/actionUi.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { CoreTooltip } from "../ui/tooltipUi.tsx";

const LABEL = "Benachrichtigungen sind aus";

/** Beside the running learning timer: nobody hears its end outside the app. */
export function NotificationsOffButton({ outside }: { outside: NonNullable<Platform["outside"]> }) {
  const [off, setOff] = React.useState(false);
  const showToast = useToast();

  React.useEffect(() => {
    if (!isOutsideSwitchOn("live")) return undefined;
    let active = true;
    const check = () => void outside.allowed().then((allowed) => { if (active) setOff(!allowed); });
    check();
    // The focus is also away while the device asks for the permission.
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [outside]);

  async function allow() {
    const allowed = await outside.allow();
    setOff(!allowed);
    if (!allowed) showToast("Erlaube Benachrichtigungen für CoRe in den Einstellungen deines Geräts, dann meldet sich der Lerntimer auch außerhalb der App.", { tone: "info" });
  }

  if (!off) return null;
  return <CoreTooltip label={LABEL} side="bottom"><IconButton type="button" variant="ghost" className="core-study-notifications-off" label={LABEL} icon={BellOff} onClick={() => void allow()} /></CoreTooltip>;
}
