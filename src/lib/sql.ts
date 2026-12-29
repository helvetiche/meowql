import type { QueryResult } from "./types";

/** Databases visible to the current user; shared by the explorer sidebar and new-tab menu. */
export const LIST_DATABASES_SQL =
  "SELECT datname FROM pg_database WHERE datistemplate = false AND datallowconn = true ORDER BY datname;";

/** User tables and views in the connected database, excluding system schemas. */
export const LIST_TABLES_SQL = `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname NOT LIKE 'pg_toast%'
  AND n.nspname NOT LIKE 'pg_temp%'
ORDER BY n.nspname = 'public' DESC, n.nspname, c.relname;`;

/** Columns for every user table/view in the connected database; used by the query builder. */
export const LIST_COLUMNS_SQL = `SELECT c.table_schema, c.table_name, c.column_name, c.data_type
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
  AND c.table_schema NOT LIKE 'pg_toast%'
  AND c.table_schema NOT LIKE 'pg_temp%'
  AND t.table_type IN ('BASE TABLE', 'VIEW')
ORDER BY c.table_schema = 'public' DESC, c.table_schema, c.table_name, c.ordinal_position;`;

export interface TableRef {
  schema: string;
  name: string;
  isView: boolean;
  /** Exact row count when known; null until counted or when counting failed. */
  rowCount: number | null;
}

export function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/** Builds a bounded SELECT for one table; empty columns select everything, `where` clauses are ANDed. */
export function selectFromTableSql(
  schema: string,
  table: string,
  columns: string[] = [],
  limit = 100,
  where: string[] = [],
): string {
  const target = `${quoteIdent(schema)}.${quoteIdent(table)}`;
  const selection = columns.length > 0 ? columns.map(quoteIdent).join(", ") : "*";
  const filter = where.length > 0 ? ` WHERE ${where.join(" AND ")}` : "";
  return `SELECT ${selection} FROM ${target}${filter} LIMIT ${Math.max(0, Math.trunc(limit))};`;
}

/** Finds the first table referenced after FROM in a query (quoted or bare identifiers). */
export function detectTableRef(sql: string): { schema: string; name: string } | null {
  const match =
    /\bfrom\s+(?:"((?:[^"]|"")+)"|([A-Za-z_][\w$]*))(?:\s*\.\s*(?:"((?:[^"]|"")+)"|([A-Za-z_][\w$]*)))?/i.exec(
      sql,
    );
  if (!match) return null;
  const [, quotedFirst, bareFirst, quotedSecond, bareSecond] = match;
  const first =
    quotedFirst !== undefined ? quotedFirst.replace(/""/g, '"') : (bareFirst as string);
  if (quotedSecond !== undefined || bareSecond !== undefined) {
    const second =
      quotedSecond !== undefined ? quotedSecond.replace(/""/g, '"') : (bareSecond as string);
    return { schema: first, name: second };
  }
  return { schema: "public", name: first };
}

export type FieldKind = "number" | "date" | "boolean" | "text";

/** Maps a PostgreSQL data type to the input/operator family used by the filter panel. */
export function fieldKind(dataType: string): FieldKind {
  const type = dataType.toLowerCase();
  if (type.includes("bool")) return "boolean";
  if (
    /(^|\s)(int|integer|smallint|bigint|int2|int4|int8|numeric|decimal|real|double precision|serial|bigserial|smallserial|money|float4|float8)\b/.test(
      type,
    )
  ) {
    return "number";
  }
  if (/date|timestamp|time/.test(type)) return "date";
  return "text";
}

const COMPARISON_OPERATORS = new Set(["=", "<>", ">", "<", ">=", "<="]);

function escapeLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function escapeLike(value: string): string {
  return escapeLiteral(
    value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_"),
  );
}

/** Compiles one filter row into a SQL predicate, or null when it is empty or invalid. */
export function compileFilter(
  column: string,
  dataType: string,
  operator: string,
  value: string,
): string | null {
  const kind = fieldKind(dataType);
  const raw = value.trim();
  if (!raw) return null;
  const ident = quoteIdent(column);

  if (kind === "number") {
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || !COMPARISON_OPERATORS.has(operator)) return null;
    return `${ident} ${operator} ${numeric}`;
  }
  if (kind === "boolean") {
    if (operator !== "=" && operator !== "<>") return null;
    const normalized = raw.toLowerCase();
    if (normalized !== "true" && normalized !== "false") return null;
    return `${ident} ${operator} ${normalized.toUpperCase()}`;
  }
  if (kind === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !COMPARISON_OPERATORS.has(operator)) return null;
    return `${ident} ${operator} '${raw}'`;
  }
  if (operator === "contains") return `${ident} ILIKE '%${escapeLike(raw)}%'`;
  if (operator === "startsWith") return `${ident} ILIKE '${escapeLike(raw)}%'`;
  if (COMPARISON_OPERATORS.has(operator)) {
    return `${ident} ${operator} '${escapeLiteral(raw)}'`;
  }
  return null;
}

/** SELECT that previews a table or view without dumping an unbounded table. */
export function previewTableSql(schema: string, table: string): string {
  return selectFromTableSql(schema, table);
}

export function parseDatabases(result: QueryResult): string[] {
  return (result.results[0]?.rows ?? []).flatMap((row) => (row[0] ? [row[0]] : []));
}

export function parseTables(result: QueryResult): TableRef[] {
  return (result.results[0]?.rows ?? []).flatMap((row) => {
    const [schema, name, kind] = row;
    if (!schema || !name) return [];
    return [{ schema, name, isView: kind === "v" || kind === "m", rowCount: null }];
  });
}

/**
 * Rows scanned per table before buildTableCountsSql stops; a larger count comes back as
 * TABLE_COUNT_CAP + 1 so the sidebar can show "10K+" instead of scanning huge tables.
 */
export const TABLE_COUNT_CAP = 10_000;

/** One bounded UNION ALL query that counts each listed table by its list index. */
export function buildTableCountsSql(tables: { schema: string; name: string }[]): string {
  if (tables.length === 0) return "";
  return (
    tables
      .map(
        (table, index) =>
          `SELECT ${index} AS idx, count(*) AS cnt FROM (SELECT 1 FROM ${quoteIdent(table.schema)}.${quoteIdent(table.name)} LIMIT ${TABLE_COUNT_CAP + 1}) AS _q`,
      )
      .join("\nUNION ALL\n") + ";"
  );
}

/** Reads `idx, cnt` rows from buildTableCountsSql into an index -> count map. */
export function parseTableCounts(result: QueryResult): Map<number, number> {
  const counts = new Map<number, number>();
  for (const row of result.results[0]?.rows ?? []) {
    const index = Number(row[0]);
    const count = Number(row[1]);
    if (Number.isInteger(index) && Number.isFinite(count)) counts.set(index, count);
  }
  return counts;
}
