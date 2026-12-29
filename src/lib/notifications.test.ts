import assert from "node:assert/strict";
import { test } from "node:test";
import { buildActivityEntries, parseActivity, splitStatements } from "./notifications.ts";
import type { QueryResult } from "./types.ts";

function resultWith(rowCounts: number[]): QueryResult {
  return {
    results: rowCounts.map((count) => ({ columns: [], rows: [], row_count: count })),
    elapsed_ms: 1,
  };
}

const context = { instanceId: "pg-1", database: "sales", at: 1_700_000_000_000 };

test("buildActivityEntries summarizes DML and DDL and skips reads", () => {
  const sql = `
DROP TABLE IF EXISTS "sales_demo";
CREATE TABLE sales_demo (id integer);
INSERT INTO public.sales_demo (id) VALUES (1), (2);
UPDATE sales_demo SET id = 3 WHERE id = 1;
DELETE FROM sales_demo WHERE id = 2;
TRUNCATE sales_demo;
SELECT * FROM sales_demo;
`;
  const entries = buildActivityEntries(sql, resultWith([0, 0, 2, 1, 1, 0, 2]), context);

  assert.deepEqual(
    entries.map((entry) => entry.message),
    [
      'table "sales_demo" dropped',
      'table "sales_demo" created',
      '"sales_demo" got 2 new rows',
      '"sales_demo" updated · 1 row',
      '1 row deleted from "sales_demo"',
      'table "sales_demo" truncated',
    ],
  );
  assert.deepEqual(
    entries.map((entry) => entry.kind),
    ["schema", "schema", "insert", "update", "delete", "delete"],
  );
  const insert = entries[2];
  assert.equal(insert.rows, 2);
  assert.equal(insert.table, "sales_demo");
  assert.equal(insert.schema, "public");
  assert.equal(insert.database, "sales");
  assert.equal(insert.instanceId, "pg-1");
  assert.equal(insert.read, false);
  assert.equal(insert.at, context.at);
  assert.equal(entries[0].sql, 'DROP TABLE IF EXISTS "sales_demo"');
  assert.equal(entries[1].rows, null);
});

test("quoted identifiers, database DDL and missing result sets", () => {
  const sql = `INSERT INTO "Reporting"."Odd ""Name""" (x) VALUES (1);
CREATE DATABASE analytics;
ALTER TABLE reporting.targets ADD COLUMN y int;
UPDATE t SET x = 1;`;
  const entries = buildActivityEntries(sql, resultWith([1, 0, 0]), context);

  assert.equal(entries[0].message, '"Reporting.Odd ""Name""" got 1 new row');
  assert.equal(entries[0].schema, "Reporting");
  assert.equal(entries[0].table, 'Odd "Name"');
  assert.equal(entries[1].message, 'database "analytics" created');
  assert.equal(entries[1].kind, "database");
  assert.equal(entries[1].table, null);
  assert.equal(entries[2].message, 'table "reporting.targets" altered');
  assert.equal(entries[2].schema, "reporting");
  assert.equal(entries[2].table, "targets");
  assert.equal(entries[3].message, '"t" was updated');
  assert.equal(entries[3].rows, null);
});

test("quotes and comments do not create phantom statements", () => {
  const sql = `-- DROP TABLE nope;
SELECT 'INSERT INTO fake; DROP TABLE x';
UPDATE "my table" SET note = 'DELETE FROM x; --' WHERE id = 1;`;
  assert.equal(splitStatements(sql).length, 2);

  const entries = buildActivityEntries(sql, resultWith([1, 1]), context);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].message, '"my table" updated · 1 row');
  assert.equal(entries[0].table, "my table");

  assert.equal(splitStatements("SELECT 1; ; SELECT 2").length, 2);
});

test("long SQL previews are truncated", () => {
  const sql = `INSERT INTO big (body) VALUES ('${"x".repeat(400)}')`;
  const [entry] = buildActivityEntries(sql, resultWith([1]), context);
  assert.equal(entry.sql.length, 300);
  assert.ok(entry.sql.endsWith("…"));
});

test("parseActivity validates entries, version and cap", () => {
  const [valid] = buildActivityEntries(
    "INSERT INTO t (x) VALUES (1)",
    resultWith([1]),
    context,
  );
  const raw = JSON.stringify({
    version: 1,
    entries: [valid, { ...valid, kind: "bogus" }, null, { ...valid, rows: "1" }],
  });
  assert.deepEqual(parseActivity(raw), [valid]);
  assert.equal(parseActivity(null).length, 0);
  assert.equal(parseActivity("{not json").length, 0);
  assert.equal(parseActivity(JSON.stringify({ version: 2, entries: [valid] })).length, 0);

  const many = Array.from({ length: 250 }, (_, index) => ({ ...valid, id: `id-${index}` }));
  assert.equal(parseActivity(JSON.stringify({ version: 1, entries: many })).length, 200);
});
