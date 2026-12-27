import React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { DailyLearningPlan } from "#core/libraryModel.ts";
import { readableTextOn } from "#core/colorMath.ts";
import type { HomeWidgets } from "./homeWidgets.tsx";
import { getDeckIcon } from "./ui/deckAppearance.tsx";
import { createHeatmapColorStyle, readStoredHeatmapColor } from "./ui/StudyHeatmap.tsx";

type Counts = Record<"new" | "inProgress" | "due", string>;

/** The colors and icons of the present theme, as the device draws them: `#rrggbb` and white images. */
export interface WidgetLook {
  posters: Record<DailyLearningPlan["status"], { background: string; text: string; counts: Counts }>;
  tile: Record<"background" | "text" | "muted" | "border" | "outline" | "play" | "success", string>;
  counts: Counts;
  /** From no card to many; `flame` stands on the tile. */
  levels: Array<{ background: string; text: string }>;
  flame: string;
  /** Data URLs by icon key. */
  icons: Record<string, string>;
}

const POSTER_TONES: Record<DailyLearningPlan["status"], string> = { open: "navy", waiting: "fog", achieved: "green" };
const ICON_PIXELS = 96;
const icons = new Map<string, string>();

async function drawIcon(iconKey: string) {
  const known = icons.get(iconKey);
  if (known) return known;
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(React.createElement(getDeckIcon(iconKey), { size: ICON_PIXELS, color: "#ffffff" })));
  const image = new Image();
  // `decode()` may wait for a frame, and a page the person just left draws none.
  const loaded = new Promise((resolve, reject) => Object.assign(image, { onload: resolve, onerror: reject }));
  image.src = `data:image/svg+xml,${encodeURIComponent(host.innerHTML)}`;
  root.unmount();
  await loaded;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ICON_PIXELS;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  const drawn = canvas.toDataURL("image/png");
  icons.set(iconKey, drawn);
  return drawn;
}

/** Android knows neither the variables nor the color functions of the stylesheet. */
export async function dressWidgets(widgets: HomeWidgets): Promise<HomeWidgets & { look: WidgetLook }> {
  const host = document.createElement("div");
  host.hidden = true;
  const probe = document.createElement("span");
  document.body.append(host);
  const context = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
  const read = (color: string) => {
    probe.style.color = "";
    probe.style.color = color;
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    return `#${[...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  };
  const poster = (status: DailyLearningPlan["status"]) => {
    host.className = "dashboard-poster dashboard-learning";
    host.dataset.tone = POSTER_TONES[status];
    return { background: read("var(--bg)"), text: read("var(--fg)"), counts: { new: read("var(--count-new)"), inProgress: read("var(--count-in-progress)"), due: read("var(--count-due)") } };
  };
  const onTile = (status: string) => read(`color-mix(in srgb, var(--core-learning-status-${status}) 65%, var(--core-text))`);
  try {
    host.append(probe);
    const posters = { open: poster("open"), waiting: poster("waiting"), achieved: poster("achieved") };
    host.className = "";
    const flame = readStoredHeatmapColor();
    for (const [name, value] of Object.entries(createHeatmapColorStyle(flame))) host.style.setProperty(name, String(value));
    const levels = ["var(--core-surface-muted)", ...[1, 2, 3, 4].map((level) => `var(--core-heatmap-history-level-${level})`)].map(read);
    const iconKeys = new Set([widgets.today?.deck, ...widgets.decks.rows].flatMap((deck) => deck ? [deck.iconKey] : []));
    return {
      ...widgets,
      decks: { ...widgets.decks, rows: widgets.decks.rows.map((row) => ({ ...row, color: read(row.color) })) },
      exam: widgets.exam && { ...widgets.exam, color: read(widgets.exam.color), textColor: read(widgets.exam.textColor) },
      look: {
        posters,
        tile: {
          background: read("var(--core-surface)"), text: read("var(--core-text)"), muted: read("var(--core-text-muted)"), border: read("var(--core-border)"),
          outline: read("var(--core-action-primary)"), play: read("var(--core-brand-secondary)"),
          success: read("color-mix(in srgb, var(--core-success) 78%, var(--core-text))"),
        },
        counts: { new: onTile("new"), inProgress: onTile("in-progress"), due: onTile("due") },
        levels: levels.map((background) => ({ background, text: readableTextOn(background) })),
        flame: read(document.documentElement.dataset.coreTheme === "dark" ? "var(--core-heatmap-flame-dark)" : flame),
        icons: Object.fromEntries(await Promise.all([...iconKeys].map(async (key) => [key, await drawIcon(key)] as const))),
      },
    };
  } finally {
    host.remove();
  }
}
