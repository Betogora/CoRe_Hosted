import type { LucideIcon } from "lucide-react";
import { FileSpreadsheet, PenLine, Sparkles } from "lucide-react";
import type { CreationMethod } from "./useAppNavigation.ts";

export type SelectableCreationMethod = Exclude<CreationMethod, "">;

export interface CreationMethodDefinition {
  id: SelectableCreationMethod;
  title: string;
  pageTitle: string;
  detail: string;
  icon: LucideIcon;
}

export const creationMethods: CreationMethodDefinition[] = [
  {
    id: "manual",
    title: "Karten selbst erstellen",
    pageTitle: "Karte selbst erstellen",
    detail: "Standard, Single Choice, Multiple Choice, Bildverdeckung",
    icon: PenLine,
  },
  {
    id: "import",
    title: "Import",
    pageTitle: "Karten importieren",
    detail: "APKG, COLPKG, TXT, CSV, TSV",
    icon: FileSpreadsheet,
  },
  {
    id: "ai-source",
    title: "Karten automatisch erstellen lassen",
    pageTitle: "Karten automatisch erstellen lassen",
    detail: "Aus PDF, Text, Markdown, CSV oder TSV",
    icon: Sparkles,
  },
];
