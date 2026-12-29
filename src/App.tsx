import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";
import { api, errorMessage } from "@/lib/api";
import { SALES_SAMPLE_QUERY, SALES_SAMPLE_SEED_SQL } from "@/lib/sampleData";
import { previewTableSql } from "@/lib/sql";
import { cn } from "@/lib/utils";
import {
  ACTIVITY_LIMIT,
  buildActivityEntries,
  loadActivity,
  saveActivity,
  type ActivityEntry,
} from "@/lib/notifications";
import { loadWorkspace, saveWorkspace, type WorkspaceMemory } from "@/lib/workspace";
import type {
  EngineInfo,
  InstanceInfo,
  Overview,
  QueryResult,
  RuntimeEvent,
} from "@/lib/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { HubSkeleton } from "@/components/HubSkeleton";
import { NotificationBar } from "@/components/NotificationBar";
import { TabBar, type WorkspaceTab } from "@/components/TabBar";

// The hub and workspace are separate chunks: only the visible view is parsed on startup.
const HubView = lazy(() =>
  import("@/components/HubView").then((module) => ({ default: module.HubView })),
);
const ConsoleView = lazy(() =>
  import("@/components/ConsoleView").then((module) => ({ default: module.ConsoleView })),
);

const DEFAULT_SQL = "SELECT version();";
const HUB_TAB: WorkspaceTab = { id: "hub", kind: "hub", title: "Database Hub" };
// Quoted identifiers allow anything, but lowercase snake_case keeps URLs and tabs predictable.
const VALID_DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;
// Statements that may change tables or row counts; only these refresh the sidebar.
const DATA_CHANGE_SQL = /\b(insert|update|delete|create|alter|drop|truncate|merge|copy)\b/i;

type Busy = null | "install" | "start" | "stop" | "restart" | "query" | "uninstall";

interface TabSession {
  sql: string;
  result: QueryResult | null;
  queryError: string | null;
}

const EMPTY_SESSION: TabSession = { sql: DEFAULT_SQL, result: null, queryError: null };

const databaseTabId = (instanceId: string, database: string) => `db:${instanceId}:${database}`;

const SAVED_WORKSPACE = loadWorkspace();
const INITIAL_TABS: WorkspaceTab[] = [HUB_TAB, ...(SAVED_WORKSPACE?.tabs ?? [])];
const INITIAL_ACTIVE_TAB_ID = SAVED_WORKSPACE?.activeTabId ?? HUB_TAB.id;
const INITIAL_SESSIONS: Record<string, TabSession> = Object.fromEntries(
  (SAVED_WORKSPACE?.tabs ?? []).map((tab) => [
    tab.id,
    { ...EMPTY_SESSION, sql: SAVED_WORKSPACE?.sqlByTab[tab.id] ?? DEFAULT_SQL },
  ]),
);

export default function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tabs, setTabs] = useState<WorkspaceTab[]>(INITIAL_TABS);
  const [activeTabId, setActiveTabId] = useState<string>(INITIAL_ACTIVE_TAB_ID);
  const [sessions, setSessions] = useState<Record<string, TabSession>>(INITIAL_SESSIONS);
  const [schemaVersion, setSchemaVersion] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  const [progress, setProgress] = useState<RuntimeEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [newDatabaseTarget, setNewDatabaseTarget] = useState<InstanceInfo | null>(null);
  const [newDatabaseName, setNewDatabaseName] = useState("");
  const [newDatabaseError, setNewDatabaseError] = useState<string | null>(null);
  const [creatingDatabase, setCreatingDatabase] = useState(false);
  const [activity, setActivity] = useState<ActivityEntry[]>(loadActivity);

  const recordChanges = useCallback((changes: ActivityEntry[]) => {
    if (changes.length === 0) return;
    // Newest first; a single batch is reversed so its last statement is the newest.
    setActivity((prev) => [...changes.slice().reverse(), ...prev].slice(0, ACTIVITY_LIMIT));
  }, []);

  const refresh = useCallback(async (): Promise<Overview | null> => {
    try {
      const next = await api.overview();
      setOverview(next);
      setLoadError(null);
      // Drop database tabs whose instance no longer exists (e.g. uninstalled elsewhere).
      const alive = (tab: WorkspaceTab) =>
        tab.kind === "hub" || next.instances.some((item) => item.id === tab.instanceId);
      setTabs((prev) => (prev.every(alive) ? prev : prev.filter(alive)));
      setActiveTabId((current) =>
        current === HUB_TAB.id || next.instances.some((item) => current.startsWith(`db:${item.id}:`))
          ? current
          : HUB_TAB.id,
      );
      setSessions((prev) => {
        const kept = Object.fromEntries(
          Object.entries(prev).filter(([id]) =>
            next.instances.some((item) => id.startsWith(`db:${item.id}:`)),
          ),
        );
        return Object.keys(kept).length === Object.keys(prev).length ? prev : kept;
      });
      return next;
    } catch (err) {
      setLoadError(errorMessage(err));
      return null;
    }
  }, []);

  const execute = useCallback(
    async (tabId: string, instanceId: string, database: string | undefined, text: string) => {
      const statement = text.trim();
      if (!statement) return;
      setBusy("query");
      setSessions((prev) => ({
        ...prev,
        [tabId]: { ...(prev[tabId] ?? EMPTY_SESSION), queryError: null },
      }));
      try {
        const result = await api.query(instanceId, statement, database);
        setSessions((prev) => ({
          ...prev,
          [tabId]: { ...(prev[tabId] ?? EMPTY_SESSION), result, queryError: null },
        }));
        recordChanges(
          buildActivityEntries(statement, result, {
            instanceId,
            database: database ?? "",
            at: Date.now(),
          }),
        );
      } catch (err) {
        setSessions((prev) => ({
          ...prev,
          [tabId]: { ...(prev[tabId] ?? EMPTY_SESSION), result: null, queryError: errorMessage(err) },
        }));
      } finally {
        if (DATA_CHANGE_SQL.test(statement)) {
          setSchemaVersion((version) => version + 1);
        }
        setBusy(null);
      }
    },
    [recordChanges],
  );

  // Remember open tabs, the active tab and each tab's SQL across restarts. Writes are debounced
  // so typing in the SQL bar never waits on synchronous localStorage serialization.
  const workspaceRef = useRef<WorkspaceMemory | null>(null);
  useEffect(() => {
    const databaseTabs = tabs.filter((tab) => tab.kind === "database");
    const memory: WorkspaceMemory = {
      tabs: databaseTabs,
      activeTabId,
      sqlByTab: Object.fromEntries(
        databaseTabs.map((tab) => [tab.id, sessions[tab.id]?.sql ?? DEFAULT_SQL]),
      ),
    };
    workspaceRef.current = memory;
    const timer = window.setTimeout(() => saveWorkspace(memory), 300);
    return () => window.clearTimeout(timer);
  }, [tabs, activeTabId, sessions]);
  useEffect(() => {
    const flush = () => {
      if (workspaceRef.current) saveWorkspace(workspaceRef.current);
    };
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);

  // Keep the activity log across restarts.
  useEffect(() => {
    saveActivity(activity);
  }, [activity]);

  // Subscribe to runtime progress and load the current state on startup.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    api
      .onProgress((event) => {
        if (!disposed) setProgress(event);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((err) => console.error("failed to subscribe to runtime progress", err));

    void refresh();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [refresh]);

  function patchSession(tabId: string, patch: Partial<TabSession>) {
    setSessions((prev) => ({
      ...prev,
      [tabId]: { ...(prev[tabId] ?? EMPTY_SESSION), ...patch },
    }));
  }

  /**
   * Opens (or focuses) a tab connected to one database of an instance. When initialSql is
   * given (e.g. inspecting a table from the activity log) it replaces the editor text and runs.
   */
  function openDatabaseTab(target: InstanceInfo, database: string, initialSql?: string) {
    const id = databaseTabId(target.id, database);
    setTabs((prev) =>
      prev.some((tab) => tab.id === id)
        ? prev
        : [
            ...prev,
            {
              id,
              kind: "database",
              title: database,
              instanceId: target.id,
              engineId: target.engine,
              database,
            },
          ],
    );
    setActiveTabId(id);
    const existing = sessions[id];
    const sql = initialSql ?? existing?.sql ?? DEFAULT_SQL;
    if (existing?.sql !== sql) {
      patchSession(id, initialSql ? { sql, result: null, queryError: null } : { sql });
    }
    const hasResult = Boolean(existing?.result) || Boolean(existing?.queryError);
    if (target.status === "running" && (initialSql || !hasResult)) {
      void execute(id, target.id, database, sql);
    }
  }

  function markActivityRead() {
    setActivity((prev) =>
      prev.some((entry) => !entry.read)
        ? prev.map((entry) => (entry.read ? entry : { ...entry, read: true }))
        : prev,
    );
  }

  /** Opens the affected table in its database tab so the user can inspect the new data. */
  function handleInspectActivity(entry: ActivityEntry) {
    setActivity((prev) =>
      entry.read || !prev.some((item) => item.id === entry.id)
        ? prev
        : prev.map((item) => (item.id === entry.id ? { ...item, read: true } : item)),
    );
    if (!entry.table || !entry.instanceId || !entry.database || !overview) return;
    const target = overview.instances.find((item) => item.id === entry.instanceId);
    if (!target) return;
    openDatabaseTab(
      target,
      entry.database,
      previewTableSql(entry.schema ?? "public", entry.table),
    );
  }

  /** Closing a tab only closes its view; the database keeps running. */
  function closeTab(tabId: string) {
    const index = tabs.findIndex((tab) => tab.id === tabId);
    if (index < 0 || tabs[index].kind === "hub") return;
    const next = tabs.filter((tab) => tab.id !== tabId);
    setTabs(next);
    setSessions((prev) => {
      if (!(tabId in prev)) return prev;
      const rest = { ...prev };
      delete rest[tabId];
      return rest;
    });
    if (activeTabId === tabId) {
      const neighbor = next[Math.min(index, next.length - 1)] ?? HUB_TAB;
      setActiveTabId(neighbor.id);
    }
  }

  async function handleInstall(engine: EngineInfo) {
    setBusy("install");
    setError(null);
    setProgress(null);
    try {
      const instance = await api.install(engine.id);
      const next = await refresh();
      const current = next?.instances.find((item) => item.id === instance.id);
      setBusy(null);
      if (current?.status === "running") {
        openDatabaseTab(current, current.connection.database);
      }
    } catch (err) {
      setError(errorMessage(err));
      setProgress(null);
      setBusy(null);
      await refresh();
    }
  }

  function requestNewDatabase(target: InstanceInfo) {
    setNewDatabaseName("");
    setNewDatabaseError(null);
    setNewDatabaseTarget(target);
  }

  async function handleCreateDatabase() {
    const target = newDatabaseTarget;
    if (!target) return;
    const name = newDatabaseName.trim();
    if (!VALID_DATABASE_NAME.test(name)) {
      setNewDatabaseError(
        "Use lowercase letters, numbers and underscores, starting with a letter or underscore (max 63 characters).",
      );
      return;
    }
    setCreatingDatabase(true);
    setNewDatabaseError(null);
    try {
      const sql = `CREATE DATABASE "${name}";`;
      const result = await api.query(target.id, sql);
      recordChanges(
        buildActivityEntries(sql, result, {
          instanceId: target.id,
          database: target.connection.database,
          at: Date.now(),
        }),
      );
      setNewDatabaseTarget(null);
      openDatabaseTab(target, name);
    } catch (err) {
      setNewDatabaseError(errorMessage(err));
    } finally {
      setCreatingDatabase(false);
    }
  }

  async function handleLifecycle(action: "start" | "stop", target: InstanceInfo) {
    setBusy(action);
    setError(null);
    try {
      if (action === "start") await api.start(target.id);
      else await api.stop(target.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      await refresh();
      setBusy(null);
    }
  }

  async function handleRestart(target: InstanceInfo) {
    setBusy("restart");
    setError(null);
    try {
      await api.stop(target.id);
      await api.start(target.id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      await refresh();
      setBusy(null);
    }
  }

  async function handleUninstall(engineId: string) {
    setConfirmUninstall(false);
    setBusy("uninstall");
    setError(null);
    try {
      await api.uninstall(engineId);
      setProgress(null);
      setTabs([HUB_TAB]);
      setActiveTabId(HUB_TAB.id);
      setSessions({});
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      await refresh();
      setBusy(null);
    }
  }

  const engine = overview?.engines[0] ?? null;
  const instance = overview?.instances[0] ?? null;
  const installing = busy === "install";
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? HUB_TAB;
  // Every open database tab stays mounted (hidden when inactive) so switching back keeps
  // the sidebar's tables, filters, sort and scroll state without re-querying the engine.
  const databaseTabs = tabs.flatMap((tab) => {
    if (tab.kind !== "database") return [];
    const tabInstance = overview?.instances.find((item) => item.id === tab.instanceId);
    if (!tabInstance) return [];
    return [
      { tab, instance: tabInstance, database: tab.database ?? tabInstance.connection.database },
    ];
  });
  const showConsole = databaseTabs.some(({ tab }) => tab.id === activeTab.id);

  /** Seeds the disposable sales_demo table (50 rows) and selects it in that tab. */
  async function handleLoadSalesSample(tabId: string, instanceId: string, database: string) {
    setBusy("query");
    try {
      const seedResult = await api.query(instanceId, SALES_SAMPLE_SEED_SQL, database);
      recordChanges(
        buildActivityEntries(SALES_SAMPLE_SEED_SQL, seedResult, {
          instanceId,
          database,
          at: Date.now(),
        }),
      );
    } catch (err) {
      setSessions((prev) => ({
        ...prev,
        [tabId]: {
          ...(prev[tabId] ?? EMPTY_SESSION),
          result: null,
          queryError: errorMessage(err),
        },
      }));
      setBusy(null);
      return;
    }
    setSchemaVersion((version) => version + 1);
    setSessions((prev) => ({
      ...prev,
      [tabId]: {
        ...(prev[tabId] ?? EMPTY_SESSION),
        sql: SALES_SAMPLE_QUERY,
        queryError: null,
      },
    }));
    await execute(tabId, instanceId, database, SALES_SAMPLE_QUERY);
  }

  /** Replaces that tab's SQL and runs it (table previews, applied filters). */
  function handleRunSql(tabId: string, instanceId: string, database: string, text: string) {
    patchSession(tabId, { sql: text });
    void execute(tabId, instanceId, database, text);
  }

  const errorBanner = error && (
    <div
      className="flex items-start gap-2.5 rounded-2xl bg-destructive-soft px-4 py-3 text-sm text-destructive-ink"
      role="alert"
    >
      <WarningCircleIcon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 font-normal whitespace-pre-wrap break-words">{error}</span>
      <button
        type="button"
        aria-label="Dismiss error"
        onClick={() => setError(null)}
        className="shrink-0 cursor-pointer rounded-md p-0.5 opacity-70 transition-opacity hover:opacity-100"
      >
        <XCircleIcon size={18} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <div className="relative flex h-screen flex-col overflow-hidden border border-primary/35 bg-background">
      <TabBar
        tabs={tabs}
        activeTabId={activeTab.id}
        liveEngine={engine}
        instance={instance}
        onSelect={setActiveTabId}
        onClose={closeTab}
        onOpenDatabase={openDatabaseTab}
        onNewDatabase={requestNewDatabase}
        onGoToHub={() => setActiveTabId(HUB_TAB.id)}
      />

      <main
        className={cn("min-h-0 flex-1", showConsole ? "overflow-hidden" : "overflow-y-auto")}
      >
        {engine && (
          <Suspense
            fallback={
              <div
                role="status"
                className="grid h-full place-items-center text-xs font-medium text-muted-foreground"
              >
                Loading workspace…
              </div>
            }
          >
            {databaseTabs.map(({ tab, instance: tabInstance, database }) => {
              const active = tab.id === activeTab.id;
              const session = sessions[tab.id] ?? EMPTY_SESSION;
              return (
                <div key={tab.id} className={cn("h-full", !active && "hidden")}>
                  <ConsoleView
                    engineName={engine.name}
                    instance={tabInstance}
                    database={database}
                    busy={busy}
                    sql={session.sql}
                    result={session.result}
                    queryError={session.queryError}
                    schemaVersion={schemaVersion}
                    banner={active ? errorBanner : undefined}
                    onSqlChange={(value) => patchSession(tab.id, { sql: value })}
                    onRun={() => void execute(tab.id, tabInstance.id, database, session.sql)}
                    onLoadSample={() =>
                      void handleLoadSalesSample(tab.id, tabInstance.id, database)
                    }
                    onPreviewTable={(schema, table) =>
                      handleRunSql(
                        tab.id,
                        tabInstance.id,
                        database,
                        previewTableSql(schema, table),
                      )
                    }
                    onApplyQuery={(text) =>
                      handleRunSql(tab.id, tabInstance.id, database, text)
                    }
                    onStart={() => void handleLifecycle("start", tabInstance)}
                    onRestart={() => void handleRestart(tabInstance)}
                    onStop={() => void handleLifecycle("stop", tabInstance)}
                  />
                </div>
              );
            })}
          </Suspense>
        )}

        {!showConsole && (
          <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-3.5 px-4 pb-11 pt-7">
            {errorBanner}
            {overview === null ? (
              loadError ? (
                <div className="flex flex-col items-center justify-center gap-3 px-5 py-24 text-center text-sm text-muted-foreground">
                  <WarningCircleIcon size={22} aria-hidden="true" />
                  <p className="max-w-[64ch] whitespace-pre-wrap break-words">{loadError}</p>
                  <Button variant="secondary" onClick={() => void refresh()}>
                    Try again
                  </Button>
                </div>
              ) : (
                <HubSkeleton />
              )
            ) : !engine ? (
              <div className="px-5 py-24 text-center text-sm text-muted-foreground">
                No engines configured.
              </div>
            ) : (
              <Suspense fallback={<HubSkeleton />}>
                <HubView
                  liveEngine={engine}
                  instance={instance}
                  installing={installing}
                  progress={progress}
                  onInstall={() => void handleInstall(engine)}
                  onOpen={() =>
                    instance && openDatabaseTab(instance, instance.connection.database)
                  }
                />
              </Suspense>
            )}
          </div>
        )}

        {engine && instance && (
          <AlertDialog open={confirmUninstall} onOpenChange={setConfirmUninstall}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle className="text-lg text-primary">
                  Uninstall {engine.name}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Stops the server and deletes all databases, the cluster and the downloaded{" "}
                  {engine.name} binaries. This cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel variant="secondary">Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={(event) => {
                    event.preventDefault();
                    void handleUninstall(engine.id);
                  }}
                >
                  Uninstall
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </main>

      <NotificationBar
        entries={activity}
        onInspect={handleInspectActivity}
        onMarkRead={markActivityRead}
        onClear={() => setActivity([])}
      />

      <Dialog
        open={newDatabaseTarget !== null}
        onOpenChange={(open) => {
          if (!open && !creatingDatabase) setNewDatabaseTarget(null);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle className="text-lg text-primary">New database</DialogTitle>
            <DialogDescription>
              Creates a database on {newDatabaseTarget?.connection.host}:
              {newDatabaseTarget?.connection.port} and opens it in a new tab.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void handleCreateDatabase();
            }}
          >
            <Input
              autoFocus
              value={newDatabaseName}
              onChange={(event) => setNewDatabaseName(event.target.value)}
              placeholder="my_database"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              disabled={creatingDatabase}
              aria-label="Database name"
              aria-invalid={newDatabaseError ? true : undefined}
              className="h-10 rounded-xl border-0 bg-muted px-3 font-mono text-[13px] shadow-xs md:text-[13px]"
            />
            {newDatabaseError && (
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-destructive">
                {newDatabaseError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setNewDatabaseTarget(null)}
                disabled={creatingDatabase}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={creatingDatabase || newDatabaseName.trim().length === 0}
              >
                {creatingDatabase ? "Creating…" : "Create database"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
