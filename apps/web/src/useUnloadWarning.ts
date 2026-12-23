import React from "react";

/** The browser asks before it closes or reloads the page while `active`. */
export function useUnloadWarning(active: boolean) {
  React.useEffect(() => {
    if (!active) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
}
