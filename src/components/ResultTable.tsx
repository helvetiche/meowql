import { memo, useEffect, useMemo, useState } from "react";
import { ArrowDownIcon } from "@phosphor-icons/react/dist/csr/ArrowDown";
import { ArrowUpIcon } from "@phosphor-icons/react/dist/csr/ArrowUp";
import { ArrowsDownUpIcon } from "@phosphor-icons/react/dist/csr/ArrowsDownUp";
import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { analyzeColumns, type ColumnMeta } from "@/lib/resultData";
import { cn } from "@/lib/utils";
import type { ResultSet } from "@/lib/types";

const STATUS_PILLS: Record<string, string> = {
  paid: "bg-success-soft text-success",
  pending: "bg-warning-soft text-warning-foreground",
  refunded: "bg-destructive-soft text-destructive",
  active: "bg-success-soft text-success",
  inactive: "bg-muted text-muted-foreground",
  completed: "bg-success-soft text-success",
  failed: "bg-destructive-soft text-destructive",
  cancelled: "bg-destructive-soft text-destructive",
};

type SortDirection = "asc" | "desc";

interface SortState {
  index: number;
  direction: SortDirection;
}

/** Rows rendered per page so huge result sets keep a small, fixed DOM footprint. */
const PAGE_SIZE = 20;

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function compareKeys(left: string | number, right: string | number, kind: ColumnMeta["kind"]): number {
  if (kind === "number") return (left as number) - (right as number);
  return COLLATOR.compare(left as string, right as string);
}

/** Scrollable data grid with sticky headers, a sticky row index and click-to-sort columns. */
export const ResultTable = memo(function ResultTable({ set }: { set: ResultSet }) {
  const columns = useMemo(() => analyzeColumns(set), [set]);
  const viewColumns = useMemo(
    () =>
      columns.map((column) => ({
        ...column,
        isStatus: /status|state/i.test(column.name),
      })),
    [columns],
  );
  const [sort, setSort] = useState<SortState | null>(null);
  const [page, setPage] = useState(0);

  const rows = useMemo(() => {
    if (!sort) return set.rows.map((row, original) => ({ row, original }));
    const kind = columns[sort.index]?.kind ?? "text";
    const sign = sort.direction === "asc" ? 1 : -1;
    // Convert and collate keys once per row instead of on every comparison.
    const keyed = set.rows.map((row, original) => {
      const raw = row[sort.index] ?? null;
      const key = raw === null ? null : kind === "number" ? Number(raw) : raw;
      return { row, original, key };
    });
    keyed.sort((a, b) => {
      if (a.key === null || b.key === null) {
        if (a.key === b.key) return a.original - b.original;
        return a.key === null ? 1 : -1; // nulls always last
      }
      return compareKeys(a.key, b.key, kind) * sign || a.original - b.original;
    });
    return keyed;
  }, [set, columns, sort]);

  useEffect(() => {
    setPage(0);
  }, [set, sort]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  function toggleSort(index: number) {
    setSort((current) =>
      current?.index === index
        ? { index, direction: current.direction === "asc" ? "desc" : "asc" }
        : { index, direction: "asc" },
    );
  }

  return (
    <table className="w-full border-separate border-spacing-0 text-left font-mono text-[12.5px]">
      <thead>
        <tr>
          <th
            scope="col"
            className="sticky top-0 left-0 z-30 w-10 border-r border-b border-border bg-muted px-3 text-right text-[10px] font-semibold tracking-wide text-muted-foreground/70"
          >
            #
          </th>
          {columns.map((column) => {
            const active = sort?.index === column.index;
            return (
              <th
                key={column.index}
                scope="col"
                aria-sort={
                  active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"
                }
                className="sticky top-0 z-20 border-r border-b border-border bg-muted p-0 last:border-r-0"
              >
                <button
                  type="button"
                  onClick={() => toggleSort(column.index)}
                  title={`Sort by ${column.name}`}
                  className={cn(
                    "group flex h-9 w-full cursor-pointer items-center gap-1.5 px-3 text-xs font-semibold tracking-wide whitespace-nowrap transition-colors outline-none hover:text-primary focus-visible:bg-secondary",
                    column.kind === "number" ? "justify-end text-right" : "text-left",
                    active ? "text-primary" : "text-primary/85",
                  )}
                >
                  <span className="truncate">{column.name}</span>
                  {active ? (
                    sort.direction === "asc" ? (
                      <ArrowUpIcon
                        size={11}
                        weight="bold"
                        className="shrink-0 text-primary"
                        aria-hidden="true"
                      />
                    ) : (
                      <ArrowDownIcon
                        size={11}
                        weight="bold"
                        className="shrink-0 text-primary"
                        aria-hidden="true"
                      />
                    )
                  ) : (
                    <ArrowsDownUpIcon
                      size={11}
                      weight="bold"
                      className="shrink-0 text-muted-foreground/50 opacity-0 transition-opacity group-hover:opacity-100"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td
              colSpan={columns.length + 1}
              className="border-b border-border px-4 py-8 text-center font-sans text-[13px] font-normal text-muted-foreground"
            >
              No rows returned
            </td>
          </tr>
        ) : (
          pageRows.map(({ row, original }, rowIndex) => (
            <tr key={original} className="group/row [&:last-child>td]:border-b-0">
              <td className="sticky left-0 z-10 border-r border-b border-border bg-card px-3 py-2 text-right align-middle font-mono text-[10.5px] font-medium text-muted-foreground/60 tabular-nums transition-colors group-hover/row:bg-[#f3eee3]">
                {currentPage * PAGE_SIZE + rowIndex + 1}
              </td>
              {viewColumns.map((column) => {
                const raw = row[column.index] ?? null;
                const value =
                  raw === null
                    ? null
                    : column.kind === "boolean"
                      ? raw.toLowerCase() === "t" || raw.toLowerCase() === "true"
                        ? "true"
                        : "false"
                      : raw;
                const pill =
                  value !== null && column.isStatus
                    ? STATUS_PILLS[value.toLowerCase()]
                    : undefined;
                return (
                  <td
                    key={column.index}
                    title={!pill && value !== null ? value : undefined}
                    className={cn(
                      "border-r border-b border-border px-3 py-2 align-middle text-[12.5px] font-medium whitespace-nowrap text-foreground transition-colors group-hover/row:bg-muted/40 last:border-r-0",
                      column.kind === "number"
                        ? "text-right tabular-nums"
                        : "max-w-[280px] truncate",
                    )}
                  >
                    {value === null ? (
                      <span className="font-sans text-[10.5px] font-normal text-muted-foreground/70 italic">
                        NULL
                      </span>
                    ) : pill ? (
                      <span
                        className={cn(
                          "inline-flex items-center rounded-full px-2 py-0.5 font-sans text-[10px] font-semibold tracking-wider uppercase",
                          pill,
                        )}
                      >
                        {value}
                      </span>
                    ) : (
                      value
                    )}
                  </td>
                );
              })}
            </tr>
          ))
        )}
      </tbody>
      {rows.length > 0 && (
        <tfoot>
          <tr>
            <td
              colSpan={columns.length + 1}
              className="sticky bottom-0 z-20 border-t border-border bg-card px-3 py-2 font-sans text-[11px] font-medium text-muted-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span>
                  Showing{" "}
                  <span className="font-mono font-bold text-foreground tabular-nums">
                    {currentPage * PAGE_SIZE + 1}–
                    {Math.min((currentPage + 1) * PAGE_SIZE, rows.length)}
                  </span>{" "}
                  of{" "}
                  <span className="font-mono font-bold text-foreground tabular-nums">
                    {rows.length}
                  </span>
                </span>
                {pageCount > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={currentPage === 0}
                      onClick={() => setPage(currentPage - 1)}
                      className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <CaretLeftIcon size={11} weight="bold" aria-hidden="true" />
                    </button>
                    <span className="min-w-12 text-center font-mono text-[10.5px] font-bold tabular-nums">
                      {currentPage + 1} / {pageCount}
                    </span>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={currentPage >= pageCount - 1}
                      onClick={() => setPage(currentPage + 1)}
                      className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <CaretRightIcon size={11} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            </td>
          </tr>
        </tfoot>
      )}
    </table>
  );
});
