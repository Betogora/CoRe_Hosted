import React from "react";
import { AlertCircle, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2, Minus, Plus, Search } from "lucide-react";
import { loadPdfJs } from "../pdfRuntime.ts";
import { findPdfMatches, type PdfItemRange, type PdfMatch, type PdfTextItem } from "../pdfSearch.ts";
import { normalizePdfSelectionText } from "../pdfSelection.ts";
import type { TransientSourceDocument } from "../documentModel.ts";
import { CloseButton, IconButton } from "./actionUi.tsx";
import { CoreTooltip } from "./tooltipUi.tsx";

const MIN_ZOOM = 0.7;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.1;
const PAGE_HORIZONTAL_PADDING = 32;

/** Moves only the document. `scrollIntoView` would also scroll the page and carry the controls out of sight. */
function scrollDocumentTo(target: Element | null | undefined, block: "start" | "center") {
  const container = target?.closest(".core-pdf-scroll");
  if (!target || !container) return;
  const outer = container.getBoundingClientRect(), inner = target.getBoundingClientRect();
  const left = inner.left < outer.left ? inner.left - outer.left : inner.right > outer.right ? inner.right - outer.right : 0;
  container.scrollBy({ top: inner.top - outer.top - (block === "center" ? (outer.height - inner.height) / 2 : 0), left: block === "center" ? left : 0, behavior: "instant" });
}

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 10) / 10));
}

/** The pages in view and one on each side. */
export function getPdfPageWindow(pageCount: number, firstVisible: number, lastVisible: number) {
  return { firstPage: Math.max(1, firstVisible - 1), lastPage: Math.min(pageCount, lastVisible + 1) };
}

interface PdfPageEntry {
  page: any | null;
  pageNumber: number;
  baseViewport: { width: number; height: number };
}

type PdfRuntime = Awaited<ReturnType<typeof loadPdfJs>>;

type PageMatchRange = PdfItemRange & { current: boolean };

const NO_MATCHES: PageMatchRange[] = [];

/** Wraps the hits in the text layer's item elements in marks; the items' own text comes back first. */
function paintMatches(divs: HTMLElement[], strings: string[], ranges: readonly PageMatchRange[]) {
  divs.forEach((div, index) => {
    if (div.firstElementChild) div.textContent = strings[index];
  });
  const byItem = new Map<number, PageMatchRange[]>();
  for (const range of ranges) byItem.set(range.item, [...byItem.get(range.item) ?? [], range]);
  for (const [item, itemRanges] of byItem) {
    const div = divs[item];
    const text = strings[item];
    if (!div || text === undefined) continue;
    let at = 0;
    const parts: Array<string | HTMLElement> = [];
    for (const range of [...itemRanges].sort((a, b) => a.from - b.from)) {
      if (range.from > at) parts.push(text.slice(at, range.from));
      const mark = document.createElement("mark");
      mark.className = "core-pdf-match";
      if (range.current) mark.dataset.current = "true";
      mark.textContent = text.slice(range.from, range.to);
      parts.push(mark);
      at = range.to;
    }
    if (at < text.length) parts.push(text.slice(at));
    div.replaceChildren(...parts);
  }
}

function isTextEntry(element: Element) {
  return element instanceof HTMLElement && (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName));
}

function pageScale(pageEntry: PdfPageEntry, containerWidth: number, zoom: number) {
  if (!pageEntry?.baseViewport?.width) return zoom;
  const availableWidth = Math.max(240, containerWidth - PAGE_HORIZONTAL_PADDING);
  return (availableWidth / pageEntry.baseViewport.width) * zoom;
}

function pdfErrorMessage(error: { name?: string } | null) {
  if (error?.name === "PasswordException") return "Das PDF ist passwortgeschützt und kann hier nicht geöffnet werden.";
  if (error?.name === "InvalidPDFException") return "Das PDF ist beschädigt.";
  if (error?.name === "MissingPDFException") return "Das PDF ist nicht mehr da. Füge es noch einmal an.";
  return "Das PDF konnte nicht angezeigt werden.";
}

function PdfPage({ entry, pdfjs, scale, matches, reveal, revealedRef }: {
  entry: PdfPageEntry & { page: any };
  pdfjs: PdfRuntime;
  scale: number;
  matches: readonly PageMatchRange[];
  /** Changes whenever the current hit, on this page, should scroll into view; 0 while it lies elsewhere. */
  reveal: number;
  /** The last value shown, kept above the pages because they come and go while scrolling. */
  revealedRef: React.RefObject<number>;
}) {
  const shellRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const textLayerRef = React.useRef<HTMLDivElement>(null);
  const renderedTextRef = React.useRef<{ textDivs: HTMLElement[]; textContentItemsStr: string[] } | null>(null);
  const [textVersion, setTextVersion] = React.useState(0);
  const viewport = React.useMemo(() => entry.page.getViewport({ scale }), [entry.page, scale]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    const textLayerElement = textLayerRef.current;
    if (!canvas || !textLayerElement) return undefined;

    let disposed = false;
    let renderTask: { promise: any; cancel: () => void; }|null = null;
    let textLayer: { render: () => any; cancel: () => void; }|null = null;
    const outputScale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const context = canvas.getContext("2d", { alpha: false });
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    textLayerElement.replaceChildren();
    textLayerElement.style.setProperty("--total-scale-factor", String(viewport.scale));

    async function renderPage() {
      renderTask = entry.page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: outputScale === 1 ? null : [outputScale, 0, 0, outputScale, 0, 0],
      });
      const textContent = await entry.page.getTextContent();
      // The cleanup cancels the render task; awaiting it hands the cancellation to the catch below.
      if (disposed) return renderTask!.promise;
      textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: textLayerElement, viewport });
      await Promise.all([renderTask!.promise, textLayer!.render()]);
      if (disposed) return;
      renderedTextRef.current = textLayer as unknown as { textDivs: HTMLElement[]; textContentItemsStr: string[] };
      setTextVersion((version) => version + 1);
    }

    renderPage().catch((error) => {
      if (!disposed && error?.name !== "RenderingCancelledException") console.error("PDF-Seite konnte nicht gerendert werden.", error);
    });

    return () => {
      disposed = true;
      renderedTextRef.current = null;
      renderTask?.cancel?.();
      textLayer?.cancel?.();
      canvas.width = 0;
      canvas.height = 0;
      textLayerElement.replaceChildren();
    };
  }, [entry.page, pdfjs, viewport]);

  React.useEffect(() => {
    const rendered = renderedTextRef.current;
    if (!rendered) return;
    paintMatches(rendered.textDivs, rendered.textContentItemsStr, matches);
    const current = reveal && reveal !== revealedRef.current ? shellRef.current?.querySelector('mark[data-current="true"]') : null;
    if (!current) return;
    revealedRef.current = reveal;
    scrollDocumentTo(current, "center");
  }, [matches, reveal, revealedRef, textVersion]);

  return (
    <div
      ref={shellRef}
      className="core-pdf-page"
      data-pdf-page-number={entry.pageNumber}
      style={{ width: `${viewport.width}px`, height: `${viewport.height}px` }}
      aria-label={`PDF-Seite ${entry.pageNumber}`}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      <div ref={textLayerRef} className="core-pdf-text-layer" />
    </div>
  );
}

/** A long name gives way in the middle, so its ending stays readable. */
export function SourceFileName({ name }: { name: string }) {
  const split = Math.max(0, name.length - 12);
  return <CoreTooltip label={name}><p className="core-pdf-title core-pdf-name"><span className="sr-only">{name}</span><span aria-hidden="true">{name.slice(0, split)}</span><span aria-hidden="true">{name.slice(split)}</span></p></CoreTooltip>;
}

interface PdfDocumentViewerProps {
  document: TransientSourceDocument;
  src: string;
  onSelection?: (text: string) => void;
  /** Sits beside the search, for example to replace the file. */
  action?: React.ReactNode;
}

export function PdfDocumentViewer({ document, src, onSelection, action }: PdfDocumentViewerProps) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const viewerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const searchCountId = React.useId();
  /** The text of every page, also the ones not rendered, read once per document for the search. */
  const pageTextsRef = React.useRef<{ pdf: unknown; texts: Promise<PdfTextItem[][]> } | null>(null);
  const currentPageRef = React.useRef(1);
  const revealedRef = React.useRef(0);
  /** The page asked for; near the end it may not reach the top edge, yet it is the current one until the reader scrolls. */
  const jumpedToRef = React.useRef<number | null>(null);
  /** The page at the top edge and how much of it, as a share, is already above. */
  const readingPositionRef = React.useRef({ page: 1, offset: 0 });
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchFocus, setSearchFocus] = React.useState(0);
  const [query, setQuery] = React.useState("");
  const [matches, setMatches] = React.useState<PdfMatch[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [currentMatch, setCurrentMatch] = React.useState(0);
  const [reveal, setReveal] = React.useState(0);
  const onSelectionRef = React.useRef(onSelection);
  const [scrollElement, setScrollElement] = React.useState<HTMLDivElement | null>(null);
  const [pdfjs, setPdfjs] = React.useState<PdfRuntime | null>(null);
  const [pdfDocument, setPdfDocument] = React.useState<any | null>(null);
  const [pages, setPages] = React.useState<PdfPageEntry[]>([]);
  const [containerWidth, setContainerWidth] = React.useState(640);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [visiblePages, setVisiblePages] = React.useState({ first: 1, last: 1 });
  /** The page number being typed; null shows the page in view. */
  const [pageDraft, setPageDraft] = React.useState<string | null>(null);
  const [zoom, setZoom] = React.useState(1);
  const [status, setStatus] = React.useState("loading");
  const [errorMessage, setErrorMessage] = React.useState("");

  React.useEffect(() => {
    onSelectionRef.current = onSelection;
  }, [onSelection]);

  React.useEffect(() => {
    if (!scrollElement) return undefined;
    const updateWidth = () => setContainerWidth(Math.max(320, scrollElement.clientWidth));
    updateWidth();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(scrollElement);
    return () => observer.disconnect();
  }, [scrollElement]);

  React.useEffect(() => {
    if (!src) return undefined;
    let disposed = false;
    let loadingTask: { promise: any; destroy: () => any; }|null = null;
    setStatus("loading");
    setErrorMessage("");
    setPages([]);
    setPdfDocument(null);
    setCurrentPage(1);
    setVisiblePages({ first: 1, last: 1 });
    readingPositionRef.current = { page: 1, offset: 0 };

    async function loadDocument() {
      const runtime = await loadPdfJs();
      if (disposed) return;
      setPdfjs(runtime);
      loadingTask = runtime.getDocument({ url: src });
      const pdf = await loadingTask!.promise;
      const firstPage = await pdf.getPage(1);
      if (disposed) return;
      const firstViewport = firstPage.getViewport({ scale: 1 });
      const nextPages: PdfPageEntry[] = Array.from({ length: pdf.numPages }, (_value, index) => ({
        page: index === 0 ? firstPage : null,
        pageNumber: index + 1,
        baseViewport: { width: firstViewport.width, height: firstViewport.height },
      }));
      if (!disposed) {
        setPdfDocument(pdf);
        setPages(nextPages);
        setStatus("ready");
      }
    }

    loadDocument().catch((error) => {
      if (!disposed) {
        setStatus("error");
        setErrorMessage(pdfErrorMessage(error));
      }
    });

    return () => {
      disposed = true;
      void loadingTask?.destroy?.();
    };
  }, [src]);

  // A loaded page replaces its placeholder element, so every change of the pages observes anew.
  React.useEffect(() => {
    if (!scrollElement || pages.length === 0 || typeof IntersectionObserver === "undefined") return undefined;
    const inView = new Set<number>();
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) inView[isIntersecting ? "add" : "delete"](Number((target as HTMLElement).dataset.pdfPageNumber));
      if (!inView.size) return;
      const first = Math.min(...inView), last = Math.max(...inView);
      setVisiblePages((current) => current.first === first && current.last === last ? current : { first, last });
    }, { root: scrollElement });
    viewerRef.current?.querySelectorAll("[data-pdf-page-number]").forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [pages, scrollElement]);

  React.useEffect(() => {
    if (!pdfDocument || pages.length === 0) return undefined;
    let disposed = false;
    const { firstPage, lastPage } = getPdfPageWindow(pages.length, visiblePages.first, visiblePages.last);
    const missingPageNumbers = pages
      .filter((entry) => entry.pageNumber >= firstPage && entry.pageNumber <= lastPage && !entry.page)
      .map((entry) => entry.pageNumber);

    void Promise.all(missingPageNumbers.map(async (pageNumber) => {
      const page = await pdfDocument.getPage(pageNumber);
      return { pageNumber, page, baseViewport: page.getViewport({ scale: 1 }) };
    })).then((loaded) => {
      if (disposed) { loaded.forEach(({ page }) => page.cleanup?.()); return; }
      const byPageNumber = new Map(loaded.map((entry) => [entry.pageNumber, entry]));
      setPages((current) => current.map((entry) => {
        const next = byPageNumber.get(entry.pageNumber);
        if (next) return next;
        if (entry.page && (entry.pageNumber < firstPage || entry.pageNumber > lastPage)) {
          entry.page.cleanup?.();
          return { ...entry, page: null };
        }
        return entry;
      }));
    }).catch((error) => {
      if (!disposed) console.error("PDF-Seitenfenster konnte nicht geladen werden.", error);
    });
    return () => { disposed = true; };
  }, [pdfDocument, pages.length, visiblePages]);

  React.useEffect(() => {
    if (!scrollElement || pages.length === 0) return undefined;
    let frame: number|null = null;
    const updateCurrentPage = () => {
      frame = null;
      const containerRect = scrollElement.getBoundingClientRect();
      const target = containerRect.top + Math.min(120, containerRect.height * 0.25);
      const elements = [...viewerRef.current?.querySelectorAll<HTMLElement>("[data-pdf-page-number]") ?? []];
      const atEnd = scrollElement.scrollTop > 0 && scrollElement.scrollTop + scrollElement.clientHeight >= scrollElement.scrollHeight - 2;
      const inView = (atEnd ? undefined : elements.filter((element) => element.getBoundingClientRect().top <= target).at(-1)) ?? elements.at(atEnd ? -1 : 0);
      if (!inView) return;
      const top = elements.filter((element) => element.getBoundingClientRect().top <= containerRect.top).at(-1) ?? elements[0];
      const rect = top.getBoundingClientRect();
      readingPositionRef.current = { page: Number(top.dataset.pdfPageNumber), offset: (containerRect.top - rect.top) / rect.height };
      setCurrentPage(jumpedToRef.current ?? Number(inView.dataset.pdfPageNumber));
      jumpedToRef.current = null;
    };
    const onScroll = () => {
      if (frame == null) frame = window.requestAnimationFrame(updateCurrentPage);
    };
    scrollElement.addEventListener("scroll", onScroll, { passive: true });
    updateCurrentPage();
    return () => {
      scrollElement.removeEventListener("scroll", onScroll);
      if (frame != null) window.cancelAnimationFrame(frame);
    };
  }, [pages.length, scrollElement]);

  currentPageRef.current = currentPage;

  // Another scale resizes every page above; the passage being read stays at the top edge.
  React.useLayoutEffect(() => {
    const { page, offset } = readingPositionRef.current;
    const element = viewerRef.current?.querySelector(`[data-pdf-page-number="${page}"]`);
    if (!scrollElement || !element || (page === 1 && offset <= 0)) return;
    const rect = element.getBoundingClientRect();
    scrollElement.scrollBy({ top: rect.top + offset * rect.height - scrollElement.getBoundingClientRect().top, behavior: "instant" });
  }, [containerWidth, scrollElement, zoom]);

  const showMatch = React.useCallback((found: PdfMatch[], index: number) => {
    const match = found[index];
    if (!match) return;
    setCurrentMatch(index);
    setReveal((value) => value + 1);
    jumpedToRef.current = null;
    setCurrentPage(match.page);
    if (match.page !== currentPageRef.current) scrollDocumentTo(viewerRef.current?.querySelector(`[data-pdf-page-number="${match.page}"]`), "start");
  }, []);

  React.useEffect(() => {
    if (!searchOpen || !pdfDocument || !query.trim()) {
      setMatches([]);
      setSearching(false);
      return undefined;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      if (pageTextsRef.current?.pdf !== pdfDocument) {
        pageTextsRef.current = {
          pdf: pdfDocument,
          texts: Promise.all(Array.from({ length: pdfDocument.numPages }, async (_value, index) => {
            const content = await (await pdfDocument.getPage(index + 1)).getTextContent();
            return (content.items as Array<Partial<PdfTextItem>>).filter((item): item is PdfTextItem => typeof item.str === "string");
          })),
        };
      }
      pageTextsRef.current!.texts.then((texts) => {
        if (cancelled) return;
        const found = findPdfMatches(texts, query);
        setMatches(found);
        setSearching(false);
        const next = found.findIndex((match) => match.page >= currentPageRef.current);
        showMatch(found, next < 0 ? 0 : next);
      }).catch((error) => {
        if (cancelled) return;
        setSearching(false);
        console.error("PDF-Text für die Suche konnte nicht gelesen werden.", error);
      });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pdfDocument, query, searchOpen, showMatch]);

  React.useEffect(() => {
    if (!searchFocus) return;
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, [searchFocus]);

  const openSearch = React.useCallback(() => {
    setSearchOpen(true);
    setSearchFocus((value) => value + 1);
  }, []);

  function closeSearch() {
    setSearchOpen(false);
    scrollElement?.focus({ preventScroll: true });
  }

  function stepMatch(delta: number) {
    if (matches.length) showMatch(matches, (currentMatch + delta + matches.length) % matches.length);
  }

  // Inside the viewer, or while it is in view and nothing else holds the focus, the page search would find only the rendered pages.
  React.useEffect(() => {
    if (status !== "ready") return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
      const active = window.document.activeElement;
      const inViewer = Boolean(active && rootRef.current?.contains(active));
      const pageFree = !active || active === window.document.body || !(isTextEntry(active) || active.closest('[role="dialog"], [role="alertdialog"]'));
      const rect = rootRef.current?.getBoundingClientRect();
      const inView = Boolean(rect && rect.bottom > 0 && rect.top < window.innerHeight);
      if (!inViewer && (!pageFree || !inView || window.document.querySelector('[aria-modal="true"]'))) return;
      event.preventDefault();
      openSearch();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openSearch, status]);

  const pageMatches = React.useMemo(() => {
    const byPage = new Map<number, PageMatchRange[]>();
    if (searchOpen) matches.forEach((match, index) => {
      byPage.set(match.page, [...byPage.get(match.page) ?? [], ...match.ranges.map((range) => ({ ...range, current: index === currentMatch }))]);
    });
    return byPage;
  }, [currentMatch, matches, searchOpen]);
  const currentMatchPage = searchOpen ? matches[currentMatch]?.page : undefined;
  const searchCount = !query.trim() ? "" : searching ? "Suche läuft …" : matches.length ? `${currentMatch + 1} von ${matches.length}` : "Keine Treffer";

  function goToPage(pageNumber: number) {
    if (!pages.length) return;
    const nextPage = Math.min(pages.length, Math.max(1, pageNumber));
    const before = scrollElement?.scrollTop;
    scrollDocumentTo(viewerRef.current?.querySelector(`[data-pdf-page-number="${nextPage}"]`), "start");
    // Without a scroll no event follows that would clear it.
    jumpedToRef.current = scrollElement?.scrollTop === before ? null : nextPage;
    setCurrentPage(nextPage);
  }

  function submitPage() {
    const page = Number(pageDraft);
    setPageDraft(null);
    if (page) goToPage(page);
  }

  function captureSelection() {
    const selection = window.getSelection?.();
    const selectedText = normalizePdfSelectionText(selection?.toString?.() ?? "");
    if (!selection || selection.isCollapsed || !selectedText || selection.rangeCount === 0) return;

    const range = selection.getRangeAt(0);
    const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
    const pageElement = startElement?.closest<HTMLElement>("[data-pdf-page-number]");
    if (!pageElement || !viewerRef.current?.contains(pageElement)) return;
    onSelectionRef.current?.(selectedText);
  }

  const pageCount = pages.length;

  const ready = status === "ready";
  const showSearch = searchOpen && ready;
  const pageControls = (
    <div className="core-pdf-group" role="group" aria-label="Seite">
      <IconButton type="button" variant="ghost" icon={ChevronLeft} label="Vorherige PDF-Seite" aria-disabled={!ready || currentPage <= 1} onClick={() => { if (currentPage > 1) goToPage(currentPage - 1); }} />
      <label className="core-pdf-page-field">
        <input
          aria-label="PDF-Seite"
          inputMode="numeric"
          disabled={!ready}
          style={{ width: `${Math.max(2, String(pageCount).length) + 1.5}ch` }}
          value={pageDraft ?? (pageCount ? String(currentPage) : "–")}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setPageDraft(event.target.value.replace(/\D/g, ""))}
          onBlur={() => submitPage()}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); const field = event.currentTarget; submitPage(); requestAnimationFrame(() => field.select()); }
            if (event.key === "Escape" && pageDraft !== null) { event.preventDefault(); event.stopPropagation(); setPageDraft(null); }
          }}
        />
        <span aria-hidden="true">/ {pageCount || "–"}</span>
      </label>
      <IconButton type="button" variant="ghost" icon={ChevronRight} label="Nächste PDF-Seite" aria-disabled={!ready || currentPage >= pageCount} onClick={() => { if (currentPage < pageCount) goToPage(currentPage + 1); }} />
    </div>
  );
  const zoomControls = (
    <div className="core-pdf-group" role="group" aria-label="Zoom">
      <IconButton type="button" variant="ghost" icon={Minus} label="PDF verkleinern" aria-disabled={!ready || zoom <= MIN_ZOOM} onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))} />
      <CoreTooltip label="An Breite anpassen"><button type="button" onClick={() => setZoom(1)} aria-disabled={!ready || zoom === 1} className="core-action-ghost core-pdf-zoom" data-changed={zoom !== 1 || undefined} aria-label={`Zoom ${Math.round(zoom * 100)} %, an Breite anpassen`}>{Math.round(zoom * 100)} %</button></CoreTooltip>
      <IconButton type="button" variant="ghost" icon={Plus} label="PDF vergrößern" aria-disabled={!ready || zoom >= MAX_ZOOM} onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))} />
    </div>
  );

  return (
    <div ref={rootRef} className="core-pdf" data-testid="pdf-document-viewer">
      <p className="sr-only" role="status" aria-live="polite">{ready ? `Seite ${currentPage} von ${pageCount}` : status === "loading" ? "PDF wird geladen." : "PDF nicht verfügbar."}</p>
      <div className="core-pdf-head" data-searching={showSearch || undefined}>
        {showSearch ? (
          <div className="core-pdf-title core-pdf-search" role="search" data-testid="pdf-search">
            <Search size={16} aria-hidden="true" />
            <input
              ref={searchInputRef}
              value={query}
              placeholder="Im PDF suchen"
              aria-label="Im PDF suchen"
              aria-describedby={searchCountId}
              autoComplete="off"
              enterKeyHint="search"
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  stepMatch(event.shiftKey ? -1 : 1);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeSearch();
                }
              }}
            />
            <span id={searchCountId} role="status" aria-live="polite" data-testid="pdf-search-count">{searchCount}</span>
          </div>
        ) : <SourceFileName name={document?.fileName ?? "PDF"} />}
        {showSearch ? (
          <div className="core-pdf-group core-pdf-actions" role="group" aria-label="Treffer">
            <IconButton type="button" label="Vorheriger Treffer" icon={ChevronUp} variant="ghost" disabled={!matches.length} onClick={() => stepMatch(-1)} />
            <IconButton type="button" label="Nächster Treffer" icon={ChevronDown} variant="ghost" disabled={!matches.length} onClick={() => stepMatch(1)} />
            <CloseButton label="Suche schließen" onClick={closeSearch} />
          </div>
        ) : (
          <div className="core-pdf-group core-pdf-actions">
            <CoreTooltip label="Im PDF suchen (Strg+F)"><IconButton type="button" variant="ghost" icon={Search} label="Im PDF suchen" aria-keyshortcuts="Control+F Meta+F" disabled={!ready} onClick={openSearch} /></CoreTooltip>
            {action}
          </div>
        )}
        <div className="core-pdf-navigation">{pageControls}{zoomControls}</div>
      </div>

      {status === "error" ? (
        <div className="grid min-h-[20rem] place-items-center px-6 text-center" role="alert">
          <div className="max-w-md">
            <AlertCircle className="mx-auto text-core-danger" size={28} aria-hidden="true" />
            <p className="mt-3 font-semibold text-core-text">{errorMessage}</p>
            <p className="mt-1 core-body text-core-muted">Den Text aus dem PDF kannst du trotzdem für Karten nutzen.</p>
          </div>
        </div>
      ) : (
        <div
          ref={setScrollElement}
          className="core-pdf-scroll"
          onPointerUp={captureSelection}
          onKeyUp={captureSelection}
          tabIndex={0}
          aria-label="PDF-Dokument"
        >
          {status === "loading" ? (
            <div className="grid min-h-[20rem] place-items-center core-body font-medium text-core-muted">
              <span className="inline-flex items-center gap-2"><Loader2 className="animate-spin" size={18} aria-hidden="true" />PDF wird geladen.</span>
            </div>
          ) : (
            <div ref={viewerRef} className="core-pdf-pages">
              {pages.map((entry) => {
                const scale = pageScale(entry, containerWidth, zoom);
                if (pdfjs && entry.page) return <PdfPage key={entry.pageNumber} entry={entry as PdfPageEntry & { page: any }} pdfjs={pdfjs} scale={scale} matches={pageMatches.get(entry.pageNumber) ?? NO_MATCHES} reveal={currentMatchPage === entry.pageNumber ? reveal : 0} revealedRef={revealedRef} />;
                return (
                  <div
                    key={entry.pageNumber}
                    className="core-pdf-page grid place-items-center core-body text-core-muted"
                    data-pdf-page-number={entry.pageNumber}
                    style={{ width: `${entry.baseViewport.width * scale}px`, height: `${entry.baseViewport.height * scale}px` }}
                    aria-label={`PDF-Seite ${entry.pageNumber}`}
                  >
                    Seite {entry.pageNumber} wird bei Bedarf geladen.
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
