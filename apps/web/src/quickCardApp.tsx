import type { Root } from "react-dom/client";
import { readQuickDecks, type QuickCardHost } from "./quickCards.ts";
import { QuickCardWindow } from "./screens/QuickCardWindow.tsx";
import { CoreTooltipProvider } from "./ui/tooltipUi.tsx";
import "./styles.css";

/** The page of the small window over other apps, instead of the app itself. */
export function startQuickCard(root: Root, host: QuickCardHost) {
  document.documentElement.dataset.quickCard = "true";
  root.render(<CoreTooltipProvider><QuickCardWindow host={host} account={readQuickDecks()} /></CoreTooltipProvider>);
}
