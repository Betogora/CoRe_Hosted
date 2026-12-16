import type { ReactNode } from "react";
import { CalendarClock, CalendarRange, Database, Flag, Info, Layers, Palette, Sparkles, Timer, User } from "lucide-react";
import { settingsContentSection, type GeneralSettingsSection, type LearningSettingsSection, type SettingsSection } from "../appNavigation.ts";
import { SettingsDialogFrame } from "./SettingsDialogFrame.tsx";

export interface SettingsDialogProps {
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => unknown;
  onClose: () => unknown;
  footer?: ReactNode;
  children: ReactNode;
}

const settingsGroups = [
  {
    label: "Allgemein",
    items: [
      { section: "konto", label: "Konto", icon: User },
      { section: "darstellung", label: "Darstellung", icon: Palette },
      { section: "daten", label: "Daten & Synchronisierung", icon: Database },
      { section: "ueber", label: "Über uns", icon: Info },
    ],
  },
  {
    label: "Lernen",
    items: [
      { section: "lerntag", label: "Lerntag & Planung", icon: CalendarClock },
      { section: "flaggen", label: "Flaggen", icon: Flag },
      { section: "fokus", label: "Fokuswerkzeuge", icon: Timer },
    ],
  },
] as const;

/** The two defaults for new decks are reached from `stapel`; the navigation lists them only while one is open. */
export const NEW_DECK_DEFAULT_AREAS = [
  { section: "tagesrunde", label: "Tagesrunde & Lernprofile", icon: CalendarRange },
  { section: "scheduler", label: "Scheduler & CoRe", icon: Sparkles },
] as const;
const deckArea = { section: "stapel", label: "Stapel", icon: Layers } as const;

export function SettingsDialog({ section, onSelectSection, onClose, footer, children }: SettingsDialogProps) {
  const defaultsOpen = section === "tagesrunde" || section === "scheduler";
  const groups = [...settingsGroups, { label: "Stapel", items: [deckArea], nested: defaultsOpen ? { label: "Standard für neue Stapel", items: NEW_DECK_DEFAULT_AREAS } : undefined }];
  return (
    <SettingsDialogFrame<GeneralSettingsSection | LearningSettingsSection>
      title="Einstellungen"
      closeLabel="Einstellungen schließen"
      navigationLabel="Bereiche der Einstellungen"
      testId="settings-dialog"
      groups={groups}
      activeSection={settingsContentSection(section)}
      showAreaList={section === "start"}
      onSelectSection={onSelectSection}
      onShowAreaList={() => onSelectSection(defaultsOpen ? "stapel" : "start")}
      areaListLabel={defaultsOpen ? "Zurück zu Stapel" : undefined}
      onClose={onClose}
      footer={footer}
    >
      {children}
    </SettingsDialogFrame>
  );
}
