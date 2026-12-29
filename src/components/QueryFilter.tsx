import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightIcon } from "@phosphor-icons/react/dist/csr/ArrowRight";
import { FunnelSimpleIcon } from "@phosphor-icons/react/dist/csr/FunnelSimple";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { Button } from "@/components/ui/button";
import { api, errorMessage } from "@/lib/api";
import {
  compileFilter,
  detectTableRef,
  fieldKind,
  listColumnsSql,
  selectFromTableSql,
  type FieldKind,
} from "@/lib/sql";
import { cn } from "@/lib/utils";
import type { InstanceInfo, QueryResult } from "@/lib/types";

interface TableColumn {
  name: string;
  type: string;
}

interface TableWithColumns {
  schema: string;
  name: string;
  columns: TableColumn[];
}

interface FilterCondition {
  id: number;
  column: string;
  operator: string;
  value: string;
}

const OPERATORS: Record<FieldKind, { value: string; label: string }[]> = {
  number: [
    { value: "=", label: "=" },
    { value: "<>", label: "≠" },
    { value: ">", label: ">" },
    { value: "<", label: "<" },
    { value: ">=", label: "≥" },
    { value: "<=", label: "≤" },
  ],
  date: [
    { value: "=", label: "=" },
    { value: "<>", label: "≠" },
    { value: ">", label: ">" },
    { value: "<", label: "<" },
    { value: ">=", label: "≥" },
    { value: "<=", label: "≤" },
  ],
  boolean: [
    { value: "=", label: "is" },
    { value: "<>", label: "is not" },
  ],
  text: [
    { value: "=", label: "=" },
    { value: "<>", label: "≠" },
    { value: "contains", label: "contains" },
    { value: "startsWith", label: "starts with" },
  ],
};

function parseTables(result: QueryResult): TableWithColumns[] {
  const tables = new Map<string, TableWithColumns>();
  for (const row of result.results[0]?.rows ?? []) {
    const [schema, table, column, type] = row;
    if (!schema || !table || !column) continue;
    const key = `${schema}.${table}`;
    const entry = tables.get(key) ?? { schema, name: table, columns: [] };
    entry.columns.push({ name: column, type: type ?? "" });
    tables.set(key, entry);
  }
  return [...tables.values()];
}

/** Compact type label shown next to each column in the filter's column picker. */
function shortType(dataType: string): string {
  const type = dataType.toLowerCase();
  if (type.includes("bool")) return "bool";
  if (type.includes("timestamp")) return "timestamp";
  if (type.includes("date")) return "date";
  if (type.includes("time")) return "time";
  if (type.includes("int")) return "int";
  if (type.includes("numeric") || type.includes("decimal")) return "numeric";
  if (type.includes("double") || type.includes("real") || type.includes("float")) return "float";
  if (type.includes("json")) return "json";
  if (type.includes("uuid")) return "uuid";
  if (type.includes("char") || type.includes("text")) return "text";
  return type.split(" ")[0] ?? type;
}

const SELECT_CLASS =
  "h-8 cursor-pointer rounded-lg border border-border bg-background px-2 text-[11.5px] font-medium text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/25";
const INPUT_CLASS =
  "h-8 rounded-lg border border-border bg-background px-2 font-mono text-[11px] font-medium text-foreground outline-none placeholder:font-sans placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/25";

interface QueryFilterProps {
  instance: InstanceInfo;
  database: string;
  sql: string;
  /** Receives the filtered SELECT for the table referenced in the current query. */
  onApply: (sql: string) => void;
}

/**
 * Funnel button in the query bar: detects the table in the current query, reads its
 * columns and data types, and builds WHERE conditions from type-aware rows.
 */
export function QueryFilter({ instance, database, sql, onApply }: QueryFilterProps) {
  const running = instance.status === "running";
  const [open, setOpen] = useState(false);
  const [tables, setTables] = useState<TableWithColumns[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [conditions, setConditions] = useState<FilterCondition[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);

  const tableRef = useMemo(() => detectTableRef(sql), [sql]);
  const tableSchema = tableRef?.schema ?? "";
  const tableName = tableRef?.name ?? "";

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // A different table means a fresh set of filters.
  useEffect(() => {
    setConditions([]);
  }, [tableSchema, tableName]);

  useEffect(() => {
    if (!open || !running || !tableSchema || !tableName) return;
    let cancelled = false;
    setError(null);
    api
      .query(instance.id, listColumnsSql(tableSchema, tableName), database)
      .then((result) => {
        if (cancelled) return;
        const parsed = parseTables(result);
        setTables(parsed);
        const match = parsed.find(
          (table) => table.schema === tableSchema && table.name === tableName,
        );
        setConditions((current) => {
          if (current.length > 0) return current;
          if (!match || match.columns.length === 0) return current;
          return [
            {
              id: nextId.current++,
              column: match.columns[0].name,
              operator: "=",
              value: "",
            },
          ];
        });
      })
      .catch((err) => {
        if (!cancelled) {
          setTables(null);
          setError(errorMessage(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, running, instance.id, database, tableSchema, tableName, retry]);

  const columns = useMemo(() => {
    if (!tableRef || !tables) return null;
    const match = tables.find(
      (table) => table.schema === tableRef.schema && table.name === tableRef.name,
    );
    return match?.columns ?? null;
  }, [tables, tableRef]);

  const clauses = useMemo(() => {
    if (!columns) return [];
    return conditions.flatMap((condition) => {
      const column = columns.find((entry) => entry.name === condition.column);
      if (!column) return [];
      const clause = compileFilter(condition.column, column.type, condition.operator, condition.value);
      return clause ? [clause] : [];
    });
  }, [columns, conditions]);

  const loading = open && running && Boolean(tableRef) && columns === null && error === null;
  const hasIncomplete = conditions.length > 0 && clauses.length === 0;
  const canApply = Boolean(tableRef && columns && columns.length > 0) && !hasIncomplete;

  function updateCondition(id: number, patch: Partial<FilterCondition>) {
    setConditions((current) =>
      current.map((condition) => {
        if (condition.id !== id) return condition;
        if (patch.column !== undefined && patch.column !== condition.column) {
          return { ...condition, column: patch.column, operator: "=", value: "" };
        }
        return { ...condition, ...patch };
      }),
    );
  }

  function addCondition() {
    if (!columns || columns.length === 0) return;
    setConditions((current) => [
      ...current,
      { id: nextId.current++, column: columns[0].name, operator: "=", value: "" },
    ]);
  }

  function removeCondition(id: number) {
    setConditions((current) => current.filter((condition) => condition.id !== id));
  }

  function apply() {
    if (!tableRef || !columns || columns.length === 0) return;
    onApply(selectFromTableSql(tableRef.schema, tableRef.name, [], 100, clauses));
    setOpen(false);
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={!running}
        onClick={() => setOpen((value) => !value)}
        aria-label={
          clauses.length > 0 ? `Filter rows (${clauses.length} active)` : "Filter rows"
        }
        title={running ? "Filter table rows" : "Start the server to filter rows"}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-state={open ? "open" : "closed"}
        className={cn(
          "relative grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-secondary hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent data-[state=open]:bg-secondary data-[state=open]:text-primary",
          clauses.length > 0 && "text-primary",
        )}
      >
        <FunnelSimpleIcon size={13} weight="bold" aria-hidden="true" />
        {clauses.length > 0 && (
          <span className="absolute -top-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full bg-primary font-mono text-[8px] font-bold text-primary-foreground">
            {clauses.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Filter table rows"
          data-state="open"
          className="filter-panel absolute top-[calc(100%+10px)] right-0 z-40 flex max-h-[calc(100vh-7rem)] w-[30rem] max-w-[calc(100vw-2rem)] flex-col gap-2.5 overflow-y-auto rounded-2xl border border-border bg-popover p-3 shadow-xl"
        >
          <header className="flex items-baseline justify-between gap-2">
            <h3 className="text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              Filter
            </h3>
            {tableRef && (
              <span className="truncate font-mono text-[10px] font-bold text-muted-foreground/70">
                {tableRef.schema}.{tableRef.name}
              </span>
            )}
          </header>

          {!running ? (
            <p className="py-2 text-xs leading-relaxed font-normal text-muted-foreground">
              Start the server to filter rows.
            </p>
          ) : !tableRef ? (
            <p className="py-2 text-xs leading-relaxed font-normal text-muted-foreground">
              No table found in this query. Open a table from the sidebar, or write a simple
              SELECT … FROM table in the query bar first.
            </p>
          ) : error ? (
            <div className="flex flex-col items-start gap-1.5 py-1">
              <p
                className="text-xs leading-relaxed font-normal text-muted-foreground"
                title={error}
              >
                Couldn’t load columns for {tableRef.schema}.{tableRef.name}.
              </p>
              <button
                type="button"
                onClick={() => setRetry((value) => value + 1)}
                className="cursor-pointer text-xs font-medium text-primary hover:underline"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <div className="flex flex-col gap-1.5 py-1" aria-hidden="true">
              {[0, 1, 2].map((bar) => (
                <div key={bar} className="skeleton-shimmer h-8 rounded-lg" />
              ))}
            </div>
          ) : !columns || columns.length === 0 ? (
            <p className="py-2 text-xs leading-relaxed font-normal text-muted-foreground">
              No columns found for {tableRef.schema}.{tableRef.name}.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                {conditions.length === 0 ? (
                  <p className="px-0.5 text-[11px] leading-relaxed font-normal text-muted-foreground">
                    No filters yet. Add a condition to build a WHERE clause.
                  </p>
                ) : (
                  conditions.map((condition) => {
                    const column = columns.find((entry) => entry.name === condition.column);
                    const kind = column ? fieldKind(column.type) : "text";
                    const operators = OPERATORS[kind];
                    const operator = operators.some((op) => op.value === condition.operator)
                      ? condition.operator
                      : operators[0].value;
                    return (
                      <div key={condition.id} className="flex items-center gap-1.5">
                        <select
                          aria-label="Filter column"
                          value={condition.column}
                          onChange={(event) =>
                            updateCondition(condition.id, { column: event.target.value })
                          }
                          className={cn(SELECT_CLASS, "min-w-0 flex-1 font-mono text-[11px]")}
                        >
                          {columns.map((entry) => (
                            <option key={entry.name} value={entry.name}>
                              {entry.name} · {shortType(entry.type)}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Filter operator"
                          value={operator}
                          onChange={(event) =>
                            updateCondition(condition.id, { operator: event.target.value })
                          }
                          className={cn(SELECT_CLASS, "w-24 shrink-0")}
                        >
                          {operators.map((op) => (
                            <option key={op.value} value={op.value}>
                              {op.label}
                            </option>
                          ))}
                        </select>
                        {kind === "boolean" ? (
                          <select
                            aria-label="Filter value"
                            value={condition.value}
                            onChange={(event) =>
                              updateCondition(condition.id, { value: event.target.value })
                            }
                            className={cn(SELECT_CLASS, "w-[8.5rem] shrink-0")}
                          >
                            <option value="">Choose…</option>
                            <option value="true">true</option>
                            <option value="false">false</option>
                          </select>
                        ) : (
                          <input
                            aria-label="Filter value"
                            type={kind === "number" ? "number" : kind === "date" ? "date" : "text"}
                            step={kind === "number" ? "any" : undefined}
                            value={condition.value}
                            onChange={(event) =>
                              updateCondition(condition.id, { value: event.target.value })
                            }
                            placeholder={kind === "number" ? "0" : kind === "date" ? undefined : "value"}
                            spellCheck={false}
                            autoCapitalize="off"
                            autoCorrect="off"
                            className={cn(INPUT_CLASS, "w-[8.5rem] shrink-0")}
                          />
                        )}
                        <button
                          type="button"
                          aria-label="Remove filter"
                          onClick={() => removeCondition(condition.id)}
                          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        >
                          <XIcon size={12} weight="bold" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })
                )}
                <button
                  type="button"
                  onClick={addCondition}
                  className="inline-flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-primary transition-colors hover:bg-secondary"
                >
                  <PlusIcon size={12} weight="bold" aria-hidden="true" />
                  Add filter
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                <span className="font-mono text-[10px] font-medium text-muted-foreground">
                  {clauses.length > 0
                    ? `${clauses.length} condition${clauses.length === 1 ? "" : "s"}`
                    : hasIncomplete
                      ? "Fill in the filter value"
                      : "No conditions"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="h-8 rounded-lg px-3 text-xs"
                  onClick={apply}
                  disabled={!canApply}
                >
                  Apply filter
                  <ArrowRightIcon size={12} weight="bold" aria-hidden="true" />
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
