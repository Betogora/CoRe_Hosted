import React from "react";
import { createPortal } from "react-dom";
import { finishFieldTiming } from "../fieldTimings.ts";
import { LINK_ATTRIBUTE, TARGET_ATTRIBUTE } from "#core/cardScriptProtocol.ts";
import { resolvePresentationMedia, VEIL_ATTRIBUTE, VEIL_NAMES, ZOOMABLE_IMAGE } from "#core/presentationFrame.ts";
import type { NotePresentationResult } from "#core/notePresentation.ts";
import { CloseButton } from "./actionUi.tsx";
import { ActionDialog } from "./coreUi.tsx";
import { StatusMessage } from "./feedbackUi.tsx";
import { limitNesting } from "./frameNesting.ts";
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
  onLoad?: () => void;
  /** A click on, or an entry into, what the card's scripts listen to, by its number in the frame. */
  onAction?: (target: number, value?: string) => void;
}

/** Fields that take an entry report it once it is made; a click only focuses them. */
const ENTRY_FIELD = "select,textarea,input:not([type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=image])";

interface ActionPad { target: number | null; link: string | null; picture: HTMLImageElement | null; label: string; left: number; top: number; width: number; height: number }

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
    const box = element.getBoundingClientRect();
    const [left, top] = [Math.max(0, box.left), Math.max(0, box.top)];
    const label = (element as Partial<HTMLElement>).innerText ?? element.textContent;
    const link = element.getAttribute(LINK_ATTRIBUTE);
    const target = element.getAttribute(TARGET_ATTRIBUTE);
    return { target: link === null && target !== null ? Number(target) : null, link, picture: element.hasAttribute(VEIL_ATTRIBUTE) ? element as HTMLImageElement : null, label: (label || element.getAttribute("value") || element.getAttribute("aria-label") || "").trim(), left, top, width: Math.min(clientWidth, box.right) - left, height: Math.min(clientHeight, box.bottom) - top };
  }).filter((pad) => pad.width > 0 && pad.height > 0);
}

export function CardPresentationSurface({
  presentation,
  surface = "card-management",
  mediaUrls = {},
  title,
  loadingLabel = "Kartendarstellung wird vorbereitet …",
  className = "",
  scrollTargetId,
  concealed = false,
  showing,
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
  const [pads, setPads] = React.useState<ActionPad[]>([]);
  const unveiledRef = React.useRef({ showing: "", pictures: new Set<string>() });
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
    () => presentation ? resolvePresentationMedia(limitNesting(presentation.srcdoc).replace("<style>", `<style>${fontFaceCss}`), mediaUrls) : "",
    [fontFaceCss, mediaUrls, presentation],
  );

  const unveil = (image: Element) => {
    unveiledRef.current.pictures.add(image.getAttribute("src") ?? "");
    unveilPicture(image);
    measureRef.current?.();
  };

  // A new document keeps the frame's height until it is measured on load; collapsing here showed as a blank jump.
  React.useLayoutEffect(() => {
    loadedRef.current = false;
    if (unveiledRef.current.showing !== (showing ?? srcdoc)) unveiledRef.current = { showing: showing ?? srcdoc, pictures: new Set() };
    if (surface === "review") frameFitCleanupRef.current?.();
  }, [showing, srcdoc, surface]);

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

  const frameClassName = surface === "review"
    ? `w-full border-0 bg-transparent${presentation.layout === "original" ? " rounded-panel" : ""}`
    : "min-h-72 w-full rounded-control border border-core-border bg-core-surface";
  const resizeReviewFrame = () => {
    if (surface !== "review") return;
    const frame = frameRef.current;
    const frameDocument = frame?.contentDocument;
    if (!frame || !frameDocument) return;
    const updateHeight = () => {
      fitReviewFrameToContent(frame, frameDocument, window.innerHeight, !concealedRef.current);
      const next = onActionRef.current || frameDocument.querySelector(`[${LINK_ATTRIBUTE}],[${VEIL_ATTRIBUTE}]`) ? actionPads(frameDocument) : [];
      setPads((current) => current.length || next.length ? next : current);
    };
    frameFitCleanupRef.current?.();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateHeight);
    observer?.observe(frameDocument.body);
    window.addEventListener("resize", updateHeight);
    frameFitCleanupRef.current = () => { observer?.disconnect(); window.removeEventListener("resize", updateHeight); };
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
            const frameDocument = frameRef.current?.contentDocument;
            frameDocument?.querySelectorAll(`[${VEIL_ATTRIBUTE}]`).forEach((image) => { if (unveiledRef.current.pictures.has(image.getAttribute("src") ?? "")) unveilPicture(image); });
            resizeReviewFrame();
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
                act(Number(pressed.getAttribute(TARGET_ATTRIBUTE)));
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
        {pads.map(({ target, link, picture, label, ...style }, index) => <button key={index} type="button" aria-label={label || "Bedienfeld der Karte"} className="absolute cursor-pointer opacity-0 focus-visible:opacity-100" style={style} onClick={() => { if (picture) unveil(picture); else if (link !== null) askLink(link); else if (target !== null) act(target); }} />)}
      </div>
      {askedLink ? <ActionDialog open title="Link öffnen?" confirmLabel="Öffnen" cancelLabel="Abbrechen" onCancel={() => setAskedLink(null)}
        description={<><p>Die Adresse enthält Text dieser Karte:</p><p className="mt-2 max-h-60 overflow-y-auto text-core-text [overflow-wrap:anywhere]">{askedLink}</p></>}
        onConfirm={() => { window.open(askedLink, "_blank", "noopener,noreferrer"); setAskedLink(null); }} /> : null}
      {zoomedImage ? <ImageZoom image={zoomedImage} onClose={() => setZoomedImage(null)} /> : null}
    </div>
  );
}
