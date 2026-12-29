import React from "react";
import { createPortal } from "react-dom";
import { finishFieldTiming } from "../fieldTimings.ts";
import { LINK_ATTRIBUTE, TARGET_ATTRIBUTE } from "#core/cardScriptProtocol.ts";
import { ASKED_ATTRIBUTE } from "#core/cardTypography.ts";
import { REST_SHOWN_ATTRIBUTE } from "#core/occlusionMarkup.ts";
import { placeSounds, resolvePresentationMedia, VEIL_ATTRIBUTE, VEIL_NAMES, ZOOMABLE_IMAGE } from "#core/presentationFrame.ts";
import type { NotePresentationResult } from "#core/notePresentation.ts";
import { CloseButton } from "./actionUi.tsx";
import { quietLogos } from "./cardLogos.ts";
import { CardSoundPlayer, followScrolling, placedSounds, type PlacedSound } from "./CardSoundPlayer.tsx";
import { ActionDialog } from "./coreUi.tsx";
import { StatusMessage } from "./feedbackUi.tsx";
import { fitCardColors, fitCardColorsEarly } from "./frameColors.ts";
import { fitControlIcons, pressesControl, refocusControl, type PressedControl } from "./frameControls.ts";
import { limitNesting } from "./frameNesting.ts";
import { framePictures } from "./pictureFrames.ts";
import { useModalDialog } from "./useModalDialog.ts";

const PRESENTATION_FONT_SOURCES = [
  { path: "/fonts/manrope/manrope-variable.woff2", weight: "200 800" },
] as const;

/** The card image a click on `target` enlarges, or null. */
export function zoomableImage(target: EventTarget | null) {
  // The target belongs to the frame's own window, so `instanceof Element` of this one would never match it.
  const element = target as Partial<Element> | null;
  return element?.matches?.(ZOOMABLE_IMAGE) ? element as HTMLImageElement : null;
}

/** As it is without the class; the names of its button go too. */
function unveilPicture(image: Element) {
  image.classList.remove("blur");
  for (const name of [VEIL_ATTRIBUTE, ...Object.keys(VEIL_NAMES)]) image.removeAttribute(name);
}

function veilPicture(image: Element) {
  image.classList.add("blur");
  for (const [name, value] of Object.entries({ [VEIL_ATTRIBUTE]: "", ...VEIL_NAMES })) image.setAttribute(name, value);
}

let cachedPresentationFontCss = "";
let presentationFontCssPromise: Promise<string> | null = null;

function loadPresentationFontCss(): Promise<string> {
  if (cachedPresentationFontCss) return Promise.resolve(cachedPresentationFontCss);
  presentationFontCssPromise ??= Promise.all(PRESENTATION_FONT_SOURCES.map(async ({ path, weight }) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Kartenschrift konnte nicht geladen werden: ${response.status}`);
    // The same-origin frame reads the font through a `blob:` URL that stays valid for the page's lifetime.
    const fontUrl = URL.createObjectURL(await response.blob());
    return `@font-face{font-family:"Manrope Variable";src:url(${fontUrl}) format('woff2');font-style:normal;font-weight:${weight};font-display:swap}`;
  })).then((rules) => {
    cachedPresentationFontCss = rules.join("");
    return cachedPresentationFontCss;
  }).catch(() => {
    // A failed load (offline, an asset hash replaced by a deploy) is retried by the next card.
    presentationFontCssPromise = null;
    return "";
  });
  return presentationFontCssPromise;
}

// `vh` inside the content-sized review frame would refer to the frame, so media and `windowLengths` get theirs from the window.
const REVIEW_MEDIA_HEIGHT = 0.5;
// A new review card starts at the last shown card's height, so the page below does not collapse and jump while it loads.
let lastReviewFrameHeight = 1;

/** Collapses and measures within one task, so the shrink is never painted. */
export function fitReviewFrameToContent(frame: HTMLIFrameElement, frameDocument: Document, viewportHeight: number, shown = true) {
  frameDocument.documentElement.style.setProperty("--core-media-max-height", `${Math.round(viewportHeight * REVIEW_MEDIA_HEIGHT)}px`);
  frameDocument.documentElement.style.setProperty("--core-vh", `${viewportHeight / 100}px`);
  frame.style.height = "1px";
  const height = Math.ceil(Math.max(frameDocument.documentElement.scrollHeight, frameDocument.body.scrollHeight, 1));
  if (shown) lastReviewFrameHeight = height;
  frame.style.height = `${height}px`;
}

type ZoomedImage = { src: string; alt: string };

function ImageZoom({ image, onClose }: { image: ZoomedImage; onClose: () => void }) {
  const { dialogRef, initialFocusRef } = useModalDialog({ open: true, onClose, stopEscapePropagation: true });
  return createPortal(
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={image.alt || "Bild"} className="core-image-zoom" data-testid="card-image-zoom" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <CloseButton ref={initialFocusRef} label="Bild schließen" className="core-image-zoom-close" onClick={onClose} />
      <img src={image.src} alt={image.alt} className="core-image-zoom-image" />
    </div>,
    document.body,
  );
}

export interface CardPresentationSurfaceProps {
  presentation: NotePresentationResult | null;
  surface?: "card-management" | "review";
  mediaUrls?: Record<string, string>;
  title: string;
  loadingLabel?: string;
  className?: string;
  scrollTargetId?: string;
  /** Loaded ahead and absent for people and assistive technology until shown; showing it ends the field timing. */
  concealed?: boolean;
  /** Names one showing of a card side: pictures unblurred in it stay so when a click redraws the card. Without it every new card starts blurred. */
  showing?: string;
  /** The question while its answer stands below in a frame of its own: its words step back, its pictures and place stay. */
  asked?: boolean;
  /** The remaining masks of an answered image occlusion are out of the way; those that cover for good stay. */
  restShown?: boolean;
  /** The sounds of this showing of the card that had their turn; a side adds its own once people see it. Without it none starts by itself. */
  offeredSounds?: Set<string>;
  /** Plays the sounds new to `offeredSounds`, one after the other. */
  autoplaySounds?: boolean;
  onLoad?: () => void;
  /** A click on, or an entry into, what the card's scripts listen to, by its number in the frame. */
  onAction?: (target: number, value?: string) => void;
}

/** Fields that take an entry report it once it is made; a click only focuses them. */
const ENTRY_FIELD = "select,textarea,input:not([type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=image])";

interface ActionPad { target: number | null; link: string | null; picture: HTMLImageElement | null; label: string; expanded: boolean | undefined; left: number; top: number; width: number; height: number }

/**
 * WebKit runs no listener in a frame without scripts, not even the host's own. There the host lays buttons of its own
 * over what the card's scripts listen to, over links that need a question and over blurred pictures; `[]` where the frame's listeners work. They end with the frame, as the card does:
 * beyond it they would take the clicks of the app. Their names say only what is on screen.
 */
function actionPads(frameDocument: Document): ActionPad[] {
  let listens = false;
  frameDocument.addEventListener("core-probe", () => { listens = true; }, { once: true });
  frameDocument.dispatchEvent(new Event("core-probe"));
  if (listens) return [];
  const { clientWidth, clientHeight } = frameDocument.documentElement;
  return Array.from(frameDocument.querySelectorAll(`[${TARGET_ATTRIBUTE}]:not(${ENTRY_FIELD}),[${LINK_ATTRIBUTE}],[${VEIL_ATTRIBUTE}]`), (element) => {
    // The button above it takes the keys; this one would be a stop where they do nothing.
    element.setAttribute("tabindex", "-1");
    const box = element.getBoundingClientRect();
    const [left, top] = [Math.max(0, box.left), Math.max(0, box.top)];
    const label = (element as Partial<HTMLElement>).innerText ?? element.textContent;
    const link = element.getAttribute(LINK_ATTRIBUTE);
    const target = element.getAttribute(TARGET_ATTRIBUTE);
    const expanded = element.getAttribute("aria-expanded");
    return { target: link === null && target !== null ? Number(target) : null, link, picture: element.hasAttribute(VEIL_ATTRIBUTE) ? element as HTMLImageElement : null, label: (label || element.getAttribute("value") || element.getAttribute("aria-label") || "").trim(), expanded: expanded === null ? undefined : expanded === "true", left, top, width: Math.min(clientWidth, box.right) - left, height: Math.min(clientHeight, box.bottom) - top };
  }).filter((pad) => pad.width > 0 && pad.height > 0);
}

export function CardPresentationSurface({
  presentation,
  surface = "card-management",
  mediaUrls = {},
  title,
  loadingLabel = "Karte wird geladen …",
  className = "",
  scrollTargetId,
  concealed = false,
  showing,
  asked = false,
  restShown = false,
  offeredSounds,
  autoplaySounds = false,
  onLoad,
  onAction,
}: CardPresentationSurfaceProps) {
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const [initialReviewHeight] = React.useState(() => lastReviewFrameHeight);
  const frameFitCleanupRef = React.useRef<(() => void) | null>(null);
  const loadedRef = React.useRef(false);
  const concealedRef = React.useRef(concealed);
  concealedRef.current = concealed;
  const onActionRef = React.useRef(onAction);
  onActionRef.current = onAction;
  /** Not from a page that the next one is already replacing. */
  const act = (target: number, value?: string) => { if (loadedRef.current) onActionRef.current?.(target, value); };
  const pressedRef = React.useRef<PressedControl | null>(null);
  const [pads, setPads] = React.useState<ActionPad[]>([]);
  /** Of the page they were measured in, so none outlives it. */
  const [sounds, setSounds] = React.useState<{ srcdoc: string; placed: PlacedSound[] }>({ srcdoc: "", placed: [] });
  const unveiledRef = React.useRef({ showing: "", pictures: new Set<string>(), images: new Set<Element>() });
  const measureRef = React.useRef<(() => void) | null>(null);
  const [zoomedImage, setZoomedImage] = React.useState<ZoomedImage | null>(null);
  const [askedLink, setAskedLink] = React.useState<string | null>(null);
  /** As the browser opens it: written out, characters that turn or hide text show themselves. */
  const askLink = (address: string) => { if (URL.canParse(address, document.baseURI)) setAskedLink(new URL(address, document.baseURI).href); };

  React.useEffect(() => { void loadPresentationFontCss(); }, []);
  React.useEffect(() => () => { frameFitCleanupRef.current?.(); }, []);

  // Fixed per document: a later render, or a click that leaves the page as it was, must not put a font loaded meanwhile into `srcdoc`, which would reload the frame.
  const fontFaceCss = React.useMemo(() => cachedPresentationFontCss, [presentation?.srcdoc]);
  const srcdoc = React.useMemo(
    () => {
      if (!presentation) return "";
      const page = limitNesting(presentation.srcdoc).replace("<style>", `<style>${fontFaceCss}`);
      return resolvePresentationMedia(surface === "review" ? placeSounds(page) : page, mediaUrls);
    },
    [fontFaceCss, mediaUrls, presentation, surface],
  );

  const unveil = (image: Element) => {
    unveiledRef.current.pictures.add(image.getAttribute("src") ?? "");
    unveiledRef.current.images.add(image);
    unveilPicture(image);
    measureRef.current?.();
  };

  // A new document keeps the frame's height until it is measured on load; collapsing here showed as a blank jump.
  React.useLayoutEffect(() => {
    loadedRef.current = false;
    unveiledRef.current.images.clear();
    if (surface === "review") frameFitCleanupRef.current?.();
  }, [srcdoc, surface]);

  // The same card shown once more keeps its document, but not the pictures someone asked for the last time.
  React.useLayoutEffect(() => {
    const { showing: before, images } = unveiledRef.current;
    if (before === (showing ?? srcdoc)) return;
    unveiledRef.current = { showing: showing ?? srcdoc, pictures: new Set(), images: new Set() };
    if (!images.size) return;
    images.forEach(veilPicture);
    measureRef.current?.();
  }, [showing, srcdoc]);

  // Set from outside, so the frame neither reloads nor moves.
  const stepBack = () => frameRef.current?.contentDocument?.documentElement?.toggleAttribute(ASKED_ATTRIBUTE, asked);
  React.useLayoutEffect(() => { stepBack(); }, [asked]);
  const showRest = () => frameRef.current?.contentDocument?.documentElement?.toggleAttribute(REST_SHOWN_ATTRIBUTE, restShown);
  React.useLayoutEffect(() => { showRest(); }, [restShown]);

  /** Numbers of the sounds that play by themselves, the first one now. */
  const [soundQueue, setSoundQueue] = React.useState<number[]>([]);
  React.useEffect(() => {
    if (concealed || !offeredSounds || sounds.srcdoc !== srcdoc) return;
    const fresh = sounds.placed.filter(({ hidden, sources }) => !hidden && sources.length && !offeredSounds.has(sources[0].src) && offeredSounds.add(sources[0].src));
    if (autoplaySounds && fresh.length) setSoundQueue((queue) => [...queue, ...fresh.map(({ index }) => index)]);
  }, [autoplaySounds, concealed, offeredSounds, sounds, srcdoc]);
  React.useEffect(() => () => setSoundQueue([]), [autoplaySounds, offeredSounds, srcdoc]);

  const cancelColorsRef = React.useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => {
    if (!frameRef.current || presentation?.layout !== "original") return;
    cancelColorsRef.current = fitCardColorsEarly(frameRef.current, Boolean(presentation.darkens));
    return () => cancelColorsRef.current?.();
  }, [srcdoc]);

  // A frame loaded ahead is on screen with the commit that shows it; `#answer` is scrolled to after the host's focus.
  React.useLayoutEffect(() => {
    if (concealed || !loadedRef.current) return;
    finishFieldTiming("card-frame");
    if (!scrollTargetId) return;
    const frame = requestAnimationFrame(() => frameRef.current?.contentDocument?.getElementById(scrollTargetId)?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [concealed]);

  if (!presentation) {
    return <StatusMessage tone="info" announce="polite" className={className}>{loadingLabel}</StatusMessage>;
  }

  // Under reduced motion every element has a tiny transition, which hid the collapsed height from the measurement.
  const frameClassName = surface === "review"
    ? `w-full border-0 bg-transparent transition-none${presentation.layout === "original" ? " rounded-panel" : ""}`
    : "min-h-72 w-full rounded-control border border-core-border bg-core-surface";
  const resizeReviewFrame = () => {
    const frame = frameRef.current;
    const frameDocument = frame?.contentDocument;
    if (!frame || !frameDocument) return;
    if (surface !== "review") return framePictures(frameDocument);
    let stopFollowing = () => {};
    const measureSounds = () => {
      const { placed, scrollers } = placedSounds(frameDocument);
      setSounds((current) => current.placed.length || placed.length ? { srcdoc, placed } : current);
      stopFollowing();
      stopFollowing = followScrolling(scrollers, measureSounds);
    };
    const updateHeight = () => {
      fitReviewFrameToContent(frame, frameDocument, window.innerHeight, !concealedRef.current);
      framePictures(frameDocument);
      const next = onActionRef.current || frameDocument.querySelector(`[${LINK_ATTRIBUTE}],[${VEIL_ATTRIBUTE}]`) ? actionPads(frameDocument) : [];
      setPads((current) => current.length || next.length ? next : current);
      measureSounds();
    };
    frameFitCleanupRef.current?.();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateHeight);
    observer?.observe(frameDocument.body);
    window.addEventListener("resize", updateHeight);
    frameFitCleanupRef.current = () => { observer?.disconnect(); window.removeEventListener("resize", updateHeight); stopFollowing(); };
    measureRef.current = updateHeight;
    updateHeight();
    // A revealed answer or the next card is on screen once its frame has loaded and is fitted.
    if (!concealed) finishFieldTiming("card-frame");
  };
  return (
    <div className={`grid min-w-0 gap-3 ${concealed ? "pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden " : ""}${className}`.trim()} inert={concealed || undefined} aria-hidden={concealed || undefined}>
      <div className="relative min-w-0">
        <iframe
          ref={frameRef}
          title={title}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          scrolling={surface === "review" ? "no" : undefined}
          referrerPolicy="no-referrer"
          srcDoc={srcdoc}
          className={frameClassName}
          style={surface === "review" ? { height: initialReviewHeight } : undefined}
          onLoad={() => {
            loadedRef.current = true;
            stepBack();
            showRest();
            if (frameRef.current?.contentDocument) quietLogos(frameRef.current.contentDocument);
            const frameDocument = frameRef.current?.contentDocument;
            frameDocument?.querySelectorAll(`[${VEIL_ATTRIBUTE}]`).forEach((image) => { if (!unveiledRef.current.pictures.has(image.getAttribute("src") ?? "")) return; unveiledRef.current.images.add(image); unveilPicture(image); });
            cancelColorsRef.current?.();
            if (frameRef.current && presentation.layout === "original") fitCardColors(frameRef.current, Boolean(presentation.darkens));
            if (frameDocument && presentation.scripted) fitControlIcons(frameDocument);
            resizeReviewFrame();
            if (frameDocument && pressedRef.current && pressedRef.current.showing === showing) refocusControl(frameDocument, pressedRef.current.target);
            pressedRef.current = null;
            // A font that arrives after the document joins its style instead.
            void loadPresentationFontCss().then((css) => {
              const style = frameDocument?.querySelector("style");
              if (style && !style.textContent.includes(css)) style.prepend(css);
            });
            // Keys pressed after a click into the card stay in the frame's document; the host's shortcuts get them from
            // the frame element. A control of the card's own HTML keeps its keys.
            frameDocument?.addEventListener("keydown", (event) => {
              if ((event.key === "Enter" || event.key === " ") && (event.target as Element).hasAttribute(VEIL_ATTRIBUTE)) {
                event.preventDefault();
                return unveil(event.target as Element);
              }
              const link = event.key === "Enter" ? (event.target as Element).getAttribute(LINK_ATTRIBUTE) : null;
              if (link) askLink(link);
              if (pressesControl(event)) { event.preventDefault(); return (event.target as HTMLElement).click(); }
              if (event.target !== frameDocument.body) return;
              const { key, code, repeat, ctrlKey, metaKey, altKey, shiftKey, isComposing } = event;
              const forwarded = new KeyboardEvent("keydown", { key, code, repeat, ctrlKey, metaKey, altKey, shiftKey, isComposing, bubbles: true, cancelable: true });
              if (!frameRef.current?.dispatchEvent(forwarded)) event.preventDefault();
            });
            frameDocument?.addEventListener("change", (event) => {
              const field = event.target as HTMLInputElement;
              const target = field.getAttribute(TARGET_ATTRIBUTE);
              if (target !== null && field.matches(ENTRY_FIELD)) act(Number(target), field.value);
            });
            frameDocument?.addEventListener("click", (event) => {
              if ((event.target as Partial<Element> | null)?.hasAttribute?.(VEIL_ATTRIBUTE)) {
                event.preventDefault();
                return unveil(event.target as Element);
              }
              const link = (event.target as Partial<Element> | null)?.closest?.(`[${LINK_ATTRIBUTE}]`)?.getAttribute(LINK_ATTRIBUTE);
              if (link) return askLink(link);
              const pressed = (event.target as Partial<Element> | null)?.closest?.(`[${TARGET_ATTRIBUTE}]`);
              if (pressed && onActionRef.current && !(event.target as Element).closest("a[href]")) {
                if (pressed.matches(ENTRY_FIELD)) return;
                event.preventDefault();
                const target = Number(pressed.getAttribute(TARGET_ATTRIBUTE));
                // A click without a pointer comes from a key.
                pressedRef.current = event.detail === 0 ? { showing, target } : null;
                act(target);
                return;
              }
              const image = zoomableImage(event.target);
              if (!image) return;
              event.preventDefault();
              setZoomedImage({ src: image.currentSrc || image.src, alt: image.alt });
            });
            if (scrollTargetId && !concealed) frameDocument?.getElementById(scrollTargetId)?.scrollIntoView({ block: "nearest" });
            onLoad?.();
          }}
        />
        {pads.map(({ target, link, picture, label, expanded, ...style }, index) => <button key={index} type="button" aria-label={label || "Bedienfeld der Karte"} aria-expanded={expanded} className="absolute cursor-pointer opacity-0 focus-visible:opacity-100" style={style} onClick={() => { if (picture) unveil(picture); else if (link !== null) askLink(link); else if (target !== null) act(target); }} />)}
        {/* What a scrolled table cuts off must not widen the page. */}
        {concealed || sounds.srcdoc !== srcdoc || !sounds.placed.length ? null : <div className="pointer-events-none absolute inset-0 overflow-clip">{sounds.placed.map((sound, index) => <CardSoundPlayer key={`${showing}:${sound.index}`} sound={sound} label={sounds.placed.length > 1 ? `Ton ${index + 1}` : "Ton"} mediaUrls={mediaUrls}
          autoplays={soundQueue[0] === sound.index} onAutoplayEnd={(next) => setSoundQueue((queue) => queue[0] !== sound.index ? queue : next ? queue.slice(1) : [])} />)}</div>}
      </div>
      {askedLink ? <ActionDialog open title="Link öffnen?" confirmLabel="Öffnen" cancelLabel="Abbrechen" onCancel={() => setAskedLink(null)}
        description={<><p>Die Adresse enthält Text dieser Karte:</p><p className="mt-2 max-h-60 overflow-y-auto text-core-text [overflow-wrap:anywhere]">{askedLink}</p></>}
        onConfirm={() => { window.open(askedLink, "_blank", "noopener,noreferrer"); setAskedLink(null); }} /> : null}
      {zoomedImage ? <ImageZoom image={zoomedImage} onClose={() => setZoomedImage(null)} /> : null}
    </div>
  );
}
