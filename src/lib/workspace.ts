import type { WorkspaceTab } from "@/components/TabBar";

// Persisted in WebView localStorage: small UI state only (tabs, active tab, SQL text).
const STORAGE_KEY = "meowql.workspace.v1";
const VERSION = 1;

export interface WorkspaceMemory {
  tabs: WorkspaceTab[];
  activeTabId: string;
  sqlByTab: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates stored JSON; malformed entries are dropped instead of breaking startup. */
export function parseWorkspace(raw: string | null): WorkspaceMemory | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || data.version !== VERSION || !Array.isArray(data.tabs)) return null;

  const tabs: WorkspaceTab[] = [];
  const seen = new Set<string>();
  for (const item of data.tabs) {
    if (!isRecord(item) || item.kind !== "database") continue;
    const { id, title, instanceId, engineId, database } = item;
    if (
      typeof id !== "string" ||
      typeof title !== "string" ||
      typeof instanceId !== "string" ||
      typeof database !== "string" ||
      id !== `db:${instanceId}:${database}` ||
      (engineId !== undefined && typeof engineId !== "string") ||
      seen.has(id)
    ) {
      continue;
    }
    seen.add(id);
    const tab: WorkspaceTab = { id, kind: "database", title, instanceId, database };
    if (typeof engineId === "string") tab.engineId = engineId;
    tabs.push(tab);
  }

  const storedSql = isRecord(data.sqlByTab) ? data.sqlByTab : {};
  const sqlByTab: Record<string, string> = {};
  for (const tab of tabs) {
    const sql = storedSql[tab.id];
    if (typeof sql === "string") sqlByTab[tab.id] = sql;
  }

  const activeTabId =
    typeof data.activeTabId === "string" &&
    (data.activeTabId === "hub" || seen.has(data.activeTabId))
      ? data.activeTabId
      : "hub";
  return { tabs, activeTabId, sqlByTab };
}

export function loadWorkspace(): WorkspaceMemory | null {
  try {
    return parseWorkspace(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function saveWorkspace(memory: WorkspaceMemory): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: VERSION,
        tabs: memory.tabs.filter((tab) => tab.kind === "database"),
        activeTabId: memory.activeTabId,
        sqlByTab: memory.sqlByTab,
      }),
    );
  } catch (err) {
    console.warn("failed to save workspace", err);
  }
}
