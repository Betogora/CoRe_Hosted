import React from "react";
import { createRoot } from "react-dom/client";
import { AppErrorBoundary } from "./AppErrorBoundary.tsx";
import { markAppStarted, markServiceWorkerContext } from "#data/appPerformance.ts";
import { installReactParity } from "./preactReactParity.ts";
import { initializeCoreTheme } from "./coreTheme.ts";
import { installFocusRing } from "./ui/focusRing.ts";
import { registerAppModuleLoadErrors, registerCoreServiceWorker } from "./pwa.ts";
import { StartGate } from "./StartGate.tsx";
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

createRoot(rootElement).render(
  <AppErrorBoundary>
    <ApplicationRoot />
  </AppErrorBoundary>,
);

if (import.meta.env.PROD) void registerCoreServiceWorker();
