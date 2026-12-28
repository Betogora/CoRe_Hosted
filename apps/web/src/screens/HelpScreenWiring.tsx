import React from "react";
import type { HelpTopic } from "../appNavigation.ts";
import { useAppServices } from "../useAppServices.ts";
import { HelpScreen } from "./HelpScreen.tsx";
import "./help/help.css";

export function HelpScreenWiring() {
  const { navigation } = useAppServices();
  // A topic opened from the entry goes back through history, so browser back after it does not return to the topic.
  // From one topic to the next the entry is no longer the step before; then the way back replaces the topic.
  const openedFromEntryRef = React.useRef(false);
  React.useEffect(() => { if (!navigation.helpTopic) openedFromEntryRef.current = false; }, [navigation.helpTopic]);
  const selectTopic = (topic: HelpTopic | null) => {
    if (!topic && openedFromEntryRef.current) {
      openedFromEntryRef.current = false;
      window.history.back();
      return;
    }
    openedFromEntryRef.current = Boolean(topic) && !navigation.helpTopic;
    navigation.navigateToView("hilfe", topic ? { helpTopic: topic } : {}, { replace: !topic });
  };
  return <HelpScreen topic={navigation.helpTopic} onSelectTopic={selectTopic} />;
}
