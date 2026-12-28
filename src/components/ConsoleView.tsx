import type { KeyboardEvent } from "react";
import { useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  PlayIcon,
  StopIcon,
  TrashIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { InstanceInfo, QueryResult, ResultSet } from "@/lib/types";

interface ConsoleViewProps {
  engineName: string;
  instance: InstanceInfo;
  /** Database this tab is connected to. */
  database: string;
  busy: string | null;
  sql: string;
  result: QueryResult | null;
  queryError: string | null;
  onSqlChange: (value: string) => void;
  onRun: () => void;
  onStart: () => void;
  onStop: () => void;
  onUninstall: () => void;
}

const STATUS_LABEL = {
  running: "Running",
  stopped: "Stopped",
  unhealthy: "Unhealthy",
} as const;

const STATUS_STYLES = {
  running: "bg-success-soft text-success",
  stopped: "bg-muted text-muted-foreground",
  unhealthy: "bg-destructive-soft text-destructive",
} as const;

export function ConsoleView({
  engineName,
  instance,
  database,
  busy,
  sql,
  result,
  queryError,
  onSqlChange,
  onRun,
  onStart,
  onStop,
  onUninstall,
}: ConsoleViewProps) {
  const { connection } = instance;
  // The instance URI points at its default database; swap in this tab's database.
  const uri = `${instance.uri.slice(0, instance.uri.lastIndexOf("/") + 1)}${database}`;
  const running = instance.status === "running";
  const working = busy !== null;
  const canRun = running && !working && sql.trim().length > 0;

  function handleEditorKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      if (canRun) onRun();
    }
  }

  return (
    <div className="flex flex-col gap-3.5">
      <header className="flex flex-wrap items-center justify-between gap-3 px-0.5 pb-1 pt-0.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-extralight tracking-tight text-primary">
            {engineName}{" "}
            <span className="text-lg font-light text-muted-foreground">{instance.version}</span>
          </h1>
          <Badge
            variant="secondary"
            className={cn(
              "h-6 gap-1.5 rounded-full px-2.5 text-[11px] font-semibold uppercase tracking-wider",
              STATUS_STYLES[instance.status],
            )}
          >
            <span className="size-1.5 rounded-[2px] bg-current" aria-hidden="true" />
            {STATUS_LABEL[instance.status]}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          {instance.status === "stopped" ? (
            <Button size="lg" onClick={onStart} disabled={working}>
              <PlayIcon size={13} weight="fill" aria-hidden="true" />
              {busy === "start" ? "Starting…" : "Start server"}
            </Button>
          ) : (
            <Button variant="secondary" size="lg" onClick={onStop} disabled={working}>
              <StopIcon size={12} weight="fill" aria-hidden="true" />
              {busy === "stop" ? "Stopping…" : "Stop server"}
            </Button>
          )}
          <Button variant="destructive" size="lg" onClick={onUninstall} disabled={working}>
            <TrashIcon size={15} aria-hidden="true" />
            {busy === "uninstall" ? "Uninstalling…" : "Uninstall"}
          </Button>
        </div>
      </header>

      {instance.status === "unhealthy" && (
        <div
          className="flex items-start gap-2.5 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning-foreground"
          role="status"
        >
          <WarningCircleIcon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            Server process is running but not accepting connections. Stop it, then start it again.
            {instance.health_detail ? `\n${instance.health_detail}` : ""}
          </span>
        </div>
      )}

      <Card size="sm">
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap gap-x-8 gap-y-2.5">
            <Field label="Host" value={connection.host} />
            <Field label="Port" value={String(connection.port)} />
            <Field label="Database" value={database} />
            <Field label="User" value={connection.username} />
          </div>
          <CopyUriButton uri={uri} />
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            SQL
          </CardTitle>
          <Button
            size="sm"
            className="h-9 px-3.5 text-[13px]"
            onClick={onRun}
            disabled={!canRun}
            aria-label="Run query"
          >
            <PlayIcon size={12} weight="fill" aria-hidden="true" />
            {busy === "query" ? "Running…" : "Run"}
            <kbd className="ml-1 rounded-md bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[10px] font-bold">
              Ctrl+Enter
            </kbd>
          </Button>
        </CardHeader>
        <CardContent>
          <Textarea
            className="min-h-32 resize-none rounded-2xl border-0 bg-muted px-4 py-3 font-mono text-[13px] font-bold leading-relaxed text-foreground shadow-xs focus-visible:ring-2 focus-visible:ring-ring/30 md:text-[13px]"
            value={sql}
            onChange={(event) => onSqlChange(event.target.value)}
            onKeyDown={handleEditorKeyDown}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            rows={5}
            aria-label="SQL query"
            placeholder="SELECT version();"
          />
        </CardContent>
      </Card>

      <Card className="gap-0 py-0">
        <CardHeader className="flex flex-row items-center justify-between gap-3 px-5 py-3.5">
          <CardTitle className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Results
          </CardTitle>
          {result && !queryError && (
            <span className="font-mono text-xs font-bold text-muted-foreground">{result.elapsed_ms} ms</span>
          )}
        </CardHeader>
        {queryError ? (
          <div className="bg-destructive-soft px-5 py-3.5" role="alert">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-destructive">
              Query failed
            </div>
            <pre className="font-mono text-[12.5px] font-bold leading-relaxed whitespace-pre-wrap break-words text-destructive-ink">
              {queryError}
            </pre>
          </div>
        ) : result ? (
          <Results result={result} />
        ) : (
          <div className="px-5 py-4 text-sm text-muted-foreground">No results</div>
        )}
      </Card>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </span>
      <span className="font-mono text-[13px] font-bold text-foreground">{value}</span>
    </div>
  );
}

function CopyUriButton({ uri }: { uri: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(uri);
      ok = true;
    } catch {
      // Fallback for webviews where the async clipboard API is unavailable.
      const area = document.createElement("textarea");
      area.value = uri;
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
      variant="ghost"
      size="sm"
      className="h-8 px-3 text-[13px]"
      onClick={() => void copy()}
      title="Copy connection URI"
    >
      {copied ? (
        <CheckIcon size={14} weight="bold" aria-hidden="true" />
      ) : (
        <CopyIcon size={14} aria-hidden="true" />
      )}
      {copied ? "Copied" : "Copy URI"}
    </Button>
  );
}

function Results({ result }: { result: QueryResult }) {
  if (result.results.length === 0) {
    return <div className="px-5 py-4 text-sm text-muted-foreground">Statement completed.</div>;
  }
  const multiple = result.results.length > 1;
  return (
    <>
      {result.results.map((set, index) => (
        <div key={index} className="pb-1 [&:not(:last-child)]:pb-3">
          {multiple && (
            <div className="px-5 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              {set.columns.length > 0 ? `Result ${index + 1}` : `Statement ${index + 1}`}
            </div>
          )}
          {set.columns.length > 0 ? (
            <ResultTable set={set} />
          ) : (
            <div className="flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground">
              <CheckIcon size={16} weight="bold" className="shrink-0 text-primary" aria-hidden="true" />
              <span>
                {set.row_count > 0
                  ? `${pluralize(set.row_count, "row")} affected`
                  : "Statement completed."}
              </span>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

function ResultTable({ set }: { set: ResultSet }) {
  return (
    <>
      <div className="max-h-[400px] overflow-auto">
        <Table className="font-mono text-[12.5px] font-bold">
          <TableHeader className="sticky top-0 z-10 bg-muted [&_tr]:border-0">
            <TableRow className="border-0 hover:bg-transparent">
              {set.columns.map((column, index) => (
                <TableHead
                  key={index}
                  scope="col"
                  className="h-9 px-5 text-xs font-semibold text-primary"
                >
                  {column}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {set.rows.length === 0 ? (
              <TableRow className="border-0 hover:bg-transparent">
                <TableCell
                  colSpan={set.columns.length}
                  className="px-5 py-4 text-center font-sans text-[13px] text-muted-foreground"
                >
                  No rows returned
                </TableCell>
              </TableRow>
            ) : (
              set.rows.map((row, rowIndex) => (
                <TableRow key={rowIndex} className="border-0 hover:bg-muted/40">
                  {row.map((value, cellIndex) => (
                    <TableCell
                      key={cellIndex}
                      className="max-w-[460px] px-5 py-2 align-top font-mono text-[12.5px] font-bold whitespace-pre-wrap break-words text-foreground"
                    >
                      {value === null ? (
                        <span className="font-sans text-[11px] italic text-muted-foreground">
                          NULL
                        </span>
                      ) : (
                        value
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <div className="px-5 pb-3.5 pt-1 font-mono text-xs font-bold text-muted-foreground">
        {pluralize(set.row_count, "row")}
      </div>
    </>
  );
}
