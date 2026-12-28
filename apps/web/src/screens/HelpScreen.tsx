import React from "react";
import { flushSync } from "react-dom";
import type { HelpTopic } from "../appNavigation.ts";
import { PageHeader } from "../ui/coreUi.tsx";
import { bringUp, clearance, headId, keepInPlace, reducedMotion, type EntryId, type Opener } from "./help/disclosure.tsx";
import { HelpNav, PAGES, PARTS, type PageId, type PartId } from "./help/HelpNav.tsx";
import { MethodPage } from "./help/MethodPage.tsx";
import { Methods } from "./help/Methods.tsx";
import { Reference } from "./help/Reference.tsx";
import { TryOut } from "./help/TryOut.tsx";
import { useExampleCard, type Example } from "./help/useExampleCard.ts";
import { regionOf, useHelpParts } from "./help/useHelpParts.ts";

export interface HelpScreenProps {
  /** Open topic; `null` shows the entry. */
  topic: HelpTopic | null;
  onSelectTopic: (topic: HelpTopic | null) => void;
}

/** Every topic has an address: the methods and their sections are pages, the rest are questions on the help itself. */
const PLACE_OF_TOPIC: Readonly<Record<HelpTopic, { page: PageId; section?: string } | { entry: EntryId }>> = {
  "active-recall": { page: "active-recall" },
  varianten: { page: "active-recall", section: "core-help-varianten" },
  "spaced-repetition": { page: "spaced-repetition" },
  planung: { page: "spaced-repetition", section: "core-help-planung" },
  pruefungssitzung: { entry: "pruefungssitzung" },
  kartenverwaltung: { entry: "kartenverwaltung" },
};

function Part({ id, note, children }: { id: PartId; note?: string; children: React.ReactNode }) {
  return <section className="core-help-part" aria-labelledby={id}><h3 id={id} className="core-help-title" tabIndex={-1}><span>{PARTS.find((part) => part.id === id)!.title}</span></h3>{note ? <p className="core-help-part-note">{note}</p> : null}{children}</section>;
}

export function HelpScreen({ topic, onSelectTopic }: HelpScreenProps) {
  const root = React.useRef<HTMLDivElement>(null);
  const example = useExampleCard();
  const place = topic ? PLACE_OF_TOPIC[topic] : null;
  const page = place && "page" in place ? place.page : null;
  const section = place && "page" in place ? place.section : undefined;
  const addressed = place && "entry" in place ? place.entry : null;
  const { current, jump, mark } = useHelpParts(root, !page);
  /** One question may be open at a time. */
  const [entry, setEntry] = React.useState<EntryId | null>(addressed);
  const shownPage = React.useRef<PageId | null>(null);

  /** An address with a question opens it and leads to it. */
  React.useLayoutEffect(() => {
    if (!addressed) return;
    setEntry(addressed);
    const head = document.getElementById(headId(addressed));
    head?.focus({ preventScroll: true });
    head?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [addressed]);

  /** A page starts at its top or at the section asked for. Back on the help the poster has the focus; on the browser's way back the app restores the exact position. */
  React.useLayoutEffect(() => {
    const left = shownPage.current;
    shownPage.current = page;
    if (page) {
      const heading = section ? document.getElementById(section) : root.current!.querySelector<HTMLElement>("[data-screen-heading]");
      heading?.focus({ preventScroll: true });
      if (section) heading?.scrollIntoView({ block: "start", behavior: "instant" });
      else regionOf(root.current!).scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    if (!left || addressed) return;
    const opener = document.getElementById(`core-help-${left}`);
    opener?.focus({ preventScroll: true });
    opener?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [page, section]);

  const opener: Opener = {
    open: entry,
    toggle(target) {
      const head = document.getElementById(headId(target));
      if (!head) return;
      const closes = entry === target;
      keepInPlace(head, () => setEntry(closes ? null : target));
      mark("core-help-lookup");
      if (!closes) bringUp(head);
      /** The address names one question only as long as it is the open one. */
      if (addressed) onSelectTopic(null);
    },
  };

  /** On the phone the result of a rating can lie below the edge; the view follows just as far as the study bar stays in sight. */
  function showResult() {
    const result = document.querySelector<HTMLElement>(".core-help-giant");
    const bar = document.querySelector<HTMLElement>(".core-help-study-bar");
    if (!result || !bar) return;
    /** 96 px keep it clear of the navigation at the bottom. */
    const hidden = result.getBoundingClientRect().bottom + 96 - window.innerHeight;
    const room = bar.getBoundingClientRect().top - clearance(result) - 48;
    if (hidden > 0) regionOf(result).scrollBy({ top: Math.min(hidden, room), behavior: reducedMotion() ? "instant" : "smooth" });
  }
  /** The example moves to another day; where its card is out of sight, the view goes along, on small phones only to the card, so that the bar stays in sight. */
  function move(change: () => void) {
    flushSync(change);
    /** At either end the button just used is gone or off. */
    const tools = document.querySelector(".core-help-tools");
    if (!tools?.querySelector(":focus:not(:disabled)")) tools?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    const card = document.querySelector<HTMLElement>(".core-help-example");
    const step = card?.closest<HTMLElement>(".core-help-step");
    const bar = document.querySelector(".core-help-study-bar");
    if (!card || !step || !bar || card.getBoundingClientRect().top >= clearance(card)) return;
    const fits = bar.getBoundingClientRect().bottom - step.getBoundingClientRect().top < window.innerHeight - clearance(step) - 72;
    (fits ? step : card).scrollIntoView({ block: "start", behavior: reducedMotion() ? "instant" : "smooth" });
  }
  const guided: Example = {
    ...example,
    rate: (rating) => {
      flushSync(() => example.rate(rating));
      showResult();
    },
    advance: () => move(example.advance),
    stepBack: () => move(example.stepBack),
  };

  const goHome = () => onSelectTopic(null);
  return (
    <div ref={root} className="core-help-root" data-help-topic={topic ?? "start"} data-page={page ?? undefined}>
      <PageHeader title={page ? PAGES[page].title : "Hilfe"} back={page ? { label: "Hilfe", onSelect: goHome } : undefined} />
      {page ? <MethodPage key={page} page={page} onPage={onSelectTopic} onHome={goHome} /> : (
        <>
          <HelpNav part={current} onPart={jump} />
          <Part id="core-help-try" note="Probier es aus. Dein Lernstand bleibt gleich."><TryOut example={guided} /></Part>
          <Part id="core-help-why"><Methods onPage={onSelectTopic} /></Part>
          <Part id="core-help-lookup"><Reference opener={opener} /></Part>
        </>
      )}
    </div>
  );
}
