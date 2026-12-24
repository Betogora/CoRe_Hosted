import React from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from "lucide-react";
import type { Deck } from "#core/coreTypes.ts";
import { getVisibleDeckDepth } from "#core/deckHierarchy.ts";
import { sortStatisticsDeckRows, type StatisticsDeckRow, type StatisticsDeckSort } from "#core/statisticsModel.ts";
import { DeckAppearanceIcon } from "../ui/deckAppearance.tsx";

type SortField = StatisticsDeckSort["field"];

interface StatisticsDeckTableProps {
  rows: StatisticsDeckRow[];
  decks: Deck[];
  labelledBy: string;
  formatNumber: (value: number, maximumFractionDigits?: number) => string;
  formatDueDate: (value: string | null) => string;
  onOpenDeck: (deckId: string) => void;
}

export function NoSample() {
  return <><span aria-hidden="true">–</span><span className="sr-only">Keine Daten</span></>;
}

function visibleRows(rows: StatisticsDeckRow[], collapsed: ReadonlySet<string>) {
  const hidden = new Set<string>();
  return rows.filter((row) => {
    if (row.parentDeckId != null && (hidden.has(row.parentDeckId) || collapsed.has(row.parentDeckId))) {
      hidden.add(row.id);
      return false;
    }
    return true;
  });
}

export function StatisticsDeckTable({ rows, decks, labelledBy, formatNumber, formatDueDate, onOpenDeck }: StatisticsDeckTableProps) {
  const [sort, setSort] = React.useState<StatisticsDeckSort>({ field: "name", direction: "asc" });
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(new Set());
  const deckById = React.useMemo(() => new Map(decks.map((deck) => [deck.id, deck])), [decks]);
  const shown = React.useMemo(() => visibleRows(sortStatisticsDeckRows(rows, sort), collapsed), [rows, sort, collapsed]);
  const nested = rows.some((row) => row.hasChildren);

  const value = (text: string | null) => text ?? <NoSample />;
  const percent = (figure: number | null) => value(figure == null ? null : `${formatNumber(figure, 1)} %`);
  const columns: ReadonlyArray<{ field: SortField; label: string; cell: (row: StatisticsDeckRow) => React.ReactNode }> = [
    { field: "reviewCount", label: "Reviews", cell: (row) => formatNumber(row.reviewCount) },
    { field: "successPercent", label: "Erfolg", cell: (row) => percent(row.successPercent) },
    { field: "againPercent", label: "Nochmal", cell: (row) => percent(row.againPercent) },
    { field: "trueRetentionPercent", label: "Erinnerung", cell: (row) => percent(row.trueRetentionPercent) },
    { field: "averageIntervalDays", label: "Ø Intervall", cell: (row) => value(row.averageIntervalDays == null ? null : `${formatNumber(row.averageIntervalDays, 1)} T.`) },
    { field: "nextDueAt", label: "Nächste Fälligkeit", cell: (row) => value(row.nextDueAt == null ? null : formatDueDate(row.nextDueAt)) },
  ];

  function changeSort(field: SortField) {
    setSort((current) => current.field === field
      ? { field, direction: current.direction === "asc" ? "desc" : "asc" }
      : { field, direction: field === "name" || field === "nextDueAt" ? "asc" : "desc" });
  }

  function toggle(deckId: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(deckId)) next.add(deckId);
      return next;
    });
  }

  function header(field: SortField, label: string) {
    const active = sort.field === field;
    const SortIcon = active && sort.direction === "desc" ? ArrowDown : ArrowUp;
    return (
      <th key={field} scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : "none"}>
        <button type="button" className="core-statistics-deck-sort core-table-header-control" onClick={() => changeSort(field)}>
          {label}
          <SortIcon size={14} aria-hidden="true" className={active ? undefined : "opacity-35"} />
        </button>
      </th>
    );
  }

  return (
    <div className="core-statistics-table-scroll" tabIndex={0} role="group" aria-labelledby={labelledBy}>
      <table className="core-statistics-table core-statistics-deck-table" aria-labelledby={labelledBy}>
        <thead><tr>{header("name", "Stapel")}{columns.map(({ field, label }) => header(field, label))}</tr></thead>
        <tbody>
          {shown.map((row) => {
            const deck = deckById.get(row.id);
            const open = !collapsed.has(row.id);
            const Chevron = open ? ChevronDown : ChevronRight;
            return (
              <tr key={row.id} data-parent={row.hasChildren || undefined}>
                <th scope="row">
                  <div className="core-statistics-deck-name" style={{ "--deck-depth": getVisibleDeckDepth(row.depth) } as React.CSSProperties}>
                    {row.hasChildren ? (
                      <button type="button" className="core-statistics-deck-toggle" aria-expanded={open} aria-label={`Unterstapel von ${row.path} ${open ? "ausblenden" : "anzeigen"}`} onClick={() => toggle(row.id)}>
                        <Chevron size={16} aria-hidden="true" />
                      </button>
                    ) : nested ? <span className="core-statistics-deck-toggle" aria-hidden="true" /> : null}
                    <button type="button" className="core-statistics-deck-link" aria-label={`Stapelinhalte öffnen: ${row.name}`} title={row.name} onClick={() => onOpenDeck(row.id)}>
                      {deck ? <DeckAppearanceIcon deck={deck} className="size-5 shrink-0" iconSize={16} /> : null}
                      <span>{row.name}</span>
                    </button>
                  </div>
                </th>
                {columns.map(({ field, cell }) => <td key={field}>{cell(row)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
