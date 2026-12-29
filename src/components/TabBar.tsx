import { useCallback, useState } from "react";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { DatabaseIcon } from "@phosphor-icons/react/dist/csr/Database";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { api, errorMessage } from "@/lib/api";
import { CARD_PALETTES, CATALOG, type CatalogEntry } from "@/lib/catalog";
import { LIST_DATABASES_SQL, parseDatabases } from "@/lib/sql";
import { cn } from "@/lib/utils";
import type { EngineInfo, InstanceInfo } from "@/lib/types";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface WorkspaceTab {
  id: string;
  kind: "hub" | "database";
  title: string;
  /** Instance shown by a database tab. Absent for the hub tab. */
  instanceId?: string;
  /** Engine id (e.g. "postgresql") used to color the tab icon by database type. */
  engineId?: string;
  /** Database a database tab is connected to. */
  database?: string;
}

/** How many placeholder engines are listed before collapsing the rest into "N+ others". */
const MAX_NOT_DOWNLOADED = 3;

function entryMatches(entry: CatalogEntry, query: string): boolean {
  const haystack = [entry.name, entry.description, ...entry.tags.map((tag) => tag.label)]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

interface TabBarProps {
  tabs: WorkspaceTab[];
  activeTabId: string;
  liveEngine: EngineInfo | null;
  instance: InstanceInfo | null;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onOpenDatabase: (instance: InstanceInfo, database: string) => void;
  onNewDatabase: (instance: InstanceInfo) => void;
  onGoToHub: () => void;
}

type MenuView = "engines" | "postgres";

/**
 * Chrome-style tab strip pinned to the top edge: the Database Hub is always the first,
 * pinned tab on the far left, database tabs follow, and "+" opens the new-tab menu.
 */
export function TabBar({
  tabs,
  activeTabId,
  liveEngine,
  instance,
  onSelect,
  onClose,
  onOpenDatabase,
  onNewDatabase,
  onGoToHub,
}: TabBarProps) {
  const [databases, setDatabases] = useState<string[] | null>(null);
  const [databasesLoading, setDatabasesLoading] = useState(false);
  const [databasesError, setDatabasesError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [menuView, setMenuView] = useState<MenuView>("engines");

  const loadDatabases = useCallback(async (instanceId: string) => {
    setDatabasesLoading(true);
    setDatabasesError(null);
    try {
      const result = await api.query(instanceId, LIST_DATABASES_SQL);
      setDatabases(parseDatabases(result));
    } catch (err) {
      setDatabases(null);
      setDatabasesError(errorMessage(err));
    } finally {
      setDatabasesLoading(false);
    }
  }, []);

  const query = search.trim().toLowerCase();
  const searching = query.length > 0;
  const postgresEntry = CATALOG.find((entry) => entry.id === "postgresql");
  const mockEntries = CATALOG.filter((entry) => entry.id !== "postgresql");
  const matchedMocks = searching
    ? mockEntries.filter((entry) => entryMatches(entry, query))
    : mockEntries;
  const shownMocks = searching ? matchedMocks : matchedMocks.slice(0, MAX_NOT_DOWNLOADED);
  const remainingMocks = searching ? 0 : mockEntries.length - shownMocks.length;
  const showPostgres = postgresEntry
    ? !searching || entryMatches(postgresEntry, query)
    : false;
  const noResults = searching && !showPostgres && shownMocks.length === 0;
  const PostgresIcon = postgresEntry?.icon ?? DatabaseIcon;

  return (
    <nav
      aria-label="Workspace tabs"
      className="flex h-11 shrink-0 items-end bg-[#d3c9b6] pl-2 pr-3"
    >
      <div
        role="tablist"
        aria-label="Open workspaces"
        className="flex min-w-0 items-end overflow-x-auto overflow-y-hidden"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeTabId;
          const prevActive = index > 0 && tabs[index - 1].id === activeTabId;
          const engineEntry =
            tab.kind === "database" && tab.engineId
              ? CATALOG.find((entry) => entry.id === tab.engineId)
              : undefined;
          const iconColor =
            tab.kind === "database" && engineEntry
              ? CARD_PALETTES[engineEntry.family].ink
              : undefined;
          const isLive =
            tab.kind === "database" &&
            Boolean(instance) &&
            tab.instanceId === instance?.id &&
            instance?.status === "running";
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={tab.title}
              onClick={() => onSelect(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(tab.id);
                }
              }}
              onAuxClick={(event) => {
                if (event.button === 1 && tab.kind === "database") {
                  event.preventDefault();
                  onClose(tab.id);
                }
              }}
              className={cn(
                "group relative flex h-9 w-44 shrink-0 cursor-pointer items-center gap-2 rounded-t-[10px] pl-3 text-[12.5px] transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/40",
                tab.kind === "database" ? "pr-1.5" : "pr-4",
                active
                  ? "bg-background font-medium text-primary"
                  : "font-normal text-muted-foreground hover:bg-white/50",
              )}
            >
              {/* Divider between adjacent inactive tabs, like Chrome */}
              {index > 0 && !active && !prevActive && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-0 h-4 w-px -translate-y-1/2 bg-black/15 group-hover:opacity-0"
                />
              )}
              {/* Favicon: hub stays navy; live database tabs blink slowly in their type color, dead ones go gray */}
              <span
                className={cn(
                  "grid size-[18px] shrink-0 place-items-center rounded-[30%] text-primary-foreground [corner-shape:squircle]",
                  tab.kind === "hub"
                    ? "bg-primary"
                    : isLive
                      ? "tab-icon-live"
                      : "bg-muted-foreground/40",
                )}
                style={
                  isLive && iconColor
                    ? { backgroundColor: iconColor }
                    : undefined
                }
              >
                {tab.kind === "hub" ? (
                  <SquaresFourIcon size={11} weight="fill" aria-hidden="true" />
                ) : (
                  <DatabaseIcon size={12} weight="light" aria-hidden="true" />
                )}
              </span>
              <span
                className={cn(
                  "truncate",
                  tab.kind === "database" && "font-mono font-bold uppercase",
                )}
              >
                {tab.title}
              </span>
              {tab.kind === "database" && (
                <button
                  type="button"
                  aria-label={`Close ${tab.title} tab`}
                  title="Close tab"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(tab.id);
                  }}
                  className={cn(
                    "ml-auto grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-all hover:bg-black/10",
                    active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                  )}
                >
                  <XIcon size={11} weight="bold" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <DropdownMenu
        onOpenChange={(open) => {
          if (open) {
            if (instance) void loadDatabases(instance.id);
          } else {
            setMenuView("engines");
            setSearch("");
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="New tab"
            title="New tab"
            className="mb-1 ml-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-white/50 data-[state=open]:bg-white/60"
          >
            <PlusIcon size={16} weight="bold" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={6}
          className="max-h-[420px] w-64 rounded-xl p-1.5 shadow-xs ring-0"
        >
          {menuView === "postgres" ? (
            <>
              {/* Back row: clicking PostgreSQL drills into its databases, this returns to engines */}
              <DropdownMenuItem
                onSelect={(event) => {
                  event.preventDefault();
                  setMenuView("engines");
                }}
                className="gap-2 rounded-lg px-2 py-1.5 text-[13px]"
              >
                <ArrowLeftIcon size={14} weight="bold" aria-hidden="true" />
                <span className="flex-1 truncate font-medium">PostgreSQL</span>
                {liveEngine && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    v{liveEngine.version}
                  </span>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="-mx-1.5 my-1 h-px bg-black/10" />

              {!instance ? (
                <>
                  <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                    Not installed yet
                  </DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={onGoToHub}
                    className="gap-2 rounded-lg px-2 py-1.5 text-[13px]"
                  >
                    <SquaresFourIcon size={14} aria-hidden="true" />
                    Open Database Hub
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuLabel className="px-2 pt-1 pb-1 font-mono text-[10.5px] font-medium tracking-[0.02em] text-muted-foreground">
                    {instance.connection.host}:{instance.connection.port}
                  </DropdownMenuLabel>
                  {databasesLoading && (
                    <DropdownMenuItem disabled className="rounded-lg px-2 py-1.5 text-[13px]">
                      Loading…
                    </DropdownMenuItem>
                  )}
                  {!databasesLoading && databasesError && (
                    <DropdownMenuItem
                      disabled
                      className="rounded-lg px-2 py-1.5 text-[13px] whitespace-normal"
                    >
                      {instance.status === "running" ? databasesError : "Server is not running"}
                    </DropdownMenuItem>
                  )}
                  {!databasesLoading &&
                    !databasesError &&
                    databases?.map((name) => (
                      <DropdownMenuItem
                        key={name}
                        onClick={() => onOpenDatabase(instance, name)}
                        className="gap-2 rounded-lg px-2 py-1.5"
                      >
                        <DatabaseIcon
                          size={14}
                          weight="regular"
                          className="text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="truncate font-mono text-[12.5px]">{name}</span>
                      </DropdownMenuItem>
                    ))}
                  {!databasesLoading && !databasesError && databases?.length === 0 && (
                    <DropdownMenuItem disabled className="rounded-lg px-2 py-1.5 text-[13px]">
                      No databases
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator className="-mx-1.5 my-1 h-px bg-black/10" />
                  <DropdownMenuItem
                    disabled={instance.status !== "running"}
                    onClick={() => onNewDatabase(instance)}
                    className="gap-2 rounded-lg px-2 py-1.5 text-[13px]"
                  >
                    <PlusIcon size={14} weight="bold" aria-hidden="true" />
                    New database…
                  </DropdownMenuItem>
                </>
              )}
            </>
          ) : (
            <>
              {/* Search lives inside the menu and filters engines by name, description and tags */}
              <div className="px-0.5 pt-0.5 pb-1.5">
                <div className="relative">
                  <MagnifyingGlassIcon
                    size={13}
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    onKeyDown={(event) => {
                      // Let Escape close the menu; keep every other key inside the search field.
                      if (event.key !== "Escape") event.stopPropagation();
                    }}
                    placeholder="Search databases…"
                    aria-label="Search databases"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="h-8 rounded-lg border-0 bg-muted pr-7 pl-7 text-[12.5px] shadow-none focus-visible:ring-2 focus-visible:ring-ring/30 md:text-[12.5px]"
                  />
                  {searching && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearch("")}
                      className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-black/10"
                    >
                      <XIcon size={11} weight="bold" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {noResults && (
                <div className="px-2 py-2 text-[12.5px] text-muted-foreground">
                  No databases found.
                </div>
              )}

              {showPostgres && (
                <DropdownMenuItem
                  onSelect={(event) => {
                    // Keep the menu open and switch it to the PostgreSQL database list.
                    event.preventDefault();
                    setMenuView("postgres");
                    if (instance) void loadDatabases(instance.id);
                  }}
                  className="gap-2.5 rounded-lg px-2 py-1.5"
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-[30%] bg-primary text-primary-foreground [corner-shape:squircle]">
                    <PostgresIcon size={13} weight="light" aria-hidden="true" />
                  </span>
                  <span className="flex-1 truncate text-[13px] font-medium">PostgreSQL</span>
                  {liveEngine && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      v{liveEngine.version}
                    </span>
                  )}
                  <CaretRightIcon size={13} className="text-muted-foreground" aria-hidden="true" />
                </DropdownMenuItem>
              )}

              {shownMocks.length > 0 && showPostgres && (
                <DropdownMenuSeparator className="-mx-1.5 my-1 h-px bg-black/10" />
              )}
              {shownMocks.length > 0 && (
                <DropdownMenuLabel className="px-2 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                  Not downloaded
                </DropdownMenuLabel>
              )}
              {shownMocks.map((entry) => {
                const Icon = entry.icon;
                return (
                  <DropdownMenuItem
                    key={entry.id}
                    disabled
                    className="gap-2.5 rounded-lg px-2 py-1.5 opacity-45"
                  >
                    <span className="grid size-5 shrink-0 place-items-center rounded-[30%] bg-muted-foreground/35 text-white [corner-shape:squircle]">
                      <Icon size={11} weight="light" aria-hidden="true" />
                    </span>
                    <span className="text-[13px] font-medium">{entry.name}</span>
                  </DropdownMenuItem>
                );
              })}
              {remainingMocks > 0 && (
                <DropdownMenuItem
                  onClick={onGoToHub}
                  className="mt-0.5 gap-2 rounded-lg px-2 py-1.5 text-[13px]"
                >
                  <span className="font-mono text-xs text-muted-foreground">
                    {remainingMocks}+
                  </span>
                  <span className="flex-1">others</span>
                  <span className="text-[11px] text-muted-foreground">Database Hub</span>
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}
