import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../database.types.ts";
import type { ErratumBox } from "./boxHistory.ts";
import { anchorFor, shownCards, viewLocation, viewOutline, type ErratumAnchor, type ShownCard, type ViewLocation, type ViewNode } from "./viewSnapshot.ts";

export const ERRATUM_KINDS = ["bug", "improvement", "wish"] as const;
export type ErratumKind = (typeof ERRATUM_KINDS)[number];

/** Counted in code points like `char_length` of the table's check. */
export const ERRATUM_COMMENT_MAX = 4000;
const SEND_TIMEOUT_MS = 15_000;

// Type aliases, not interfaces: only they fit the index signature of the generated `Json` type.
type Size = { width: number; height: number };
type Point = { x: number; y: number };

/** What the browser shows while the report is written; boxes refer to this viewport. */
export interface ErratumEnvironment {
  release: string;
  url: string;
  viewport: Size;
  pixelRatio: number;
  theme: string;
  pointer: "fine" | "coarse";
  /** `content` is the scroll offset of the app's own scroll region; null where the window scrolls. */
  scroll: Point & { content: number | null };
}

export interface ErratumDraft {
  id: string;
  kind: string;
  comment: string;
  boxes: readonly ErratumBox[];
}

export interface ErratumReport {
  id: string;
  kind: ErratumKind;
  comment: string;
  release: string;
  context: {
    url: string;
    viewport: Size;
    pixelRatio: number;
    theme: "light" | "dark";
    pointer: "fine" | "coarse";
    scroll: Point & { content: number | null };
    location: ViewLocation;
    boxes: Array<ErratumBox & { anchor: ErratumAnchor | null }>;
    cards: ShownCard[];
    /** The view as read when the mode opened, one indented line per element. */
    snapshot: string;
  };
}

export type ErratumReportResult = { report: ErratumReport } | { error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INCOMPLETE = "Das Feedback ist unvollständig und wurde nicht gesendet.";
const isCount = (value: number) => Number.isFinite(value) && value >= 0;
const isSize = (size: Size) => isCount(size.width) && isCount(size.height) && size.width > 0 && size.height > 0;

/** Checks a draft against the table's constraints and shapes the stored record; boxes are cut to the viewport. */
export function createErratumReport(draft: ErratumDraft, environment: ErratumEnvironment, view: readonly ViewNode[]): ErratumReportResult {
  const comment = draft.comment.trim();
  if (!comment) return { error: "Beschreibe kurz, was dir aufgefallen ist." };
  if ([...comment].length > ERRATUM_COMMENT_MAX) return { error: `Der Kommentar ist zu lang (höchstens ${ERRATUM_COMMENT_MAX} Zeichen).` };
  const kind = ERRATUM_KINDS.find((candidate) => candidate === draft.kind);
  const { release, url, viewport, pixelRatio, theme, pointer, scroll } = environment;
  if (!kind || !UUID.test(draft.id) || !/^.{1,64}$/.test(release) || !url || !isSize(viewport)
    || !(Number.isFinite(pixelRatio) && pixelRatio > 0) || (theme !== "light" && theme !== "dark") || (pointer !== "fine" && pointer !== "coarse")
    || !isCount(scroll.x) || !isCount(scroll.y) || !(scroll.content === null || isCount(scroll.content))) return { error: INCOMPLETE };

  const boxes: ErratumBox[] = [];
  for (const box of draft.boxes) {
    if (![box.x, box.y, box.width, box.height].every(Number.isFinite)) return { error: INCOMPLETE };
    const x = Math.min(Math.max(box.x, 0), viewport.width);
    const y = Math.min(Math.max(box.y, 0), viewport.height);
    const width = Math.min(box.x + box.width, viewport.width) - x;
    const height = Math.min(box.y + box.height, viewport.height) - y;
    // A box that left the viewport after a resize marks nothing visible any more.
    if (width > 0 && height > 0) boxes.push({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) });
  }

  return {
    report: {
      id: draft.id.toLowerCase(),
      kind,
      comment,
      release,
      context: {
        url,
        viewport: { width: Math.round(viewport.width), height: Math.round(viewport.height) },
        pixelRatio,
        theme,
        pointer,
        scroll: { x: Math.round(scroll.x), y: Math.round(scroll.y), content: scroll.content === null ? null : Math.round(scroll.content) },
        location: viewLocation(view),
        boxes: boxes.map((box) => ({ ...box, anchor: anchorFor(view, box) })),
        cards: shownCards(view),
        snapshot: viewOutline(view),
      },
    },
  };
}

export type ErratumSendResult = "sent" | "offline" | "failed";

/** Sends once; the caller keeps the draft and its ID for a retry. */
export async function sendErratumReport(client: Pick<SupabaseClient<Database>, "from">, report: ErratumReport): Promise<ErratumSendResult> {
  try {
    const { error, status } = await client.from("erratum_reports").insert(report).abortSignal(AbortSignal.timeout(SEND_TIMEOUT_MS));
    // A retry whose first answer was lost meets its own row: the report has arrived.
    if (!error || error.code === "23505") return "sent";
    // Status 0: the request got no answer at all.
    return status ? "failed" : "offline";
  } catch {
    return "offline";
  }
}
