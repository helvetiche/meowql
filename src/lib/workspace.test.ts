import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWorkspace } from "./workspace.ts";

test("parseWorkspace keeps valid database tabs and their SQL", () => {
  const raw = JSON.stringify({
    version: 1,
    tabs: [
      {
        id: "db:pg-1:sales",
        kind: "database",
        title: "sales",
        instanceId: "pg-1",
        engineId: "postgresql",
        database: "sales",
      },
      { id: "db:pg-1:other", kind: "database", title: "other", instanceId: "pg-1", database: "other" },
    ],
    activeTabId: "db:pg-1:sales",
    sqlByTab: {
      "db:pg-1:sales": "SELECT 1;",
      "db:pg-1:other": 42,
      "db:gone:x": "SELECT 2;",
    },
  });

  assert.deepEqual(parseWorkspace(raw), {
    tabs: [
      {
        id: "db:pg-1:sales",
        kind: "database",
        title: "sales",
        instanceId: "pg-1",
        engineId: "postgresql",
        database: "sales",
      },
      { id: "db:pg-1:other", kind: "database", title: "other", instanceId: "pg-1", database: "other" },
    ],
    activeTabId: "db:pg-1:sales",
    sqlByTab: { "db:pg-1:sales": "SELECT 1;" },
  });
});

test("parseWorkspace drops malformed entries and falls back to the hub", () => {
  const raw = JSON.stringify({
    version: 1,
    tabs: [
      { id: "db:pg-1:sales", kind: "database", title: "sales", instanceId: "pg-1", database: "sales" },
      { id: "db:pg-1:sales", kind: "database", title: "dupe", instanceId: "pg-1", database: "sales" },
      { id: "wrong-id", kind: "database", title: "bad", instanceId: "pg-1", database: "other" },
      { id: "db:pg-1:x", kind: "hub", title: "not a db tab" },
    ],
    activeTabId: "db:missing:x",
    sqlByTab: {},
  });

  assert.deepEqual(parseWorkspace(raw), {
    tabs: [
      { id: "db:pg-1:sales", kind: "database", title: "sales", instanceId: "pg-1", database: "sales" },
    ],
    activeTabId: "hub",
    sqlByTab: {},
  });
});

test("parseWorkspace rejects missing, malformed or incompatible state", () => {
  assert.equal(parseWorkspace(null), null);
  assert.equal(parseWorkspace("{not json"), null);
  assert.equal(parseWorkspace(JSON.stringify({ version: 2, tabs: [] })), null);
  assert.equal(parseWorkspace(JSON.stringify({ version: 1, tabs: "nope" })), null);
});
