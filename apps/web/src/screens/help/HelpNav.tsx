import React from "react";
import { appRouteToUrl, createViewRoute, type HelpTopic } from "../../appNavigation.ts";

/** The two methods with a page of their own; the names are addresses of the help. */
export type PageId = Extract<HelpTopic, "active-recall" | "spaced-repetition">;
export const PAGES: Readonly<Record<PageId, { title: string; question: string; statement: string }>> = {
  "active-recall": { title: "Content Variation", question: "Warum ändert sich die Frage?", statement: "Damit du die Antwort weißt und nicht nur die Karte wiedererkennst." },
  "spaced-repetition": { title: "Spaced Repetition", question: "Warum werden die Abstände länger?", statement: "Wenn du dich sicher erinnerst, wiederholst du seltener." },
};
export const PAGE_IDS = Object.keys(PAGES) as readonly PageId[];

export type PartId = "core-help-try" | "core-help-why" | "core-help-lookup";
export const PARTS: ReadonlyArray<{ id: PartId; title: string }> = [
  { id: "core-help-try", title: "Beispielkarte" },
  { id: "core-help-why", title: "Methoden" },
  { id: "core-help-lookup", title: "Nachschlagen" },
];

/** A real link, so it can be shared or opened in a new tab; a plain click stays in the app. */
export function HelpLink({ to, onFollow, ...props }: { to: PageId | null; onFollow: () => void } & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a {...props} href={appRouteToUrl(createViewRoute("hilfe", to ? { helpTopic: to } : {}))} onClick={(event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onFollow();
    }} />
  );
}

/** Looks like the tabs of a deck, but leads to the parts of one long page and stays in sight while it scrolls. */
export function HelpNav({ part, onPart }: { part: PartId; onPart: (part: PartId) => void }) {
  return (
    <nav className="core-help-nav core-tabs" aria-label="Inhalt der Hilfe">
      <ul className="core-tabs-list">
        {PARTS.map(({ id, title }) => (
          <li key={id}><button type="button" className="core-tabs-tab" data-label={title} aria-current={id === part ? "location" : undefined} onClick={() => onPart(id)}>{title}</button></li>
        ))}
      </ul>
    </nav>
  );
}
