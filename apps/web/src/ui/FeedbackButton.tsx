import React from "react";
import { MessageSquareText } from "lucide-react";
import { ERRATUM_ARIA_KEYSHORTCUTS } from "../erratum/erratumShortcut.ts";
import { IconButton } from "./actionUi.tsx";
import { FeedbackEntryContext } from "./feedbackEntry.ts";
import { CoreTooltip } from "./tooltipUi.tsx";

export function FeedbackButton({ className }: { className?: string }) {
  const open = React.useContext(FeedbackEntryContext);
  if (!open) return null;
  return <CoreTooltip label="Feedback" side="bottom"><IconButton type="button" variant="ghost" className={className} icon={MessageSquareText} label="Feedback" aria-keyshortcuts={ERRATUM_ARIA_KEYSHORTCUTS} onClick={open} /></CoreTooltip>;
}
