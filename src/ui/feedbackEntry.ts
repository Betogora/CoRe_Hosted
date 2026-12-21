import React from "react";

/** Opens the Feedback mode; null where no signed-in account could send it. */
export const FeedbackEntryContext = React.createContext<(() => void) | null>(null);
