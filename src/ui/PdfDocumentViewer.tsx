import React from "react";
import { AlertCircle, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FileText, Loader2, Minus, Plus, Scan, Search } from "lucide-react";
import { loadPdfJs } from "../pdfRuntime.ts";
import { findPdfMatches, type PdfItemRange, type PdfMatch, type PdfTextItem } from "../pdfSearch.ts";
import { normalizePdfSelectionText } from "../pdfSelection.ts";
import type { TransientSourceDocument } from "../documentModel.ts";
import { CloseButton, IconButton } from "./actionUi.tsx";

const MIN_ZOOM = 0.7;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.1;
const PAGE_HORIZONTAL_PADDING = 32;

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 10) / 10));
}

export function getPdfPageWindow(pageCount: number, currentPage: number) {
  const firstPage = Math.max(1, currentPage - 2);
  const lastPage = Math.min(pageCount, currentPage + 2);
  return { firstPage, lastPage };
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
  if (error?.name === "InvalidPDFException") return "Die PDF-Datei ist beschädigt oder ungültig.";
  if (error?.name === "MissingPDFException") return "Die PDF-Datei ist nicht mehr verfügbar.";
  return "Das PDF konnte nicht angezeigt werden.";
}

function PdfPage({ entry, pdfjs, scale, matches, reveal }: {
  entry: PdfPageEntry & { page: any };
  pdfjs: PdfRuntime;
  scale: number;
  matches: readonly PageMatchRange[];
  /** Changes whenever the current hit, on this page, should scroll into view; 0 while it lies elsewhere. */
  reveal: number;
}) {
  const shellRef = React.useRef<HTMLDivElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const textLayerRef = React.useRef<HTMLDivElement>(null);
  const renderedTextRef = React.useRef<{ textDivs: HTMLElement[]; textContentItemsStr: string[] } | null>(null);
  const revealedRef = React.useRef(0);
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
    current.scrollIntoView({ block: "center", inline: "nearest" });
  }, [matches, reveal, textVersion]);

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

interface PdfDocumentViewerProps {
  document: TransientSourceDocument;
  src: string;
  onSelection?: (text: string) => void;
}

export function PdfDocumentViewer({ document, src, onSelection }: PdfDocumentViewerProps) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  const viewerRef = React.useRef<HTMLDivElement>(null);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const searchCountId = React.useId();
  /** The text of every page, also the ones not rendered, read once per document for the search. */
  const pageTextsRef = React.useRef<{ pdf: unknown; texts: Promise<PdfTextItem[][]> } | null>(null);
  const currentPageRef = React.useRef(1);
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

  React.useEffect(() => {
    if (!pdfDocument || pages.length === 0) return undefined;
    let disposed = false;
    const { firstPage, lastPage } = getPdfPageWindow(pages.length, currentPage);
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
  }, [currentPage, pdfDocument, pages.length]);

  React.useEffect(() => {
    if (!scrollElement || pages.length === 0) return undefined;
    let frame: number|null = null;
    const updateCurrentPage = () => {
      frame = null;
      const containerRect = scrollElement.getBoundingClientRect();
      const target = containerRect.top + Math.min(120, containerRect.height * 0.25);
      let closest = { pageNumber: 1, distance: Number.POSITIVE_INFINITY };
      viewerRef.current?.querySelectorAll<HTMLElement>("[data-pdf-page-number]").forEach((element) => {
        const rect = element.getBoundingClientRect();
        const distance = Math.abs(rect.top - target);
        if (distance < closest.distance) closest = { pageNumber: Number(element.dataset.pdfPageNumber), distance };
      });
      if (Number.isFinite(closest.pageNumber)) setCurrentPage(closest.pageNumber);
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

  const showMatch = React.useCallback((found: PdfMatch[], index: number) => {
    const match = found[index];
    if (!match) return;
    setCurrentMatch(index);
    setReveal((value) => value + 1);
    setCurrentPage(match.page);
    viewerRef.current?.querySelector(`[data-pdf-page-number="${match.page}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    const nextPage = Math.min(pages.length, Math.max(1, pageNumber));
    viewerRef.current?.querySelector(`[data-pdf-page-number="${nextPage}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setCurrentPage(nextPage);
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

  return (
    <div ref={rootRef} className="min-h-[40rem] overflow-hidden rounded-panel border border-core-border bg-core-subtle" data-testid="pdf-document-viewer">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-core-border bg-core-surface px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-control bg-core-subtle text-core-action">
            <FileText size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate core-body font-semibold text-core-text">{document?.fileName ?? "PDF"}</p>
            <p className="truncate core-caption font-medium text-core-muted" role="status" aria-live="polite">
              {status === "ready" ? `Seite ${currentPage} von ${pageCount}` : status === "loading" ? "PDF wird geladen." : "PDF nicht verfügbar."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="PDF-Navigation">
          <button type="button" onClick={openSearch} disabled={status !== "ready"} className="core-pdf-control" aria-label="Im PDF suchen" aria-keyshortcuts="Control+F Meta+F" aria-expanded={searchOpen}>
            <Search size={16} aria-hidden="true" />
          </button>
          <span className="mx-1 h-6 w-px bg-core-border" aria-hidden="true" />
          <button type="button" onClick={() => goToPage(currentPage - 1)} disabled={status !== "ready" || currentPage <= 1} className="core-pdf-control" aria-label="Vorherige PDF-Seite">
            <ChevronLeft size={17} aria-hidden="true" />
          </button>
          <span className="min-w-16 text-center core-caption font-semibold text-core-secondary" aria-hidden="true">{pageCount ? `${currentPage}/${pageCount}` : "–"}</span>
          <button type="button" onClick={() => goToPage(currentPage + 1)} disabled={status !== "ready" || currentPage >= pageCount} className="core-pdf-control" aria-label="Nächste PDF-Seite">
            <ChevronRight size={17} aria-hidden="true" />
          </button>
          <span className="mx-1 h-6 w-px bg-core-border" aria-hidden="true" />
          <button type="button" onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))} disabled={status !== "ready" || zoom <= MIN_ZOOM} className="core-pdf-control" aria-label="PDF verkleinern">
            <Minus size={16} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setZoom(1)} disabled={status !== "ready" || zoom === 1} className="core-pdf-control min-w-16 px-2" aria-label="PDF an Breite anpassen">
            <Scan size={15} aria-hidden="true" />
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))} disabled={status !== "ready" || zoom >= MAX_ZOOM} className="core-pdf-control" aria-label="PDF vergrößern">
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {searchOpen && status === "ready" ? (
        <div className="flex min-w-0 items-center gap-2 border-b border-core-border bg-core-surface px-4 py-2" role="search" data-testid="pdf-search">
          <input
            ref={searchInputRef}
            className="core-field min-w-0 flex-1"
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
          <span id={searchCountId} className="min-w-16 text-center core-caption font-semibold tabular-nums text-core-secondary" role="status" aria-live="polite" data-testid="pdf-search-count">{searchCount}</span>
          <IconButton type="button" label="Vorheriger Treffer" icon={ChevronUp} variant="ghost" disabled={!matches.length} onClick={() => stepMatch(-1)} />
          <IconButton type="button" label="Nächster Treffer" icon={ChevronDown} variant="ghost" disabled={!matches.length} onClick={() => stepMatch(1)} />
          <CloseButton label="Suche schließen" onClick={closeSearch} />
        </div>
      ) : null}

      {status === "error" ? (
        <div className="grid min-h-[37rem] place-items-center px-6 text-center" role="alert">
          <div className="max-w-md">
            <AlertCircle className="mx-auto text-core-danger" size={28} aria-hidden="true" />
            <p className="mt-3 font-semibold text-core-text">{errorMessage}</p>
            <p className="mt-1 core-body text-core-muted">Du kannst die extrahierte Textquelle weiterhin für Karten verwenden.</p>
          </div>
        </div>
      ) : (
        <div
          ref={setScrollElement}
          className="core-pdf-scroll min-h-[37rem]"
          onPointerUp={captureSelection}
          onKeyUp={captureSelection}
          tabIndex={0}
          aria-label="PDF-Dokument"
        >
          {status === "loading" ? (
            <div className="grid min-h-[37rem] place-items-center core-body font-medium text-core-muted">
              <span className="inline-flex items-center gap-2"><Loader2 className="animate-spin" size={18} aria-hidden="true" />PDF wird geladen.</span>
            </div>
          ) : (
            <div ref={viewerRef} className="core-pdf-pages">
              {pages.map((entry) => {
                const scale = pageScale(entry, containerWidth, zoom);
                if (pdfjs && entry.page) return <PdfPage key={entry.pageNumber} entry={entry as PdfPageEntry & { page: any }} pdfjs={pdfjs} scale={scale} matches={pageMatches.get(entry.pageNumber) ?? NO_MATCHES} reveal={currentMatchPage === entry.pageNumber ? reveal : 0} />;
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
