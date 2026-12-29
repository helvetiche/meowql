import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeColumns,
  analyzeResultSet,
  formatPeriodLabel,
  inferColumnKind,
  MAX_DIMENSION_VALUES,
  sumByDate,
  sumByDimension,
  summarizeMeasure,
} from "./resultData.ts";
import type { ResultSet } from "./types";

function makeSet(columns: string[], rows: (string | null)[][]): ResultSet {
  return { columns, rows, row_count: rows.length };
}

test("inferColumnKind classifies values conservatively", () => {
  assert.equal(inferColumnKind(["1", "-2.5", "3e2"]), "number");
  assert.equal(inferColumnKind(["02134", "12345"]), "text"); // zero-padded codes are not measures
  assert.equal(inferColumnKind(["2026-01-05", "2026-02-01 10:30:00"]), "date");
  assert.equal(inferColumnKind(["t", "f"]), "boolean");
  assert.equal(inferColumnKind(["paid", "pending"]), "text");
  assert.equal(inferColumnKind([null, null]), "text");
  assert.equal(inferColumnKind(["1", "", null]), "text"); // empty string breaks a numeric column
});

test("analyzeColumns infers kinds and distinct counts while ignoring nulls", () => {
  const set = makeSet(["n", "code", "day", "flag", "note"], [
    ["1", "02134", "2026-01-05", "t", "x"],
    [null, "12345", "2026-02-01 10:30:00", "f", null],
    ["2", "12345", "2026-01-05", "f", "x"],
  ]);
  assert.deepEqual(analyzeColumns(set), [
    { index: 0, name: "n", kind: "number", distinctCount: 2 },
    { index: 1, name: "code", kind: "text", distinctCount: 2 },
    { index: 2, name: "day", kind: "date", distinctCount: 2 },
    { index: 3, name: "flag", kind: "boolean", distinctCount: 2 },
    { index: 4, name: "note", kind: "text", distinctCount: 1 },
  ]);
});

const SALES_COLUMNS = [
  "id",
  "order_date",
  "customer",
  "product",
  "category",
  "region",
  "quantity",
  "unit_price",
  "revenue",
  "status",
];

function salesRows(): (string | null)[][] {
  return [
    ["1", "2026-01-05", "Acme Corp", "Pro License", "Software", "North America", "2", "299.00", "598.00", "paid"],
    ["2", "2026-01-12", "Globex", "Workshop", "Services", "Europe", "1", "499.00", "499.00", "pending"],
    ["3", "2026-02-02", "Initech", "Add-on", "Software", "APAC", "3", "149.00", "447.00", "refunded"],
    ["4", "2026-02-09", "Acme Corp", "Support", "Services", "North America", "1", "199.00", "199.00", "paid"],
    ["5", "2026-03-01", "Hooli", "Pro License", "Software", "Europe", "4", "299.00", "1196.00", "paid"],
  ];
}

test("analyzeColumns caps distinct tracking above the chart cardinality limit", () => {
  const rows = Array.from({ length: 50 }, (_, index) => [`value-${index}`]);
  const [column] = analyzeColumns(makeSet(["label"], rows));
  assert.equal(column.kind, "text");
  assert.equal(column.distinctCount, MAX_DIMENSION_VALUES + 1);
});

test("analyzeResultSet picks revenue, order_date and region/status for sales data", () => {
  const analysis = analyzeResultSet(makeSet(SALES_COLUMNS, salesRows()));
  assert.equal(analysis.primaryMeasure, SALES_COLUMNS.indexOf("revenue"));
  assert.deepEqual(analysis.measures.slice(0, 3), [
    SALES_COLUMNS.indexOf("revenue"),
    SALES_COLUMNS.indexOf("unit_price"),
    SALES_COLUMNS.indexOf("quantity"),
  ]);
  assert.equal(analysis.dateColumn, SALES_COLUMNS.indexOf("order_date"));
  assert.deepEqual(analysis.dimensions.slice(0, 2), [
    SALES_COLUMNS.indexOf("region"),
    SALES_COLUMNS.indexOf("status"),
  ]);
});

test("analyzeResultSet does not chart id columns", () => {
  const analysis = analyzeResultSet(
    makeSet(["id", "name"], [["1", "a"], ["2", "b"]]),
  );
  assert.equal(analysis.primaryMeasure, null);
  assert.deepEqual(analysis.measures, []);
});

test("sumByDimension aggregates, labels nulls and sorts descending", () => {
  const set = makeSet(
    ["region", "revenue"],
    [
      ["Europe", "10"],
      ["Europe", "5"],
      [null, "7"],
      ["APAC", "-2"],
      ["", "3"],
    ],
  );
  assert.deepEqual(sumByDimension(set, 1, 0), [
    { label: "Europe", value: 15 },
    { label: "NULL", value: 7 },
    { label: "(empty)", value: 3 },
    { label: "APAC", value: -2 },
  ]);
});

test("sumByDate keeps small sets daily and rolls larger sets up to months and years", () => {
  const daily = makeSet(
    ["day", "total"],
    [
      ["2026-01-12", "10"],
      ["2026-01-05", "5"],
      ["2026-01-05", "1"],
    ],
  );
  assert.deepEqual(sumByDate(daily, 1, 0), [
    { label: "2026-01-05", value: 6 },
    { label: "2026-01-12", value: 10 },
  ]);

  const monthlyRows: string[][] = [];
  for (let month = 0; month < 15; month += 1) {
    const year = 2025 + Math.floor(month / 12);
    const key = `${year}-${String((month % 12) + 1).padStart(2, "0")}-10`;
    monthlyRows.push([key, "2"]);
  }
  const monthly = sumByDate(makeSet(["day", "total"], monthlyRows), 1, 0);
  assert.equal(monthly.length, 15);
  assert.equal(monthly[0].label, "2025-01");
  assert.equal(monthly[0].value, 2);
  assert.equal(monthly[14].label, "2026-03");

  const yearlyRows: string[][] = [];
  for (let month = 0; month < 20; month += 1) {
    const year = 2024 + Math.floor(month / 12);
    const key = `${year}-${String((month % 12) + 1).padStart(2, "0")}-01`;
    yearlyRows.push([key, "1"]);
  }
  const yearly = sumByDate(makeSet(["day", "total"], yearlyRows), 1, 0);
  assert.deepEqual(yearly, [
    { label: "2024", value: 12 },
    { label: "2025", value: 8 },
  ]);
});

test("summarizeMeasure ignores nulls", () => {
  const set = makeSet(["x"], [["10"], [null], ["20"], ["-5"]]);
  assert.deepEqual(summarizeMeasure(set, 0), {
    total: 25,
    average: 25 / 3,
    max: 20,
    min: -5,
    count: 3,
  });
});

test("formatPeriodLabel makes readable axis labels", () => {
  assert.equal(formatPeriodLabel("2026-01-05"), "Jan 5");
  assert.equal(formatPeriodLabel("2026-01"), "Jan 2026");
  assert.equal(formatPeriodLabel("2026"), "2026");
});
