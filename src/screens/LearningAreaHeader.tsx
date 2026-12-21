import type { ReactNode } from "react";
import { Settings2, SlidersVertical } from "lucide-react";
import { ActionButton } from "../ui/actionUi.tsx";
import { PageHeader } from "../ui/coreUi.tsx";
import type { ShellAction } from "../ui/shellActions.ts";

const learnAreaTitles = {
  overview: "Lernen",
  cards: "Kartenverwaltung",
};

/** Without `onOpenCardSettings` and `viewControl` (both in the navigation island) the header is the title alone. */
export function LearningAreaHeader({ area, onOpenCardSettings, viewControl }: {
  area: keyof typeof learnAreaTitles;
  onOpenCardSettings?: () => unknown;
  viewControl?: ReactNode;
}) {
  return (
    <div className="[&>header]:flex-wrap">
      <PageHeader title={learnAreaTitles[area]} action={onOpenCardSettings || viewControl ? (
        <div className="flex flex-wrap items-center gap-2">
          {viewControl}
          {onOpenCardSettings ? (
            <ActionButton type="button" variant="secondary" icon={Settings2} className={viewControl ? "max-sm:min-w-button max-sm:gap-0 max-sm:px-0 max-sm:[&>span]:sr-only" : ""} onClick={onOpenCardSettings}>
              Lerneinstellungen
            </ActionButton>
          ) : null}
        </div>
      ) : undefined} />
    </div>
  );
}

export function cardSettingsShellAction(onOpenCardSettings: () => unknown): ShellAction {
  return { id: "card-settings", label: "Lerneinstellungen", icon: SlidersVertical, onSelect: () => { onOpenCardSettings(); } };
}
