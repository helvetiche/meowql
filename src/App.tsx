import { useCallback, useEffect, useState } from "react";
import { WarningCircleIcon, XCircleIcon } from "@phosphor-icons/react";
import { api, errorMessage } from "@/lib/api";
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
import { HubSkeleton, HubView } from "@/components/HubView";
import { ConsoleView } from "@/components/ConsoleView";
import { TabBar, type WorkspaceTab } from "@/components/TabBar";

const DEFAULT_SQL = "SELECT version();";
const HUB_TAB: WorkspaceTab = { id: "hub", kind: "hub", title: "Database Hub" };
// Quoted identifiers allow anything, but lowercase snake_case keeps URLs and tabs predictable.
const VALID_DATABASE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

type Busy = null | "install" | "start" | "stop" | "query" | "uninstall";

interface TabSession {
  sql: string;
  result: QueryResult | null;
  queryError: string | null;
}

const EMPTY_SESSION: TabSession = { sql: DEFAULT_SQL, result: null, queryError: null };

const databaseTabId = (instanceId: string, database: string) => `db:${instanceId}:${database}`;

export default function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tabs, setTabs] = useState<WorkspaceTab[]>([HUB_TAB]);
  const [activeTabId, setActiveTabId] = useState<string>(HUB_TAB.id);
  const [sessions, setSessions] = useState<Record<string, TabSession>>({});
  const [busy, setBusy] = useState<Busy>(null);
  const [progress, setProgress] = useState<RuntimeEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [newDatabaseTarget, setNewDatabaseTarget] = useState<InstanceInfo | null>(null);
  const [newDatabaseName, setNewDatabaseName] = useState("");
  const [newDatabaseError, setNewDatabaseError] = useState<string | null>(null);
  const [creatingDatabase, setCreatingDatabase] = useState(false);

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
      } catch (err) {
        setSessions((prev) => ({
          ...prev,
          [tabId]: { ...(prev[tabId] ?? EMPTY_SESSION), result: null, queryError: errorMessage(err) },
        }));
      } finally {
        setBusy(null);
      }
    },
    [],
  );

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

  /** Opens (or focuses) a tab connected to one database of an instance. */
  function openDatabaseTab(target: InstanceInfo, database: string) {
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
    const hasResult = Boolean(existing?.result) || Boolean(existing?.queryError);
    if (target.status === "running" && !hasResult) {
      void execute(id, target.id, database, DEFAULT_SQL);
    }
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
      await api.query(target.id, `CREATE DATABASE "${name}";`);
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
  const activeInstance =
    activeTab.kind === "database" && overview
      ? (overview.instances.find((item) => item.id === activeTab.instanceId) ?? null)
      : null;
  const showConsole = activeTab.kind === "database" && activeInstance !== null;
  const activeDatabase = activeTab.database ?? activeInstance?.connection.database ?? "";
  const activeSession = sessions[activeTab.id] ?? EMPTY_SESSION;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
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

      <main className="app-backdrop min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-3.5 px-4 pb-11 pt-7">
          {error && (
            <div
              className="flex items-start gap-2.5 rounded-2xl bg-destructive-soft px-4 py-3 text-sm text-destructive-ink"
              role="alert"
            >
              <WarningCircleIcon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{error}</span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setError(null)}
                className="shrink-0 cursor-pointer rounded-md p-0.5 opacity-70 transition-opacity hover:opacity-100"
              >
                <XCircleIcon size={18} aria-hidden="true" />
              </button>
            </div>
          )}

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
          ) : showConsole && activeInstance ? (
            <ConsoleView
              engineName={engine.name}
              instance={activeInstance}
              database={activeDatabase}
              busy={busy}
              sql={activeSession.sql}
              result={activeSession.result}
              queryError={activeSession.queryError}
              onSqlChange={(value) => patchSession(activeTab.id, { sql: value })}
              onRun={() =>
                void execute(activeTab.id, activeInstance.id, activeDatabase, activeSession.sql)
              }
              onStart={() => void handleLifecycle("start", activeInstance)}
              onStop={() => void handleLifecycle("stop", activeInstance)}
              onUninstall={() => setConfirmUninstall(true)}
            />
          ) : (
            <HubView
              liveEngine={engine}
              instance={instance}
              installing={installing}
              progress={progress}
              onInstall={() => void handleInstall(engine)}
              onOpen={() => instance && openDatabaseTab(instance, instance.connection.database)}
            />
          )}
        </div>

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
