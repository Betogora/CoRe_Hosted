import type React from "react";
import { ChevronRight } from "lucide-react";
import { HelpLink, PAGE_IDS, PAGES, type PageId } from "./HelpNav.tsx";
import { GOOD_CONTACTS } from "./exampleSchedule.ts";

const LONGEST = GOOD_CONTACTS.at(-1)!.days;
const TONES: Readonly<Record<PageId, string>> = { "active-recall": "orange", "spaced-repetition": "fog" };

function Decor({ page }: { page: PageId }) {
  return page === "active-recall"
    ? <span className="core-help-decor-cards" aria-hidden="true"><i /><i /><i /></span>
    : <span className="core-help-decor-rings" aria-hidden="true">{[...GOOD_CONTACTS].reverse().map(({ day, days }) => <i key={day} style={{ "--f": 0.19 + 0.81 * Math.sqrt(days / LONGEST) } as React.CSSProperties} />)}</span>;
}

/** The poster that led to a page stands on top of it again. Here the question carries it, the name is known. */
export function MethodPoster({ page }: { page: PageId }) {
  const { title, question, statement } = PAGES[page];
  return (
    <div className="dashboard-poster core-help-method core-help-hero" data-tone={TONES[page]}>
      <Decor page={page} />
      <p className="core-help-method-text"><span className="core-help-method-question">{title}</span> <span className="core-help-method-name">{question}</span> <span className="core-help-method-statement">{statement}</span></p>
    </div>
  );
}

const PREVIEWS: Readonly<Record<PageId, string>> = {
  "active-recall": "Sitzt eine Karte gut, fragt CoRe mit neuen Worten nach. So merkst du, ob du den Inhalt wirklich weißt.",
  "spaced-repetition": "CoRe zeigt dir jede Karte wieder, bevor du die Antwort voraussichtlich vergisst.",
};

export function Methods({ onPage }: { onPage: (page: PageId) => void }) {
  return (
    <div className="core-help-methods">
      {PAGE_IDS.map((page) => (
        <div key={page} className="core-help-method-preview">
          <h4>
            <HelpLink to={page} onFollow={() => onPage(page)} id={`core-help-${page}`} className="dashboard-poster core-help-method" data-tone={TONES[page]}>
              <Decor page={page} />
              <span className="core-help-method-text"><span className="core-help-method-question">{PAGES[page].question}</span><span className="core-help-method-name">{PAGES[page].title}</span></span>
              <span className="core-help-arrow" aria-hidden="true"><ChevronRight size={22} strokeWidth={2.25} /></span>
            </HelpLink>
          </h4>
          <p>{PREVIEWS[page]}</p>
        </div>
      ))}
    </div>
  );
}
