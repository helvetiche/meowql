import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTableCountsSql,
  compileFilter,
  detectTableRef,
  fieldKind,
  listColumnsSql,
  parseTableCounts,
  previewTableSql,
  quoteIdent,
  selectFromTableSql,
} from "./sql.ts";

test("quoteIdent wraps names and escapes embedded double quotes", () => {
  assert.equal(quoteIdent("sales_demo"), '"sales_demo"');
  assert.equal(quoteIdent('we"ird'), '"we""ird"');
});

test("listColumnsSql scopes the catalog read to one table and escapes literals", () => {
  const sql = listColumnsSql("reporting", "we'ird");
  assert.match(sql, /c\.table_schema = 'reporting'/);
  assert.match(sql, /c\.table_name = 'we''ird'/);
  assert.ok(!sql.includes("JOIN information_schema.tables"));
});

test("selectFromTableSql selects all columns by default and respects columns and WHERE", () => {
  assert.equal(
    selectFromTableSql("public", "sales_demo"),
    'SELECT * FROM "public"."sales_demo" LIMIT 100;',
  );
  assert.equal(
    previewTableSql("public", "sales_demo"),
    'SELECT * FROM "public"."sales_demo" LIMIT 100;',
  );
  assert.equal(
    selectFromTableSql("reporting", "region targets", ["id", "total revenue"], 25),
    'SELECT "id", "total revenue" FROM "reporting"."region targets" LIMIT 25;',
  );
  assert.equal(
    selectFromTableSql("public", "sales_demo", [], 100, [
      '"region" = \'Europe\'',
      '"revenue" > 1000',
    ]),
    'SELECT * FROM "public"."sales_demo" WHERE "region" = \'Europe\' AND "revenue" > 1000 LIMIT 100;',
  );
});

test("buildTableCountsSql bounds every count in one UNION ALL query and parses by index", () => {
  assert.equal(
    buildTableCountsSql([
      { schema: "public", name: "orders" },
      { schema: "reporting", name: 'we"ird' },
    ]),
    'SELECT 0 AS idx, count(*) AS cnt FROM (SELECT 1 FROM "public"."orders" LIMIT 10001) AS _q\nUNION ALL\nSELECT 1 AS idx, count(*) AS cnt FROM (SELECT 1 FROM "reporting"."we""ird" LIMIT 10001) AS _q;',
  );
  assert.equal(buildTableCountsSql([]), "");

  const counts = parseTableCounts({
    results: [
      {
        columns: ["idx", "cnt"],
        rows: [
          ["0", "50"],
          ["1", "7"],
        ],
        row_count: 2,
      },
    ],
    elapsed_ms: 2,
  });
  assert.equal(counts.get(0), 50);
  assert.equal(counts.get(1), 7);
  assert.equal(counts.get(2), undefined);
});

test("detectTableRef finds quoted, qualified and bare table names", () => {
  assert.deepEqual(detectTableRef('SELECT * FROM "public"."sales_demo" LIMIT 100;'), {
    schema: "public",
    name: "sales_demo",
  });
  assert.deepEqual(detectTableRef("SELECT id FROM reporting.region_targets WHERE id = 1"), {
    schema: "reporting",
    name: "region_targets",
  });
  assert.deepEqual(detectTableRef("select * from orders order by id"), {
    schema: "public",
    name: "orders",
  });
  assert.deepEqual(detectTableRef('select * from "weird.name"'), {
    schema: "public",
    name: "weird.name",
  });
  assert.equal(detectTableRef("select version()"), null);
  assert.equal(detectTableRef("select * from (select 1) t"), null);
});

test("fieldKind classifies postgres data types", () => {
  assert.equal(fieldKind("integer"), "number");
  assert.equal(fieldKind("numeric"), "number");
  assert.equal(fieldKind("double precision"), "number");
  assert.equal(fieldKind("boolean"), "boolean");
  assert.equal(fieldKind("date"), "date");
  assert.equal(fieldKind("timestamp without time zone"), "date");
  assert.equal(fieldKind("character varying"), "text");
  assert.equal(fieldKind("uuid"), "text");
  assert.equal(fieldKind("interval"), "text");
});

test("compileFilter builds escaped predicates and rejects incomplete input", () => {
  assert.equal(compileFilter("revenue", "numeric", ">", "1000"), '"revenue" > 1000');
  assert.equal(compileFilter("revenue", "numeric", ">", "abc"), null);
  assert.equal(
    compileFilter("region", "character varying", "contains", "O'Hara"),
    '"region" ILIKE \'%O\'\'Hara%\'',
  );
  assert.equal(
    compileFilter("region", "text", "contains", "50%_off"),
    '"region" ILIKE \'%50\\%\\_off%\'',
  );
  assert.equal(
    compileFilter("order_date", "date", ">=", "2026-02-01"),
    '"order_date" >= \'2026-02-01\'',
  );
  assert.equal(compileFilter("order_date", "date", "=", "not-a-date"), null);
  assert.equal(compileFilter("active", "boolean", "<>", "true"), '"active" <> TRUE');
  assert.equal(compileFilter("active", "boolean", "=", "yes"), null);
  assert.equal(compileFilter("revenue", "numeric", "=", ""), null);
});
