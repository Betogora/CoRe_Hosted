import React from "react";

/** React warns about layout effects in markup rendered without a browser. */
export const useBrowserLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;
