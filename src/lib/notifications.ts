import type { QueryResult } from "./types";

// Persisted in WebView localStorage next to the workspace (same approach as workspace.ts).
const STORAGE_KEY = "meowql.activity.v1";
const VERSION = 1;
export const ACTIVITY_LIMIT = 200;
const MAX_SQL_LENGTH = 300;

export type ActivityKind = "insert" | "update" | "delete" | "schema" | "database";

export interface ActivityEntry {
  id: string;
  at: number;
  kind: ActivityKind;
  /** Short operation label, e.g. "INSERT" or "CREATE TABLE". */
  action: string;
  /** Human summary shown in the bar and log, e.g. `"sales_demo" got 50 new rows`. */
  message: string;
  /** Table/view to preview when the entry is clicked; null for database/schema changes. */
  table: string | null;
  schema: string | null;
  database: string | null;
  instanceId: string | null;
  rows: number | null;
  sql: string;
  read: boolean;
}

interface ParsedChange {
  kind: ActivityKind;
  action: string;
  table: string | null;
  schema: string | null;
  name: string;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;
const QUALIFIED = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;

const INSERT_RE = new RegExp(String.raw`^insert\s+into\s+(?:only\s+)?(${QUALIFIED})`, "i");
const UPDATE_RE = new RegExp(String.raw`^update\s+(?:only\s+)?(${QUALIFIED})`, "i");
const DELETE_RE = new RegExp(String.raw`^delete\s+from\s+(?:only\s+)?(${QUALIFIED})`, "i");
const TRUNCATE_RE = new RegExp(String.raw`^truncate\s+(?:table\s+)?(?:only\s+)?(${QUALIFIED})`, "i");
const ALTER_TABLE_RE = new RegExp(
  String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QUALIFIED})`,
  "i",
);
const CREATE_RE = new RegExp(
  String.raw`^create\s+(?:or\s+replace\s+)?(?:(?:global|local)\s+)?(?:(?:temp|temporary|unlogged)\s+)?(table|view|materialized\s+view|schema|database)\s+(?:if\s+not\s+exists\s+)?(${QUALIFIED})`,
  "i",
);
const DROP_RE = new RegExp(
  String.raw`^drop\s+(table|view|materialized\s+view|schema|database)\s+(?:if\s+exists\s+)?(${QUALIFIED})`,
  "i",
);

/** Splits on top-level semicolons while respecting quoted strings, identifiers and comments. */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let index = 0;
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];
    if (char === "'" || char === '"') {
      index++;
      while (index < sql.length) {
        if (sql[index] === char) {
          if (sql[index + 1] === char) {
            index += 2;
            continue;
          }
          index++;
          break;
        }
        index++;
      }
      continue;
    }
    if (char === "-" && next === "-") {
      const newline = sql.indexOf("\n", index);
      index = newline === -1 ? sql.length : newline + 1;
      continue;
    }
    if (char === "/" && next === "*") {
      const end = sql.indexOf("*/", index + 2);
      index = end === -1 ? sql.length : end + 2;
      continue;
    }
    // shortcut: dollar-quoted bodies ($$...$$) are not parsed; inner semicolons split statements.
    if (char === ";") {
      const statement = sql.slice(start, index).trim();
      if (statement) statements.push(statement);
      index++;
      start = index;
      continue;
    }
    index++;
  }
  const tail = sql.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}

function stripLeadingComments(sql: string): string {
  let rest = sql.trimStart();
  for (;;) {
    if (rest.startsWith("--")) {
      const newline = rest.indexOf("\n");
      rest = newline === -1 ? "" : rest.slice(newline + 1).trimStart();
    } else if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/");
      rest = end === -1 ? "" : rest.slice(end + 2).trimStart();
    } else {
      return rest;
    }
  }
}

function unquote(identifier: string): string {
  return identifier.startsWith('"')
    ? identifier.slice(1, -1).replace(/""/g, '"')
    : identifier.toLowerCase();
}

function splitQualified(raw: string): { schema: string | null; name: string } {
  const parts = (raw.match(/"(?:[^"]|"")+"|[A-Za-z_][\w$]*/g) ?? []).map(unquote);
  return parts.length === 2
    ? { schema: parts[0], name: parts[1] }
    : { schema: null, name: parts[0] ?? raw };
}

function tableChange(kind: ActivityKind, action: string, raw: string): ParsedChange {
  const { schema, name } = splitQualified(raw);
  return { kind, action, table: name, schema: schema ?? "public", name };
}

function ddlChange(verb: "create" | "drop", rawObject: string, rawTarget: string): ParsedChange {
  const object = rawObject.replace(/\s+/g, " ").toLowerCase();
  const action = `${verb.toUpperCase()} ${object.toUpperCase()}`;
  if (object === "table" || object === "view" || object === "materialized view") {
    return tableChange("schema", action, rawTarget);
  }
  const { name } = splitQualified(rawTarget);
  return {
    kind: object === "database" ? "database" : "schema",
    action,
    table: null,
    schema: null,
    name,
  };
}

function parseStatement(statement: string): ParsedChange | null {
  const sql = stripLeadingComments(statement);
  if (!sql) return null;

  let match = INSERT_RE.exec(sql);
  if (match) return tableChange("insert", "INSERT", match[1]);
  match = UPDATE_RE.exec(sql);
  if (match) return tableChange("update", "UPDATE", match[1]);
  match = DELETE_RE.exec(sql);
  if (match) return tableChange("delete", "DELETE", match[1]);
  match = TRUNCATE_RE.exec(sql);
  if (match) return tableChange("delete", "TRUNCATE", match[1]);
  match = ALTER_TABLE_RE.exec(sql);
  if (match) return tableChange("schema", "ALTER TABLE", match[1]);
  match = CREATE_RE.exec(sql);
  if (match) return ddlChange("create", match[1], match[2]);
  match = DROP_RE.exec(sql);
  if (match) return ddlChange("drop", match[1], match[2]);
  return null;
}

function rowsLabel(count: number): string {
  return `${count} ${count === 1 ? "row" : "rows"}`;
}

function buildMessage(change: ParsedChange, rows: number | null): string {
  const qualified =
    change.table && change.schema && change.schema !== "public"
      ? `${change.schema}.${change.table}`
      : (change.table ?? change.name);
  const label = `"${qualified.replace(/"/g, '""')}"`;
  switch (change.action) {
    case "INSERT":
      return rows === null ? `${label} got new data` : `${label} got ${rows} new ${rows === 1 ? "row" : "rows"}`;
    case "UPDATE":
      return rows === null ? `${label} was updated` : `${label} updated · ${rowsLabel(rows)}`;
    case "DELETE":
      return rows === null ? `${label} had rows deleted` : `${rowsLabel(rows)} deleted from ${label}`;
    case "TRUNCATE":
      return `table ${label} truncated`;
    default: {
      const [verb, ...rest] = change.action.split(" ");
      const object = rest.join(" ").toLowerCase();
      const past = verb === "CREATE" ? "created" : verb === "DROP" ? "dropped" : "altered";
      return `${object} ${label} ${past}`;
    }
  }
}

function compactSql(statement: string): string {
  const text = statement.replace(/\s+/g, " ").trim();
  return text.length > MAX_SQL_LENGTH ? `${text.slice(0, MAX_SQL_LENGTH - 1)}…` : text;
}

export interface ActivityContext {
  instanceId: string;
  database: string;
  at?: number;
}

/**
 * Turns a successful SQL batch into activity entries. Each changed statement maps to the
 * result set at the same index (one CommandComplete per statement in the simple protocol).
 */
export function buildActivityEntries(
  sqlText: string,
  result: QueryResult,
  context: ActivityContext,
): ActivityEntry[] {
  const at = context.at ?? Date.now();
  const entries: ActivityEntry[] = [];
  // shortcut: derived from SQL run through MeowQL; external writers need backend polling or LISTEN/NOTIFY.
  splitStatements(sqlText).forEach((statement, index) => {
    const change = parseStatement(statement);
    if (!change) return;
    const hasRowCount =
      change.action === "INSERT" || change.action === "UPDATE" || change.action === "DELETE";
    const rows = hasRowCount ? (result.results[index]?.row_count ?? null) : null;
    entries.push({
      id: `${at.toString(36)}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      at,
      kind: change.kind,
      action: change.action,
      message: buildMessage(change, rows),
      table: change.table,
      schema: change.schema,
      database: context.database || null,
      instanceId: context.instanceId || null,
      rows,
      sql: compactSql(statement),
      read: false,
    });
  });
  return entries;
}

const KINDS: ActivityKind[] = ["insert", "update", "delete", "schema", "database"];

function isEntry(value: unknown): value is ActivityEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    typeof entry.at === "number" &&
    KINDS.includes(entry.kind as ActivityKind) &&
    typeof entry.action === "string" &&
    typeof entry.message === "string" &&
    (entry.table === null || typeof entry.table === "string") &&
    (entry.schema === null || typeof entry.schema === "string") &&
    (entry.database === null || typeof entry.database === "string") &&
    (entry.instanceId === null || typeof entry.instanceId === "string") &&
    (entry.rows === null || typeof entry.rows === "number") &&
    typeof entry.sql === "string" &&
    typeof entry.read === "boolean"
  );
}

/** Validates stored activity JSON; malformed entries are dropped instead of breaking startup. */
export function parseActivity(raw: string | null): ActivityEntry[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return [];
    const { version, entries } = data as { version?: unknown; entries?: unknown };
    if (version !== VERSION || !Array.isArray(entries)) return [];
    return entries.filter(isEntry).slice(0, ACTIVITY_LIMIT);
  } catch {
    return [];
  }
}

export function loadActivity(): ActivityEntry[] {
  try {
    return parseActivity(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

export function saveActivity(entries: ActivityEntry[]): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: VERSION, entries: entries.slice(0, ACTIVITY_LIMIT) }),
    );
  } catch (err) {
    console.warn("failed to save activity log", err);
  }
}
