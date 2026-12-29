import { lazy, Suspense, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/csr/ArrowClockwise";
import { ChartBarIcon } from "@phosphor-icons/react/dist/csr/ChartBar";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { PlayIcon } from "@phosphor-icons/react/dist/csr/Play";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { TableIcon } from "@phosphor-icons/react/dist/csr/Table";
import { TerminalIcon } from "@phosphor-icons/react/dist/csr/Terminal";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { Button } from "@/components/ui/button";
import { DatabaseSidebar } from "@/components/DatabaseSidebar";
import { QueryFilter } from "@/components/QueryFilter";
import { ResultTable } from "@/components/ResultTable";
import { CARD_PALETTES, CATALOG } from "@/lib/catalog";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { InstanceInfo, QueryResult } from "@/lib/types";

interface ConsoleViewProps {
  engineName: string;
  instance: InstanceInfo;
  /** Database this tab is connected to. */
  database: string;
  /** False while this tab is hidden, so background tabs skip schema refreshes. */
  active: boolean;
  busy: string | null;
  sql: string;
  result: QueryResult | null;
  queryError: string | null;
  /** Bumped when data or schema changes, so the sidebar re-reads tables and counts. */
  schemaVersion: number;
  /** Optional app-level banner (e.g. lifecycle errors) shown above the workspace. */
  banner?: ReactNode;
  onSqlChange: (value: string) => void;
  onRun: () => void;
  onLoadSample: () => void;
  onPreviewTable: (schema: string, table: string) => void;
  /** Applies generated SQL (e.g. a filter) to the tab and runs it immediately. */
  onApplyQuery: (sql: string) => void;
  onStart: () => void;
  onRestart: () => void;
  onStop: () => void;
}

type ResultView = "table" | "chart";

// Charts and aggregation code only load when the user switches to the chart view.
const ResultChart = lazy(() =>
  import("@/components/ResultChart").then((module) => ({ default: module.ResultChart })),
);

export function ConsoleView({
  engineName,
  instance,
  database,
  active,
  busy,
  sql,
  result,
  queryError,
  schemaVersion,
  banner,
  onSqlChange,
  onRun,
  onLoadSample,
  onPreviewTable,
  onApplyQuery,
  onStart,
  onRestart,
  onStop,
}: ConsoleViewProps) {
  const running = instance.status === "running";
  const working = busy !== null;
  const canLoadSample = running && !working;
  const canRun = running && !working && sql.trim().length > 0;
  const engineEntry = CATALOG.find(
    (entry) => entry.name.toLowerCase() === engineName.toLowerCase(),
  );
  const accent = engineEntry ? CARD_PALETTES[engineEntry.family].ink : "var(--primary)";
  const [view, setView] = useState<ResultView>("table");
  const columnarSets =
    result && !queryError ? result.results.filter((set) => set.columns.length > 0) : [];

  function handleQueryKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (canRun) onRun();
    }
  }

  return (
    <div className="flex h-full min-h-0">
      <DatabaseSidebar
        engineName={engineName}
        accent={accent}
        instance={instance}
        database={database}
        sql={sql}
        busy={busy}
        active={active}
        refreshKey={schemaVersion}
        onPreviewTable={onPreviewTable}
        onLoadSample={onLoadSample}
        onStart={onStart}
        onRestart={onRestart}
        onStop={onStop}
      />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden">
        {(banner || instance.status === "unhealthy") && (
          <div className="flex shrink-0 flex-col gap-2.5 px-4 pt-3">
            {banner}
            {instance.status === "unhealthy" && (
              <div
                className="flex items-start gap-2.5 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning-foreground"
                role="status"
              >
                <WarningCircleIcon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 font-normal whitespace-pre-wrap break-words">
                  Server process is running but not accepting connections. Stop it, then start it
                  again.
                  {instance.health_detail ? `\n${instance.health_detail}` : ""}
                </span>
              </div>
            )}
          </div>
        )}

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
          <header className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2.5">
            <div className="group relative min-w-0 flex-1">
              <TerminalIcon
                size={15}
                weight="bold"
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground transition-colors duration-200 group-focus-within:text-primary"
              />
              <input
                type="text"
                value={sql}
                onChange={(event) => onSqlChange(event.target.value)}
                onKeyDown={handleQueryKeyDown}
                placeholder="Enter a query…"
                aria-label="SQL query"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                className="h-9 w-full rounded-xl border border-border bg-background pr-32 pl-9 font-mono text-[12px] font-medium text-foreground shadow-xs outline-none transition-all duration-200 placeholder:font-sans placeholder:text-[13px] placeholder:text-muted-foreground focus:-translate-y-px focus:border-ring focus:shadow-md focus:ring-2 focus:ring-ring/25"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 origin-left scale-x-0 rounded-full bg-primary transition-transform duration-300 ease-out group-focus-within:scale-x-100"
              />
              <div className="absolute top-1/2 right-1 z-50 flex -translate-y-1/2 items-center gap-1">
                <QueryFilter
                  instance={instance}
                  database={database}
                  sql={sql}
                  onApply={onApplyQuery}
                />
                <Button
                  type="button"
                  size="sm"
                  className="h-7 rounded-lg px-2.5 text-[11px]"
                  onClick={onRun}
                  disabled={!canRun}
                  aria-label="Run query"
                  title="Run query (Enter)"
                >
                  {busy === "query" ? (
                    <ArrowClockwiseIcon
                      size={12}
                      weight="bold"
                      className="animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <PlayIcon size={10} weight="fill" aria-hidden="true" />
                  )}
                  {busy === "query" ? "Running" : "Run"}
                </Button>
              </div>
            </div>
            {columnarSets.length > 0 && (
              <div
                role="group"
                aria-label="Result view"
                className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted p-0.5"
              >
                <ViewToggle
                  active={view === "table"}
                  icon={<TableIcon size={13} weight="bold" aria-hidden="true" />}
                  label="Table"
                  onClick={() => setView("table")}
                />
                <ViewToggle
                  active={view === "chart"}
                  icon={<ChartBarIcon size={13} weight="bold" aria-hidden="true" />}
                  label="Chart"
                  onClick={() => setView("chart")}
                />
              </div>
            )}
          </header>

          {queryError ? (
            <div className="min-h-0 flex-1 overflow-auto bg-destructive-soft px-4 py-3.5" role="alert">
              <div className="mb-1 text-[10.5px] font-semibold tracking-[0.08em] text-destructive uppercase">
                Query failed
              </div>
              <pre className="font-mono text-[12.5px] leading-relaxed font-semibold whitespace-pre-wrap break-words text-destructive-ink">
                {queryError}
              </pre>
            </div>
          ) : result ? (
            view === "chart" && columnarSets.length > 0 ? (
              <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
                <Suspense
                  fallback={
                    <div className="grid min-h-48 place-items-center text-xs font-medium text-muted-foreground">
                      Loading chart…
                    </div>
                  }
                >
                  <ResultChart sets={columnarSets} />
                </Suspense>
              </div>
            ) : (
              <ResultBody result={result} />
            )
          ) : (
            <EmptyResults canLoadSample={canLoadSample} onLoadSample={onLoadSample} />
          )}
        </section>
      </div>
    </div>
  );
}

function ViewToggle({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/25",
        active
          ? "bg-card text-primary shadow-xs"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function ResultBody({ result }: { result: QueryResult }) {
  if (result.results.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-8 text-sm font-normal text-muted-foreground">
        Statement completed.
      </div>
    );
  }
  const multiple = result.results.length > 1;
  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
      {result.results.map((set, index) => (
        <section key={index}>
          {multiple && (
            <div className="sticky left-0 w-fit px-4 pt-3 pb-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              {set.columns.length > 0 ? `Result ${index + 1}` : `Statement ${index + 1}`}
            </div>
          )}
          {set.truncated && (
            <div
              className="flex items-start gap-2 bg-warning-soft px-4 py-2 text-[11.5px] font-medium text-warning-foreground"
              role="status"
            >
              <WarningCircleIcon size={14} weight="bold" className="mt-0.5 shrink-0" aria-hidden="true" />
              Showing the first {pluralize(set.rows.length, "row")} — results are capped at 5,000
              rows / 8 MB. Add a LIMIT clause to narrow the query.
            </div>
          )}
          {set.columns.length > 0 ? (
            <ResultTable set={set} />
          ) : (
            <div className="flex items-center gap-2 px-4 py-6 text-sm font-normal text-muted-foreground">
              <CheckCircleIcon
                size={16}
                weight="fill"
                className="shrink-0 text-success"
                aria-hidden="true"
              />
              <span>
                {set.row_count > 0
                  ? `${pluralize(set.row_count, "row")} affected`
                  : "Statement completed."}
              </span>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function EmptyResults({
  canLoadSample,
  onLoadSample,
}: {
  canLoadSample: boolean;
  onLoadSample: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-5 py-10 text-center">
      <span className="grid size-10 place-items-center rounded-[30%] bg-muted text-muted-foreground [corner-shape:squircle]">
        <TableIcon size={19} weight="light" aria-hidden="true" />
      </span>
      <p className="mt-1 text-sm font-medium text-foreground">No results yet</p>
      <p className="max-w-xs text-xs leading-relaxed font-normal text-muted-foreground">
        Pick a table in the sidebar to preview it, or load the sample sales table to explore 50
        mock orders, a data grid and charts.
      </p>
      <Button
        variant="secondary"
        size="sm"
        className="mt-2 h-8 rounded-lg px-3 text-xs"
        onClick={onLoadSample}
        disabled={!canLoadSample}
      >
        <SparkleIcon size={13} weight="fill" aria-hidden="true" />
        Load sales sample
      </Button>
    </div>
  );
}
