import { useEffect, useState } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/dist/csr/ArrowSquareOut";
import { BellIcon } from "@phosphor-icons/react/dist/csr/Bell";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { DatabaseIcon } from "@phosphor-icons/react/dist/csr/Database";
import { PencilSimpleIcon } from "@phosphor-icons/react/dist/csr/PencilSimple";
import { PlusCircleIcon } from "@phosphor-icons/react/dist/csr/PlusCircle";
import { TableIcon } from "@phosphor-icons/react/dist/csr/Table";
import { TrashIcon } from "@phosphor-icons/react/dist/csr/Trash";
import type { Icon } from "@phosphor-icons/react";
import type { ActivityEntry, ActivityKind } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const KIND_STYLES: Record<ActivityKind, { icon: Icon; chip: string }> = {
  insert: { icon: PlusCircleIcon, chip: "bg-success-soft text-success" },
  update: { icon: PencilSimpleIcon, chip: "bg-warning-soft text-warning-foreground" },
  delete: { icon: TrashIcon, chip: "bg-destructive-soft text-destructive" },
  schema: { icon: TableIcon, chip: "bg-secondary text-primary" },
  database: { icon: DatabaseIcon, chip: "bg-secondary text-primary" },
};

function formatTime(at: number): string {
  return new Date(at).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

interface NotificationBarProps {
  entries: ActivityEntry[];
  /** Opens the affected table for inspection; marks the entry read. */
  onInspect: (entry: ActivityEntry) => void;
  /** Marks every entry read when the log is expanded. */
  onMarkRead: () => void;
  onClear: () => void;
}

/**
 * Slim full-width activity bar pinned to the bottom edge. Shows the latest data change with
 * an arrival animation; expanding it overlays the workspace up to the tab strip with the full log.
 */
export function NotificationBar({
  entries,
  onInspect,
  onMarkRead,
  onClear,
}: NotificationBarProps) {
  const [expanded, setExpanded] = useState(false);
  const latest = entries[0] ?? null;
  const unread = entries.filter((entry) => !entry.read).length;
  const inspectable = (entry: ActivityEntry) =>
    Boolean(entry.table && entry.instanceId && entry.database);

  useEffect(() => {
    if (!expanded) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setExpanded(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  function toggleExpanded() {
    if (!expanded) onMarkRead();
    setExpanded(!expanded);
  }

  const LatestIcon = latest ? KIND_STYLES[latest.kind].icon : BellIcon;

  return (
    <>
      {expanded && (
        // Spans from below the tab strip (h-11) down to the top of the bar (h-9).
        <section
          id="activity-panel"
          aria-label="Activity log"
          className="activity-panel absolute inset-x-0 top-11 bottom-9 z-40 flex flex-col border-t border-border bg-background"
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-[30%] bg-primary text-primary-foreground [corner-shape:squircle]">
              <BellIcon size={15} weight="fill" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[13px] font-semibold text-primary">Activity log</h2>
              <p className="truncate text-[11px] font-normal text-muted-foreground">
                {entries.length === 0
                  ? "No changes recorded yet"
                  : `${entries.length} ${entries.length === 1 ? "change" : "changes"} recorded · saved across restarts`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClear}
              disabled={entries.length === 0}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-[11px] font-semibold text-muted-foreground transition-colors outline-none hover:border-destructive/30 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-default disabled:opacity-40"
            >
              <TrashIcon size={13} aria-hidden="true" />
              Clear log
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {entries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 px-5 py-10 text-center">
                <span className="grid size-10 place-items-center rounded-[30%] bg-muted text-muted-foreground [corner-shape:squircle]">
                  <BellIcon size={19} weight="light" aria-hidden="true" />
                </span>
                <p className="text-sm font-medium text-foreground">No activity yet</p>
                <p className="max-w-sm text-xs leading-relaxed font-normal text-muted-foreground">
                  Every INSERT, UPDATE, DELETE and schema change run in MeowQL is logged here
                  with its table, database and SQL.
                </p>
              </div>
            ) : (
              <ul className="mx-auto flex w-full max-w-[1100px] flex-col gap-2">
                {entries.map((entry) => {
                  const style = KIND_STYLES[entry.kind];
                  const EntryIcon = style.icon;
                  const canInspect = inspectable(entry);
                  const content = (
                    <>
                      <span
                        className={cn(
                          "grid size-8 shrink-0 place-items-center rounded-[30%] [corner-shape:squircle]",
                          style.chip,
                        )}
                      >
                        <EntryIcon size={15} weight="bold" aria-hidden="true" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[13px] font-medium text-foreground">
                            {entry.message}
                          </span>
                          <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[9.5px] font-bold tracking-wide text-muted-foreground uppercase">
                            {entry.action}
                          </span>
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 text-[11px] font-normal text-muted-foreground">
                          {entry.database && (
                            <span className="font-mono font-medium">{entry.database}</span>
                          )}
                          <span>{formatTime(entry.at)}</span>
                        </span>
                        <span
                          className="truncate font-mono text-[10.5px] text-muted-foreground/80"
                          title={entry.sql}
                        >
                          {entry.sql}
                        </span>
                      </span>
                      {canInspect && (
                        <span className="inline-flex shrink-0 items-center gap-1 self-center rounded-lg px-2 py-1 text-[11px] font-semibold text-primary opacity-70 transition-opacity group-hover:opacity-100">
                          Inspect
                          <ArrowRightIcon size={12} weight="bold" aria-hidden="true" />
                        </span>
                      )}
                    </>
                  );
                  return (
                    <li key={entry.id}>
                      {canInspect ? (
                        <button
                          type="button"
                          onClick={() => {
                            setExpanded(false);
                            onInspect(entry);
                          }}
                          className="group flex w-full cursor-pointer items-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-xs transition-colors outline-none hover:border-primary/30 hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring/30"
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="flex w-full items-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5">
                          {content}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}

      <footer
        aria-label="Data activity"
        className="relative z-50 flex h-9 shrink-0 items-center gap-2 border-t border-border bg-card px-3"
      >
        <span className="flex shrink-0 items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          <span className="relative flex size-2">
            {latest && (
              <span className="activity-pulse absolute inset-0 rounded-full bg-success/50" />
            )}
            <span
              className={cn(
                "relative size-2 rounded-full",
                latest ? "bg-success" : "bg-muted-foreground/40",
              )}
            />
          </span>
          Activity
        </span>
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />

        {latest ? (
          <button
            key={latest.id}
            type="button"
            onClick={() => inspectable(latest) && onInspect(latest)}
            disabled={!inspectable(latest)}
            title={inspectable(latest) ? `Open ${latest.table}` : latest.message}
            className="activity-ticker flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-default"
          >
            <LatestIcon
              size={14}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-muted-foreground"
            />
            <span className="truncate text-[12px] font-medium text-foreground">
              {latest.message}
            </span>
            {latest.database && (
              <span className="hidden shrink-0 font-mono text-[10.5px] text-muted-foreground sm:inline">
                {latest.database}
              </span>
            )}
            {inspectable(latest) && (
              <ArrowSquareOutIcon
                size={12}
                aria-hidden="true"
                className="shrink-0 text-muted-foreground"
              />
            )}
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate px-1.5 text-[12px] font-normal text-muted-foreground">
            Data changes show up here — run an INSERT, UPDATE or DELETE to see activity.
          </span>
        )}

        {unread > 0 && !expanded && (
          <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 font-mono text-[10px] font-bold text-primary-foreground">
            {unread} new
          </span>
        )}

        <button
          type="button"
          onClick={toggleExpanded}
          aria-expanded={expanded}
          aria-controls="activity-panel"
          aria-label={expanded ? "Collapse activity log" : "Expand activity log"}
          title={expanded ? "Collapse activity log" : "Expand activity log"}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground transition-colors outline-none hover:bg-primary/85 focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {entries.length > 0 && (
            <span className="font-mono text-[10.5px] opacity-80">{entries.length}</span>
          )}
          {expanded ? "Collapse" : "Expand"}
          {expanded ? (
            <CaretDownIcon size={12} weight="bold" aria-hidden="true" />
          ) : (
            <CaretUpIcon size={12} weight="bold" aria-hidden="true" />
          )}
        </button>
      </footer>
    </>
  );
}
