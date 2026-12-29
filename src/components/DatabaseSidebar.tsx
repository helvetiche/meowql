import { useEffect, useRef, useState } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowCounterClockwise";
import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy";
import { DatabaseIcon } from "@phosphor-icons/react/dist/csr/Database";
import { EyeIcon } from "@phosphor-icons/react/dist/csr/Eye";
import { FunnelSimpleIcon } from "@phosphor-icons/react/dist/csr/FunnelSimple";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { StopIcon } from "@phosphor-icons/react/dist/csr/Stop";
import { TableIcon } from "@phosphor-icons/react/dist/csr/Table";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import type { Icon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import {
  LIST_TABLES_SQL,
  TABLE_COUNT_CAP,
  buildTableCountsSql,
  parseTableCounts,
  parseTables,
  previewTableSql,
  type TableRef,
} from "@/lib/sql";
import { formatNumber, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { InstanceInfo } from "@/lib/types";

type TableTypeFilter = "all" | "table" | "view";

/** Tables rendered per sidebar page so large schemas keep a small DOM footprint. */
const TABLE_PAGE_SIZE = 20;

const TYPE_OPTIONS: { value: TableTypeFilter; label: string; icon: Icon }[] = [
  { value: "all", label: "All", icon: SquaresFourIcon },
  { value: "table", label: "Tables", icon: TableIcon },
  { value: "view", label: "Views", icon: EyeIcon },
];

interface DatabaseSidebarProps {
  engineName: string;
  accent: string;
  instance: InstanceInfo;
  database: string;
  sql: string;
  busy: string | null;
  /** Hidden tabs keep their state but skip schema refreshes until they become active again. */
  active: boolean;
  /** Bumped when data/schema changes; re-reads the table list and row counts. */
  refreshKey: unknown;
  onPreviewTable: (schema: string, table: string) => void;
  onLoadSample: () => void;
  onStart: () => void;
  onRestart: () => void;
  onStop: () => void;
}

/**
 * Edge-to-edge left rail: database identity on top, search and tables/views in the middle,
 * copy-credentials and server actions pinned to the bottom.
 */
export function DatabaseSidebar({
  engineName,
  accent,
  instance,
  database,
  sql,
  busy,
  active,
  refreshKey,
  onPreviewTable,
  onLoadSample,
  onStart,
  onRestart,
  onStop,
}: DatabaseSidebarProps) {
  const { connection } = instance;
  const running = instance.status === "running";
  const working = busy !== null;
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<TableTypeFilter>("all");
  const [schemaFilter, setSchemaFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(0);
  const filterRef = useRef<HTMLDivElement>(null);
  const [tables, setTables] = useState<TableRef[] | null>(null);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const lastRefreshKey = useRef<string | null>(null);

  useEffect(() => {
    if (!running) {
      lastRefreshKey.current = null;
      setTables(null);
      setTablesError(null);
      setRefreshing(false);
      return;
    }
    // Hidden tabs keep their last table list without re-querying when another tab changes data.
    if (!active) return;
    const refreshKeyId = `${instance.id}:${database}:${refreshKey}:${retry}`;
    if (lastRefreshKey.current === refreshKeyId) return;
    lastRefreshKey.current = refreshKeyId;
    let cancelled = false;
    let completed = false;
    setTablesError(null);
    setRefreshing(true);
    void (async () => {
      try {
        const result = await api.query(instance.id, LIST_TABLES_SQL, database);
        if (cancelled) return;
        const parsed = parseTables(result);
        setTables((previous) => {
          const known = new Map(
            (previous ?? []).map((table) => [
              `${table.schema}.${table.name}`,
              table.rowCount,
            ]),
          );
          return parsed.map((table) => ({
            ...table,
            rowCount: known.get(`${table.schema}.${table.name}`) ?? null,
          }));
        });
        // Views are computed on read, so only stored tables get a bounded count.
        const countable = parsed.filter((table) => !table.isView);
        if (countable.length === 0) return;
        try {
          const countsResult = await api.query(
            instance.id,
            buildTableCountsSql(countable),
            database,
          );
          if (cancelled) return;
          const counts = parseTableCounts(countsResult);
          const byKey = new Map(
            countable.map((table, index) => [
              `${table.schema}.${table.name}`,
              counts.get(index) ?? null,
            ]),
          );
          setTables((previous) =>
            (previous ?? []).map((table) => {
              const count = byKey.get(`${table.schema}.${table.name}`);
              return count === undefined ? table : { ...table, rowCount: count };
            }),
          );
        } catch {
          // Row counts are decoration; keep listing tables even if counting fails.
        }
      } catch (err) {
        if (!cancelled) {
          setTables(null);
          setTablesError(errorMessage(err));
        }
      } finally {
        if (!cancelled) {
          completed = true;
          setRefreshing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      // An interrupted load must run again the next time this tab becomes visible.
      if (!completed) lastRefreshKey.current = null;
    };
  }, [active, instance.id, database, running, refreshKey, retry]);

  useEffect(() => {
    if (!filterOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (!filterRef.current?.contains(event.target as Node)) setFilterOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setFilterOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filterOpen]);

  const allTables = tables ?? [];
  const schemas = [...new Set(allTables.map((table) => table.schema))].sort((a, b) =>
    a === "public" ? -1 : b === "public" ? 1 : a.localeCompare(b),
  );
  const activeSchema =
    schemaFilter === "all" || schemas.includes(schemaFilter) ? schemaFilter : "all";
  const needle = search.trim().toLowerCase();
  const shownTables = allTables.filter((table) => {
    if (typeFilter === "view" && !table.isView) return false;
    if (typeFilter === "table" && table.isView) return false;
    if (activeSchema !== "all" && table.schema !== activeSchema) return false;
    if (!needle) return true;
    return (
      table.name.toLowerCase().includes(needle) || table.schema.toLowerCase().includes(needle)
    );
  });
  useEffect(() => {
    setPage(0);
  }, [needle, typeFilter, activeSchema]);
  const pageCount = Math.max(1, Math.ceil(shownTables.length / TABLE_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageTables = shownTables.slice(
    currentPage * TABLE_PAGE_SIZE,
    (currentPage + 1) * TABLE_PAGE_SIZE,
  );
  const loading = running && tables === null && tablesError === null;
  const activeFilters =
    (typeFilter !== "all" ? 1 : 0) + (activeSchema !== "all" ? 1 : 0);
  const filtered = needle.length > 0 || activeFilters > 0;
  const typeCount = (value: TableTypeFilter) => {
    if (value === "all") return allTables.length;
    const views = allTables.filter((table) => table.isView).length;
    return value === "view" ? views : allTables.length - views;
  };

  const credentials = [
    `Host: ${connection.host}`,
    `Port: ${connection.port}`,
    `Database: ${database}`,
    `User: ${connection.username}`,
    `Password: ${connection.password}`,
  ].join("\n");

  return (
    <aside
      aria-label={`${database} database`}
      className="flex w-64 shrink-0 flex-col overflow-hidden bg-card shadow-[inset_-6px_0_8px_-6px_rgba(19,35,61,0.3)]"
    >
      <div className="shrink-0 px-3 pt-3 pb-3">
        <div className="flex items-center gap-2.5">
          <span
            className="grid size-9 shrink-0 place-items-center rounded-[30%] text-white shadow-xs [corner-shape:squircle]"
            style={{ backgroundColor: accent }}
          >
            <DatabaseIcon size={18} weight="light" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h1
              className="truncate font-mono text-[14px] leading-tight font-bold tracking-tight text-primary uppercase"
              title={database}
            >
              {database}
            </h1>
            <p className="truncate font-mono text-[10.5px] leading-none font-medium text-muted-foreground">
              {engineName}{" "}
              <span className="font-bold text-foreground/80">v{instance.version}</span>
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 px-3 pt-2 pb-2">
        <div className="group relative min-w-0 flex-1">
          <MagnifyingGlassIcon
            size={16}
            weight="bold"
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground transition-colors duration-200 group-focus-within:text-primary"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search tables…"
            aria-label="Search tables"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="h-10 w-full rounded-xl border border-border bg-background pr-8 pl-10 text-sm font-medium text-foreground shadow-xs outline-none transition-all duration-200 placeholder:text-muted-foreground focus:-translate-y-px focus:border-ring focus:shadow-md focus:ring-2 focus:ring-ring/25 [&::-webkit-search-cancel-button]:hidden"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 origin-left scale-x-0 rounded-full bg-primary transition-transform duration-300 ease-out group-focus-within:scale-x-100"
          />
          {search.length > 0 && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch("")}
              className="absolute top-1/2 right-2.5 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground"
            >
              <XIcon size={11} weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>

        <div ref={filterRef} className="relative">
          <button
            type="button"
            onClick={() => setFilterOpen((open) => !open)}
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            aria-label={
              activeFilters > 0 ? `Filter tables (${activeFilters} active)` : "Filter tables"
            }
            title="Filter tables"
            className={cn(
              "relative grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-card text-muted-foreground shadow-xs outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25",
              (filterOpen || activeFilters > 0) && "text-primary",
              filterOpen && "border-ring ring-2 ring-ring/25",
            )}
          >
            <FunnelSimpleIcon size={16} weight="bold" aria-hidden="true" />
            {activeFilters > 0 && (
              <span className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-primary font-mono text-[9px] font-bold text-primary-foreground">
                {activeFilters}
              </span>
            )}
          </button>

          {filterOpen && (
            <div
              role="dialog"
              aria-label="Filter tables"
              data-state="open"
              className="filter-panel absolute top-[calc(100%+6px)] right-0 z-30 w-56 rounded-2xl border border-border bg-popover p-2 shadow-xl"
            >
              <p
                id="table-type-heading"
                className="px-2 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase"
              >
                Show
              </p>
              <div
                role="group"
                aria-labelledby="table-type-heading"
                className="flex flex-col gap-0.5"
              >
                {TYPE_OPTIONS.map((option) => {
                  const selected = typeFilter === option.value;
                  const OptionIcon = option.icon;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setTypeFilter(option.value)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-secondary",
                        selected && "bg-secondary",
                      )}
                    >
                      <OptionIcon
                        size={14}
                        weight="bold"
                        aria-hidden="true"
                        className="shrink-0 text-muted-foreground"
                      />
                      <span className="flex-1 truncate">{option.label}</span>
                      <span className="font-mono text-[10.5px] font-bold text-muted-foreground">
                        {typeCount(option.value)}
                      </span>
                      {selected && <CheckIcon size={12} weight="bold" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              {schemas.length > 1 && (
                <>
                  <div className="my-1.5 h-px bg-border" />
                  <p
                    id="table-schema-heading"
                    className="px-2 pt-0.5 pb-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase"
                  >
                    Schema
                  </p>
                  <div
                    role="group"
                    aria-labelledby="table-schema-heading"
                    className="flex max-h-40 flex-col gap-0.5 overflow-y-auto"
                  >
                    {["all", ...schemas].map((schema) => {
                      const selected = activeSchema === schema;
                      return (
                        <button
                          key={schema}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSchemaFilter(schema)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-[11.5px] font-medium text-foreground transition-colors hover:bg-secondary",
                            selected && "bg-secondary",
                          )}
                        >
                          <span className="flex-1 truncate">
                            {schema === "all" ? "All schemas" : schema}
                          </span>
                          <span className="font-mono text-[10.5px] font-bold text-muted-foreground">
                            {schema === "all"
                              ? allTables.length
                              : allTables.filter((table) => table.schema === schema).length}
                          </span>
                          {selected && <CheckIcon size={12} weight="bold" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border px-2 pt-2 pb-0.5 text-[11px] font-medium text-muted-foreground">
                <span>
                  Showing{" "}
                  <span className="font-mono font-bold text-foreground">
                    {shownTables.length}
                  </span>{" "}
                  of{" "}
                  <span className="font-mono font-bold text-foreground">
                    {allTables.length}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTypeFilter("all");
                    setSchemaFilter("all");
                  }}
                  disabled={activeFilters === 0}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ArrowCounterClockwiseIcon size={12} weight="bold" aria-hidden="true" />
                  Reset
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <section className="flex flex-col gap-1">
          <header className="flex h-8 items-center justify-between gap-1 pr-0.5 pl-2">
            <h2 className="text-[10.5px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
              Tables
            </h2>
            <div className="flex items-center gap-1">
              {running && tables !== null && (
                <span className="font-mono text-[10.5px] font-bold text-muted-foreground/60">
                  {shownTables.length}
                </span>
              )}
              {running && (
                <button
                  type="button"
                  onClick={() => setRetry((value) => value + 1)}
                  aria-label="Refresh tables"
                  title="Refresh tables and row counts"
                  className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground/70 transition-colors outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/25"
                >
                  <ArrowClockwiseIcon
                    size={12}
                    weight="bold"
                    aria-hidden="true"
                    className={refreshing ? "animate-spin" : undefined}
                  />
                </button>
              )}
            </div>
          </header>

          {!running ? (
            <p className="px-2 py-1.5 text-xs leading-relaxed font-normal text-muted-foreground">
              Start the server to browse tables.
            </p>
          ) : tablesError ? (
            <div className="flex flex-col items-start gap-1.5 px-2 py-1.5">
              <p
                className="text-xs leading-relaxed font-normal text-muted-foreground"
                title={tablesError}
              >
                Couldn’t load tables.
              </p>
              <button
                type="button"
                onClick={() => setRetry((value) => value + 1)}
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                <ArrowClockwiseIcon size={12} weight="bold" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="flex flex-col gap-1.5 px-2 py-1.5" aria-hidden="true">
              {[0, 1, 2, 3].map((bar) => (
                <div key={bar} className="skeleton-shimmer h-7 rounded-xl" />
              ))}
            </div>
          ) : shownTables.length === 0 ? (
            <div className="flex flex-col items-start gap-1.5 px-2 py-1.5">
              <p className="text-xs leading-relaxed font-normal text-muted-foreground">
                {filtered
                  ? "No tables match your search."
                  : "No tables yet. Load the sales sample to get started."}
              </p>
              {!filtered && (
                <button
                  type="button"
                  disabled={working}
                  onClick={onLoadSample}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <SparkleIcon size={12} weight="fill" aria-hidden="true" />
                  Load sales sample
                </button>
              )}
            </div>
          ) : (
            <>
              <ul className="flex flex-col gap-0.5">
                {pageTables.map((table) => {
                  const active = sql.trim() === previewTableSql(table.schema, table.name);
                  const TableKindIcon = table.isView ? EyeIcon : TableIcon;
                  return (
                    <li key={`${table.schema}.${table.name}`}>
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => onPreviewTable(table.schema, table.name)}
                        title={`Preview ${table.schema}.${table.name}`}
                        className={cn(
                          "flex w-full cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-secondary/60 disabled:cursor-not-allowed disabled:opacity-50",
                          active && "bg-secondary text-primary disabled:opacity-100",
                        )}
                      >
                        <TableKindIcon
                          size={14}
                          aria-hidden="true"
                          className={cn(
                            "shrink-0",
                            active ? "text-primary" : "text-muted-foreground",
                          )}
                        />
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate font-mono text-[12px]",
                            active ? "font-bold" : "font-medium",
                          )}
                        >
                          {table.name}
                        </span>
                        {table.schema !== "public" && (
                          <span
                            className="shrink-0 font-mono text-[10px] font-medium text-muted-foreground"
                            title={`Schema: ${table.schema}`}
                          >
                            {table.schema}
                          </span>
                        )}
                        {table.rowCount !== null && (
                          <span
                            className="inline-flex shrink-0 items-center gap-1"
                            title={
                              table.rowCount > TABLE_COUNT_CAP
                                ? `More than ${formatNumber(TABLE_COUNT_CAP)} rows`
                                : pluralize(table.rowCount, "row")
                            }
                          >
                            <span
                              className="size-1.5 rounded-full bg-[#9c5d63]"
                              aria-hidden="true"
                            />
                            <span className="font-mono text-[10px] font-bold text-muted-foreground/70 tabular-nums">
                              {table.rowCount > TABLE_COUNT_CAP
                                ? `${formatNumber(TABLE_COUNT_CAP, true)}+`
                                : formatNumber(table.rowCount)}
                            </span>
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {pageCount > 1 && (
                <div className="mt-1 flex items-center justify-between gap-1 px-1.5 py-1 text-[10.5px] font-medium text-muted-foreground">
                  <span className="font-mono tabular-nums">
                    {currentPage * TABLE_PAGE_SIZE + 1}–
                    {Math.min((currentPage + 1) * TABLE_PAGE_SIZE, shownTables.length)}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous table page"
                      disabled={currentPage === 0}
                      onClick={() => setPage(currentPage - 1)}
                      className="grid size-6 cursor-pointer place-items-center rounded-md transition-colors hover:bg-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <CaretLeftIcon size={11} weight="bold" aria-hidden="true" />
                    </button>
                    <span className="min-w-10 text-center font-mono text-[10px] font-bold tabular-nums">
                      {currentPage + 1} / {pageCount}
                    </span>
                    <button
                      type="button"
                      aria-label="Next table page"
                      disabled={currentPage >= pageCount - 1}
                      onClick={() => setPage(currentPage + 1)}
                      className="grid size-6 cursor-pointer place-items-center rounded-md transition-colors hover:bg-secondary hover:text-foreground disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <CaretRightIcon size={11} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <div className="flex shrink-0 flex-col gap-1.5 p-2.5">
        <CopyCredentialsButton credentials={credentials} />
        <div className="flex items-center gap-1.5">
          {instance.status === "stopped" ? (
            <Button
              size="sm"
              className="h-8 flex-1 rounded-lg bg-[#4c7a5c] px-2 text-xs text-white hover:bg-[#426b50]"
              onClick={onStart}
              disabled={working}
            >
              <PlayIcon size={11} weight="fill" aria-hidden="true" />
              {busy === "start" ? "Starting…" : "Start server"}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                className="h-8 flex-1 rounded-lg bg-[#85642f] px-2 text-xs text-white hover:bg-[#755726]"
                onClick={onRestart}
                disabled={working}
              >
                <ArrowClockwiseIcon
                  size={12}
                  weight="bold"
                  aria-hidden="true"
                  className={busy === "restart" ? "animate-spin" : undefined}
                />
                Restart
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="h-8 flex-1 rounded-lg bg-[#9c5d63] px-2 text-xs text-white hover:bg-[#8a5157]"
                onClick={onStop}
                disabled={working}
              >
                <StopIcon
                  size={11}
                  weight="fill"
                  aria-hidden="true"
                  className={busy === "stop" ? "animate-pulse" : undefined}
                />
                Stop
              </Button>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function CopyCredentialsButton({ credentials }: { credentials: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(credentials);
      ok = true;
    } catch {
      // Fallback for webviews where the async clipboard API is unavailable.
      const area = document.createElement("textarea");
      area.value = credentials;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      document.body.removeChild(area);
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      className={cn(
        "h-8 w-full rounded-lg text-xs",
        copied
          ? "bg-[#4c7a5c] text-white hover:bg-[#4c7a5c]"
          : "bg-[#4a6588] text-white hover:bg-[#405a7a]",
      )}
      onClick={() => void copy()}
      title="Copy host, port, database, user and password"
    >
      {copied ? (
        <CheckIcon size={13} weight="bold" aria-hidden="true" />
      ) : (
        <CopyIcon size={13} aria-hidden="true" />
      )}
      {copied ? "Copied" : "Copy Credentials"}
    </Button>
  );
}
