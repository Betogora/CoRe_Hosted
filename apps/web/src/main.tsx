import React from "react";
import { createRoot } from "react-dom/client";
import { AppErrorBoundary } from "./AppErrorBoundary.tsx";
import { markAppStarted, markServiceWorkerContext } from "#data/appPerformance.ts";
import { installReactParity } from "./preactReactParity.ts";
import { initializeCoreTheme } from "./coreTheme.ts";
import { installFocusRing } from "./ui/focusRing.ts";
import { QUICK_CARD_PATH } from "./quickCards.ts";
import { registerAppModuleLoadErrors, registerCoreServiceWorker } from "./pwa.ts";
import { openStoredAccount, StartGate } from "./StartGate.tsx";
import "./login.css";

markAppStarted();
markServiceWorkerContext(typeof navigator === "undefined" || !("serviceWorker" in navigator)
  ? "unsupported"
  : navigator.serviceWorker.controller
    ? "controlled"
    : "uncontrolled");
initializeCoreTheme();
installFocusRing();
installReactParity(window);
if (import.meta.env.PROD) registerAppModuleLoadErrors();

function ApplicationRoot() {
  if (import.meta.env.MODE === "e2e" && new URLSearchParams(window.location.search).get("core_e2e_render_error") === "1") {
    throw new Error("core_e2e_render_error");
  }

  return <StartGate />;
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("CoRe-Rootelement fehlt.");

const root = createRoot(rootElement);
function start() {
  openStoredAccount();
  root.render(
    <AppErrorBoundary>
      <ApplicationRoot />
    </AppErrorBoundary>,
  );
}

if (import.meta.env.MODE === "app") {
  void import("./nativeApp.ts").then(async ({ openQuickCardHost, startNativeApp }) => {
    if (window.location.pathname === QUICK_CARD_PATH) {
      const [host, { startQuickCard }] = await Promise.all([openQuickCardHost(), import("./quickCardApp.tsx")]);
      startQuickCard(root, host);
    } else {
      await startNativeApp();
      start();
    }
  });
} else {
  start();
  if (import.meta.env.PROD) void registerCoreServiceWorker();
}
