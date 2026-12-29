import type { ResultSet } from "./types";

/** Inferred, display-level column kinds (the backend returns every cell as text). */
export type ColumnKind = "number" | "date" | "boolean" | "text";

export interface ColumnMeta {
  index: number;
  name: string;
  kind: ColumnKind;
  /** Exact up to MAX_DIMENSION_VALUES, then capped at MAX_DIMENSION_VALUES + 1. */
  distinctCount: number;
}

export interface ResultSetAnalysis {
  columns: ColumnMeta[];
  /** Numeric measure candidates, best first. */
  measures: number[];
  primaryMeasure: number | null;
  /** Date-like column usable as a time axis, if any. */
  dateColumn: number | null;
  /** Low-cardinality text/boolean columns worth grouping by, best first. */
  dimensions: number[];
}

export interface GroupTotal {
  label: string;
  value: number;
}

export interface TrendPoint {
  label: string;
  value: number;
}

export interface MeasureSummary {
  total: number;
  average: number;
  max: number;
  min: number;
  count: number;
}

const NUMBER_RE = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/;
const DATE_RE =
  /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([+-]\d{2}(:?\d{2})?|Z)?)?$/;
const BOOLEAN_RE = /^(t|f|true|false)$/i;

const ID_LIKE_RE = /^(id|.*_id|uuid|guid|serial|row_?num(ber)?)$/i;
const MEASURE_HINTS: [RegExp, number][] = [
  [/revenue|sales|amount|total|profit|income|spend|balance|budget|sum|avg|average|mean/i, 3],
  [/price|cost|value|fee|salary|rate/i, 2],
  [/quantity|qty|count|units|stock|weight/i, 1],
];
const DIMENSION_HINT_RE =
  /status|state|category|type|kind|region|country|city|segment|group|plan|tier|channel|source|priority|level|department|role|method|stage|currency/i;

/** At most this many distinct values still make a readable breakdown chart. */
export const MAX_DIMENSION_VALUES = 8;
/** Up to this many distinct dates are plotted as individual days; more roll up to months. */
const MAX_DAILY_POINTS = 12;
const MAX_MONTHLY_POINTS = 18;

function isNumericValue(value: string): boolean {
  // Zero-padded codes (zip codes, phone numbers) are identifiers, not measures.
  return NUMBER_RE.test(value) && !/^[+-]?0\d/.test(value);
}

function isDateValue(value: string): boolean {
  return DATE_RE.test(value) && !Number.isNaN(Date.parse(value.replace(" ", "T")));
}

export function inferColumnKind(values: (string | null)[]): ColumnKind {
  const present = values.filter((value): value is string => value !== null);
  if (present.length === 0) return "text";
  if (present.every(isNumericValue)) return "number";
  if (present.every(isDateValue)) return "date";
  if (present.every((value) => BOOLEAN_RE.test(value))) return "boolean";
  return "text";
}

/** Infers kind and distinct count for every column in one pass over the rows. */
export function analyzeColumns(set: ResultSet): ColumnMeta[] {
  // Chart decisions only compare distinct counts against MAX_DIMENSION_VALUES, so stop growing
  // the set once a column is clearly above that cap; wide text columns stay O(1) memory.
  const distinctLimit = MAX_DIMENSION_VALUES + 1;
  return set.columns.map((name, index) => {
    const distinct = new Set<string>();
    let numeric = true;
    let date = true;
    let boolean = true;
    for (const row of set.rows) {
      const value = row[index] ?? null;
      if (value === null) continue;
      if (distinct.size < distinctLimit) distinct.add(value);
      if (numeric && !isNumericValue(value)) numeric = false;
      if (date && !isDateValue(value)) date = false;
      if (boolean && !BOOLEAN_RE.test(value)) boolean = false;
    }
    const kind: ColumnKind =
      distinct.size === 0
        ? "text"
        : numeric
          ? "number"
          : date
            ? "date"
            : boolean
              ? "boolean"
              : "text";
    return { index, name, kind, distinctCount: distinct.size };
  });
}

function measureScore(name: string): number {
  for (const [pattern, score] of MEASURE_HINTS) {
    if (pattern.test(name)) return score;
  }
  return 0;
}

function numericMagnitude(set: ResultSet, index: number): number {
  let sum = 0;
  for (const row of set.rows) {
    const raw = row[index] ?? null;
    const value = raw === null ? NaN : Number(raw);
    if (Number.isFinite(value)) sum += Math.abs(value);
  }
  return sum;
}

export function analyzeResultSet(set: ResultSet): ResultSetAnalysis {
  const columns = analyzeColumns(set);
  const magnitudes = new Map<number, number>();
  for (const column of columns) {
    if (column.kind === "number" && !ID_LIKE_RE.test(column.name)) {
      magnitudes.set(column.index, numericMagnitude(set, column.index));
    }
  }

  const measures = columns
    .filter((column) => magnitudes.has(column.index))
    .sort(
      (a, b) =>
        measureScore(b.name) - measureScore(a.name) ||
        (magnitudes.get(b.index) ?? 0) - (magnitudes.get(a.index) ?? 0) ||
        a.index - b.index,
    )
    .map((column) => column.index);

  const dateColumn =
    columns.find((column) => column.kind === "date" && column.distinctCount > 1)?.index ?? null;

  const dimensions = columns
    .filter(
      (column) =>
        (column.kind === "text" || column.kind === "boolean") &&
        column.distinctCount >= 2 &&
        column.distinctCount <= MAX_DIMENSION_VALUES,
    )
    .sort(
      (a, b) =>
        Number(DIMENSION_HINT_RE.test(b.name)) - Number(DIMENSION_HINT_RE.test(a.name)) ||
        b.distinctCount - a.distinctCount ||
        a.index - b.index,
    )
    .map((column) => column.index);

  return {
    columns,
    measures,
    primaryMeasure: measures[0] ?? null,
    dateColumn,
    dimensions,
  };
}

function normalizeLabel(raw: string): string {
  if (raw === "") return "(empty)";
  if (raw === "t") return "true";
  if (raw === "f") return "false";
  return raw;
}

/** Sums one measure per distinct value of a dimension, largest group first. */
export function sumByDimension(set: ResultSet, measure: number, dimension: number): GroupTotal[] {
  const totals = new Map<string, number>();
  for (const row of set.rows) {
    const label = normalizeLabel(row[dimension] ?? "NULL");
    const raw = row[measure] ?? null;
    const value = raw === null ? NaN : Number(raw);
    if (!Number.isFinite(value)) continue;
    totals.set(label, (totals.get(label) ?? 0) + value);
  }
  return [...totals.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

function aggregateBy(
  source: Map<string, number>,
  keyOf: (key: string) => string,
): [string, number][] {
  const totals = new Map<string, number>();
  for (const [key, value] of source) {
    const bucket = keyOf(key);
    totals.set(bucket, (totals.get(bucket) ?? 0) + value);
  }
  return [...totals.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** Sums one measure over time; rolls days up to months, then years, when there are many. */
export function sumByDate(set: ResultSet, measure: number, dateColumn: number): TrendPoint[] {
  const byDay = new Map<string, number>();
  for (const row of set.rows) {
    const rawDate = row[dateColumn] ?? null;
    const rawMeasure = row[measure] ?? null;
    if (rawDate === null || rawMeasure === null) continue;
    const value = Number(rawMeasure);
    if (!Number.isFinite(value)) continue;
    const day = rawDate.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + value);
  }

  const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
  let entries = days;
  if (days.length > MAX_DAILY_POINTS) {
    const months = aggregateBy(byDay, (key) => key.slice(0, 7));
    entries = months.length <= MAX_MONTHLY_POINTS ? months : aggregateBy(byDay, (key) => key.slice(0, 4));
  }
  return entries.map(([label, value]) => ({ label, value }));
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Turns a trend bucket key ("2026-01-05", "2026-01", "2026") into an axis label. */
export function formatPeriodLabel(label: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) {
    return DAY_FORMAT.format(new Date(`${label}T00:00:00Z`));
  }
  if (/^\d{4}-\d{2}$/.test(label)) {
    return MONTH_FORMAT.format(new Date(`${label}-01T00:00:00Z`));
  }
  return label;
}

export function summarizeMeasure(set: ResultSet, measure: number): MeasureSummary {
  let total = 0;
  let max = -Infinity;
  let min = Infinity;
  let count = 0;
  for (const row of set.rows) {
    const raw = row[measure] ?? null;
    if (raw === null) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    total += value;
    max = Math.max(max, value);
    min = Math.min(min, value);
    count += 1;
  }
  if (count === 0) return { total: 0, average: 0, max: 0, min: 0, count: 0 };
  return { total, average: total / count, max, min, count };
}
