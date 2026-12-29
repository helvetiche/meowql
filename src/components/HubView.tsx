import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowCounterClockwiseIcon,
  ArrowRightIcon,
  CaretDownIcon,
  ChartBarIcon,
  CheckIcon,
  ColumnsIcon,
  CubeIcon,
  DownloadIcon,
  FileTextIcon,
  FunnelSimpleIcon,
  GraphIcon,
  KeyIcon,
  ListIcon,
  MagnifyingGlassIcon,
  SortAscendingIcon,
  SortDescendingIcon,
  SquaresFourIcon,
  TableIcon,
  TextAaIcon,
  WaveformIcon,
  type Icon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  CATALOG,
  type CatalogEntry,
  type EngineFamily,
  type EngineTag,
  type TagTone,
} from "@/lib/catalog";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  EngineInfo,
  InstanceInfo,
  RuntimeEvent,
  Stage,
} from "@/lib/types";

// Installation stages in order; used only to turn per-stage progress into one overall bar.
const STAGES: Stage[] = [
  "downloading",
  "verifying",
  "extracting",
  "initializing",
  "configuring",
  "starting",
];

function stageIndex(stage: Stage): number {
  if (stage === "ready") return STAGES.length - 1;
  return STAGES.indexOf(stage);
}

// Solid, desaturated mid-tone pills with cream text (not light tints, not neon).
const TAG_TONES: Record<TagTone, string> = {
  blue: "bg-[#4a6588] text-[#f4f1ea]",
  green: "bg-[#4c7a5c] text-[#f4f1ea]",
  purple: "bg-[#6f5f96] text-[#f6f2fb]",
  amber: "bg-[#85642f] text-[#fbf5e8]",
  rose: "bg-[#9c5d63] text-[#fbf2f0]",
  teal: "bg-[#3f7370] text-[#f4f1ea]",
};

// Muted gradients: darker bottom-left, slightly brighter top-right for a soft shine.
// `ink` matches the bottom-left stop and is used as text color on white buttons.
export const CARD_PALETTES: Record<EngineFamily, { gradient: string; ink: string }> = {
  relational: {
    gradient: "bg-linear-to-tr from-[#522a2d] via-[#653539] to-[#7a4145]",
    ink: "#522a2d",
  },
  document: {
    gradient: "bg-linear-to-tr from-[#243a2c] via-[#304a38] to-[#3d5c46]",
    ink: "#243a2c",
  },
  vector: {
    gradient: "bg-linear-to-tr from-[#332e4f] via-[#423c63] to-[#524a78]",
    ink: "#332e4f",
  },
  keyValue: {
    gradient: "bg-linear-to-tr from-[#4d3819] via-[#604623] to-[#73552c]",
    ink: "#4d3819",
  },
  analytics: {
    gradient: "bg-linear-to-tr from-[#223348] via-[#2c435b] to-[#37536f]",
    ink: "#223348",
  },
  wideColumn: {
    gradient: "bg-linear-to-tr from-[#4a3321] via-[#5d402a] to-[#705035]",
    ink: "#4a3321",
  },
  graph: {
    gradient: "bg-linear-to-tr from-[#1f403c] via-[#29524d] to-[#356660]",
    ink: "#1f403c",
  },
  timeSeries: {
    gradient: "bg-linear-to-tr from-[#213b45] via-[#2b4c59] to-[#365e6e]",
    ink: "#213b45",
  },
};

const FAMILY_LABELS: Record<EngineFamily, string> = {
  relational: "Relational",
  document: "Document",
  vector: "Vector",
  keyValue: "Key-value",
  analytics: "Analytics",
  wideColumn: "Wide-column",
  graph: "Graph",
  timeSeries: "Time-series",
};

const FAMILY_ICONS: Record<EngineFamily, Icon> = {
  relational: TableIcon,
  document: FileTextIcon,
  vector: CubeIcon,
  keyValue: KeyIcon,
  analytics: ChartBarIcon,
  wideColumn: ColumnsIcon,
  graph: GraphIcon,
  timeSeries: WaveformIcon,
};

const FAMILY_DESCRIPTIONS: Record<EngineFamily, string> = {
  relational:
    "Structured tables with strict schemas, ACID transactions, and SQL queries. A dependable default for transactional and general-purpose applications.",
  document:
    "Flexible JSON-like documents stored without rigid schemas. Great for evolving content, catalogs, and application data with varying shapes.",
  vector:
    "Stores embeddings and finds semantically similar items. Built for AI retrieval, recommendations, and similarity search.",
  keyValue:
    "Simple key-to-value storage kept fast and often in memory. Ideal for caching, sessions, queues, and low-latency lookups.",
  analytics:
    "Column-oriented engines built for scanning and aggregating large datasets. Suited to OLAP reporting, dashboards, and data exploration.",
  wideColumn:
    "Rows partitioned across many nodes with dynamic columns per row. Designed for massive write-heavy datasets and horizontal scale.",
  graph:
    "Stores entities as nodes and relationships as edges. Natural fit for connected data, recommendations, and path traversal queries.",
  timeSeries:
    "Optimized for timestamped measurements written continuously and queried by time range. Built for metrics, monitoring, and IoT feeds.",
};

type SortKey = "default" | "az" | "za" | "sizeAsc" | "sizeDesc";

const SORT_OPTIONS: { value: SortKey; label: string; icon: Icon }[] = [
  { value: "default", label: "Default order", icon: ListIcon },
  { value: "az", label: "Name: A – Z", icon: TextAaIcon },
  { value: "za", label: "Name: Z – A", icon: TextAaIcon },
  { value: "sizeAsc", label: "Size: smallest first", icon: SortAscendingIcon },
  { value: "sizeDesc", label: "Size: largest first", icon: SortDescendingIcon },
];

const TYPE_OPTIONS: {
  value: "all" | EngineFamily;
  label: string;
  color?: string;
  icon: Icon;
  count: number;
}[] = [
  { value: "all", label: "All types", icon: SquaresFourIcon, count: CATALOG.length },
  ...(Object.keys(FAMILY_LABELS) as EngineFamily[]).map((family) => ({
    value: family,
    label: FAMILY_LABELS[family],
    color: CARD_PALETTES[family].ink,
    icon: FAMILY_ICONS[family],
    count: CATALOG.filter((entry) => entry.family === family).length,
  })),
];

function sortEntries(entries: CatalogEntry[], sort: SortKey): CatalogEntry[] {
  if (sort === "default") return entries;
  const sorted = [...entries];
  if (sort === "az") sorted.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort === "za") sorted.sort((a, b) => b.name.localeCompare(a.name));
  else if (sort === "sizeAsc") sorted.sort((a, b) => a.sizeBytes - b.sizeBytes);
  else sorted.sort((a, b) => b.sizeBytes - a.sizeBytes);
  return sorted;
}

const CARD_CLASS =
  "card-enter gap-3 text-white shadow-[0_10px_24px_-8px_rgba(19,35,61,0.35),0_2px_6px_-1px_rgba(19,35,61,0.2),inset_0_1px_0_rgba(255,255,255,0.2)] [transform:translateZ(0)]";
const CARD_BUTTON =
  "h-10 w-full text-[13px] bg-white text-[color:var(--card-ink)] hover:bg-white/90 disabled:opacity-100";

interface HubViewProps {
  liveEngine: EngineInfo;
  instance: InstanceInfo | null;
  installing: boolean;
  progress: RuntimeEvent | null;
  onInstall: () => void;
  onOpen: () => void;
}

export function HubView({
  liveEngine,
  instance,
  installing,
  progress,
  onInstall,
  onOpen,
}: HubViewProps) {
  const currentStage = installing && progress ? stageIndex(progress.stage) : -1;
  const finished = installing && progress?.stage === "ready";
  const fraction = finished
    ? 1
    : Math.min(Math.max(progress?.percent ?? 0, 0), 100) / 100;
  const overall =
    installing && currentStage >= 0
      ? ((currentStage + fraction) / STAGES.length) * 100
      : 0;

  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<"all" | EngineFamily>("all");
  const [sort, setSort] = useState<SortKey>("default");
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterMounted, setFilterMounted] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);

  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestMounted, setSuggestMounted] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const searchRef = useRef<HTMLDivElement>(null);

  function toggleFilter() {
    if (filterOpen) {
      setFilterOpen(false);
    } else {
      setFilterMounted(true);
      setFilterOpen(true);
    }
  }

  useEffect(() => {
    if (suggestOpen) setSuggestMounted(true);
  }, [suggestOpen]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!searchRef.current?.contains(event.target as Node)) {
        setSuggestOpen(false);
        setActiveSuggestion(-1);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (!filterOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (!filterRef.current?.contains(event.target as Node)) setFilterOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setFilterOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [filterOpen]);

  const needles = query.trim().toLowerCase();
  const visible = CATALOG.filter((entry) => {
    if (family !== "all" && entry.family !== family) return false;
    if (!needles) return true;
    return [
      entry.name,
      entry.description,
      FAMILY_LABELS[entry.family],
      ...entry.tags.map((tag) => tag.label),
    ]
      .join(" ")
      .toLowerCase()
      .includes(needles);
  });
  const suggestions = needles ? visible.slice(0, 8) : [];

  function handleQueryChange(value: string) {
    setQuery(value);
    setActiveSuggestion(-1);
    setSuggestOpen(value.trim().length > 0);
  }

  function chooseSuggestion(entry: CatalogEntry) {
    setQuery(entry.name);
    setSuggestOpen(false);
    setActiveSuggestion(-1);
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setSuggestOpen(false);
      setActiveSuggestion(-1);
      return;
    }
    if (suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSuggestOpen(true);
      setActiveSuggestion((index) => (index + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSuggestOpen(true);
      setActiveSuggestion((index) =>
        index <= 0 ? suggestions.length - 1 : index - 1,
      );
    } else if (event.key === "Enter" && suggestOpen && activeSuggestion >= 0) {
      event.preventDefault();
      chooseSuggestion(suggestions[activeSuggestion]);
    }
  }

  const grouped = (Object.keys(FAMILY_LABELS) as EngineFamily[])
    .map((family) => ({
      family,
      label: FAMILY_LABELS[family],
      entries: sortEntries(
        visible.filter((entry) => entry.family === family),
        sort,
      ),
    }))
    .filter((group) => group.entries.length > 0);

  // Stagger index in display order so cards fade in one after another across groups.
  const cardOrder = new Map<string, number>();
  grouped.forEach((group) =>
    group.entries.forEach((entry) => cardOrder.set(entry.id, cardOrder.size)),
  );

  const activeCount = (family !== "all" ? 1 : 0) + (sort !== "default" ? 1 : 0);
  const hasActiveFilters = activeCount > 0;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center gap-3">
        <div ref={searchRef} className="relative flex-1">
          <div className="group relative">
            <MagnifyingGlassIcon
              size={16}
              weight="bold"
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors duration-200 group-focus-within:text-primary"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => handleQueryChange(event.target.value)}
              onFocus={() => {
                if (query.trim().length > 0) setSuggestOpen(true);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search databases…"
              aria-label="Search databases"
              role="combobox"
              aria-expanded={suggestOpen}
              aria-controls="search-suggestions"
              aria-autocomplete="list"
              aria-activedescendant={
                suggestOpen && activeSuggestion >= 0
                  ? `search-suggestion-${activeSuggestion}`
                  : undefined
              }
              className="h-10 w-full rounded-xl border border-border bg-card pl-10 pr-3.5 text-sm font-medium text-foreground shadow-xs outline-none transition-all duration-200 placeholder:text-muted-foreground focus:-translate-y-px focus:border-ring focus:shadow-md focus:ring-2 focus:ring-ring/25"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 origin-left scale-x-0 rounded-full bg-primary transition-transform duration-300 ease-out group-focus-within:scale-x-100"
            />
          </div>

          {suggestMounted && (
            <div
              data-state={suggestOpen ? "open" : "closed"}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget && !suggestOpen) {
                  setSuggestMounted(false);
                }
              }}
              className="filter-panel absolute inset-x-0 top-[calc(100%+6px)] z-20 origin-top rounded-2xl border border-border bg-popover p-1.5 shadow-xl"
            >
              {suggestions.length === 0 ? (
                needles && (
                  <p className="px-3 py-3 text-sm font-normal text-muted-foreground">
                    No databases match “{query.trim()}”.
                  </p>
                )
              ) : (
                <ul
                  id="search-suggestions"
                  role="listbox"
                  aria-label="Database suggestions"
                  className="flex max-h-80 flex-col gap-0.5 overflow-y-auto"
                >
                  {suggestions.map((entry, index) => {
                    const EntryIcon = entry.icon;
                    const active = index === activeSuggestion;
                    return (
                      <li key={entry.id} role="presentation">
                        <button
                          id={`search-suggestion-${index}`}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseEnter={() => setActiveSuggestion(index)}
                          onClick={() => chooseSuggestion(entry)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left font-medium transition-colors",
                            active ? "bg-secondary" : "hover:bg-secondary/60",
                          )}
                        >
                          <span
                            className="grid size-8 shrink-0 place-items-center rounded-[30%] text-white [corner-shape:squircle]"
                            style={{ backgroundColor: CARD_PALETTES[entry.family].ink }}
                          >
                            <EntryIcon size={15} weight="light" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {entry.name}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {FAMILY_LABELS[entry.family]} · {entry.description}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-bold text-muted-foreground">
                            v{entry.version}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>

        <div ref={filterRef} className="relative">
          <button
            type="button"
            onClick={toggleFilter}
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            className="flex h-10 min-w-44 cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-xs outline-none transition-colors hover:bg-secondary focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
          >
            <FunnelSimpleIcon
              size={16}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-muted-foreground"
            />
            <span className="flex-1 truncate text-left">Filter &amp; sort</span>
            {hasActiveFilters && (
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary font-mono text-[10px] font-bold text-primary-foreground">
                {activeCount}
              </span>
            )}
            <CaretDownIcon
              size={14}
              weight="bold"
              aria-hidden="true"
              className={cn(
                "shrink-0 text-muted-foreground transition-transform",
                filterOpen && "rotate-180",
              )}
            />
          </button>

          {filterMounted && (
            <div
              role="dialog"
              aria-label="Filter and sort databases"
              data-state={filterOpen ? "open" : "closed"}
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget && !filterOpen) {
                  setFilterMounted(false);
                }
              }}
              className="filter-panel absolute right-0 top-[calc(100%+6px)] z-20 w-[34rem] max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-popover p-2 shadow-xl"
            >
              <div className="grid max-h-[70vh] grid-cols-1 overflow-y-auto sm:grid-cols-[1fr_1.15fr]">
                <div className="flex flex-col gap-0.5 sm:border-r sm:border-border sm:pr-1.5">
                  <p
                    id="sort-heading"
                    className="px-2.5 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Sort by
                  </p>
                  <div
                    role="group"
                    aria-labelledby="sort-heading"
                    className="flex flex-col gap-0.5"
                  >
                    {SORT_OPTIONS.map((option) => {
                      const selected = option.value === sort;
                      const OptionIcon = option.icon;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSort(option.value)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-secondary",
                            selected && "bg-secondary",
                          )}
                        >
                          <OptionIcon
                            size={15}
                            weight="bold"
                            aria-hidden="true"
                            className="shrink-0 text-muted-foreground"
                          />
                          <span className="flex-1 truncate">{option.label}</span>
                          {selected && (
                            <CheckIcon size={14} weight="bold" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-0.5 sm:pl-1.5">
                  <p
                    id="type-heading"
                    className="px-2.5 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Database type
                  </p>
                  <div
                    role="group"
                    aria-labelledby="type-heading"
                    className="flex flex-col gap-0.5"
                  >
                    {TYPE_OPTIONS.map((option) => {
                      const selected = option.value === family;
                      const OptionIcon = option.icon;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setFamily(option.value)}
                          className={cn(
                            "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-secondary",
                            selected && "bg-secondary",
                          )}
                        >
                          <OptionIcon
                            size={15}
                            weight="bold"
                            aria-hidden="true"
                            className="shrink-0"
                            style={{
                              color: option.color ?? "var(--muted-foreground)",
                            }}
                          />
                          <span className="flex-1 truncate">{option.label}</span>
                          <span className="font-mono text-[11px] font-bold text-muted-foreground">
                            {option.count}
                          </span>
                          {selected && (
                            <CheckIcon size={14} weight="bold" aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-border px-2.5 pb-1 pt-2.5 text-xs font-medium text-muted-foreground">
                <span>
                  Showing{" "}
                  <span className="font-mono font-bold text-foreground">
                    {visible.length}
                  </span>{" "}
                  of{" "}
                  <span className="font-mono font-bold text-foreground">
                    {CATALOG.length}
                  </span>{" "}
                  databases
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFamily("all");
                    setSort("default");
                  }}
                  disabled={!hasActiveFilters}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <ArrowCounterClockwiseIcon size={13} weight="bold" aria-hidden="true" />
                  Reset
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {grouped.length === 0 ? (
        <p className="px-5 py-16 text-center text-sm text-muted-foreground">
          No databases match your search.
        </p>
      ) : (
        <div className="flex flex-col gap-7">
          {grouped.map((group) => {
            const FamilyIcon = FAMILY_ICONS[group.family];
            const ink = CARD_PALETTES[group.family].ink;
            const headingId = `family-${group.family}`;
            return (
              <section
                key={group.family}
                aria-labelledby={headingId}
                className="flex flex-col gap-3"
              >
                <header className="flex items-center gap-3 px-0.5">
                  <span
                    className="grid size-10 shrink-0 place-items-center rounded-[30%] text-white shadow-xs [corner-shape:squircle]"
                    style={{ backgroundColor: ink }}
                  >
                    <FamilyIcon size={20} weight="light" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2
                      id={headingId}
                      className="text-2xl font-medium leading-none tracking-tight"
                      style={{ color: ink }}
                    >
                      {group.label}
                    </h2>
                    <p className="text-sm font-normal leading-snug text-muted-foreground">
                      {FAMILY_DESCRIPTIONS[group.family]}
                    </p>
                  </div>
                </header>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {group.entries.map((entry) =>
                  entry.id === liveEngine.id ? (
                    <PostgresCard
                      key={entry.id}
                      index={cardOrder.get(entry.id) ?? 0}
                      entry={entry}
                      liveEngine={liveEngine}
                      instance={instance}
                      installing={installing}
                      progress={progress}
                      overall={overall}
                      onInstall={onInstall}
                      onOpen={onOpen}
                    />
                  ) : (
                    <MockEngineCard
                      key={entry.id}
                      index={cardOrder.get(entry.id) ?? 0}
                      entry={entry}
                    />
                  ),
                )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EngineTags({ tags }: { tags: EngineTag[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {tags.map((tag) => {
        const TagIcon = tag.icon;
        return (
          <span
            key={tag.label}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium leading-relaxed",
              TAG_TONES[tag.tone],
            )}
          >
            <TagIcon size={12} weight="bold" aria-hidden="true" />
            {tag.label}
          </span>
        );
      })}
    </div>
  );
}

function EngineHeader({
  entry,
  name,
  meta,
  featured = false,
}: {
  entry: CatalogEntry;
  name: string;
  meta: string;
  featured?: boolean;
}) {
  const Icon = entry.icon;
  return (
    <CardHeader className="flex flex-row items-start gap-3">
      <span
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-[30%] [corner-shape:squircle]",
          featured ? "bg-white/25 text-white" : "bg-white/15 text-white",
        )}
      >
        <Icon size={22} weight="light" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <CardTitle className="truncate text-lg font-extralight tracking-tight text-white">
          {name}
        </CardTitle>
        <CardDescription className="mt-0.5 font-mono text-xs font-bold text-white/75">{meta}</CardDescription>
      </div>
    </CardHeader>
  );
}

function MockEngineCard({ entry, index }: { entry: CatalogEntry; index: number }) {
  const palette = CARD_PALETTES[entry.family];
  return (
    <Card
      size="sm"
      style={
        {
          "--card-ink": palette.ink,
          animationDelay: `${index * 45}ms`,
        } as CSSProperties
      }
      className={cn(CARD_CLASS, palette.gradient)}
    >
      <EngineHeader
        entry={entry}
        name={entry.name}
        meta={`v${entry.version} · ${formatBytes(entry.sizeBytes)}`}
      />
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="font-mono text-xs font-bold leading-relaxed text-white/85">{entry.description}</p>
        <EngineTags tags={entry.tags} />
      </CardContent>
      <CardFooter>
        <Button
          variant="secondary"
          size="lg"
          className={CARD_BUTTON}
          disabled
        >
          Coming soon
        </Button>
      </CardFooter>
    </Card>
  );
}

function PostgresCard({
  entry,
  index,
  liveEngine,
  instance,
  installing,
  progress,
  overall,
  onInstall,
  onOpen,
}: {
  entry: CatalogEntry;
  index: number;
  liveEngine: EngineInfo;
  instance: InstanceInfo | null;
  installing: boolean;
  progress: RuntimeEvent | null;
  overall: number;
  onInstall: () => void;
  onOpen: () => void;
}) {
  const palette = CARD_PALETTES[entry.family];
  const meta = [
    `v${liveEngine.version}`,
    liveEngine.release ? formatBytes(liveEngine.release.size_bytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // Full archive size, shown next to the downloaded amount as "done / total MB".
  const totalBytes = progress?.bytes_total ?? liveEngine.release?.size_bytes ?? 0;
  // MB downloaded so far; once the download stage is over it stays at the full archive size.
  const downloadedBytes =
    progress?.stage === "downloading" ? (progress.bytes_done ?? 0) : progress ? totalBytes : 0;

  return (
    <Card
      size="sm"
      style={
        {
          "--card-ink": palette.ink,
          animationDelay: `${index * 45}ms`,
        } as CSSProperties
      }
      className={cn(CARD_CLASS, palette.gradient)}
    >
      <EngineHeader entry={entry} name={liveEngine.name} meta={meta} featured />

      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="font-mono text-xs font-bold leading-relaxed text-white/85">{entry.description}</p>
        <EngineTags tags={entry.tags} />
      </CardContent>

      <CardFooter>
        {installing ? (
          <InstallProgress
            downloadedBytes={downloadedBytes}
            totalBytes={totalBytes}
            percent={overall}
          />
        ) : instance ? (
          <Button size="lg" className={CARD_BUTTON} onClick={onOpen}>
            Open
            <ArrowRightIcon size={15} weight="bold" aria-hidden="true" />
          </Button>
        ) : liveEngine.release ? (
          <Button size="lg" className={CARD_BUTTON} onClick={onInstall}>
            <DownloadIcon size={16} weight="bold" aria-hidden="true" />
            Download
          </Button>
        ) : (
          <Button variant="secondary" size="lg" className={CARD_BUTTON} disabled>
            Not available
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

/**
 * The "installing" state of the Install button: downloaded / total megabytes in mono on the
 * left, and the percentage in mono on the right, wrapped by a circular progress ring.
 */
function InstallProgress({
  downloadedBytes,
  totalBytes,
  percent,
}: {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}) {
  const clamped = Math.min(Math.max(percent, 0), 100);
  const toMb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
  return (
    <div
      className="flex h-10 w-full items-center justify-between rounded-lg bg-white pl-3.5 pr-1 text-[color:var(--card-ink)]"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      aria-label="Installation progress"
    >
      <span className="font-mono text-xs font-bold tabular-nums">
        {toMb(downloadedBytes)} / {toMb(totalBytes)} MB
      </span>
      <span className="relative grid size-[34px] place-items-center">
        <CircularProgress value={clamped} />
        <span className="absolute font-mono text-[10px] font-bold leading-none tabular-nums">
          {Math.round(clamped)}%
        </span>
      </span>
    </div>
  );
}

/**
 * Loading placeholder that mirrors the hub layout: search + filter controls,
 * then category headers and engine card silhouettes.
 */
export function HubSkeleton() {
  return (
    <div role="status" aria-label="Loading databases" className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <div className="skeleton-shimmer h-10 flex-1 rounded-xl" />
        <div className="skeleton-shimmer h-10 w-44 rounded-xl" />
      </div>
      {[0, 1].map((section) => (
        <section key={section} aria-hidden="true" className="flex flex-col gap-3">
          <div className="flex items-center gap-3 px-0.5">
            <div className="skeleton-shimmer size-10 shrink-0 rounded-[30%] [corner-shape:squircle]" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="skeleton-shimmer h-5 w-36 rounded-md" />
              <div className="skeleton-shimmer h-3.5 w-full max-w-[34rem] rounded-md" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((card) => (
              <SkeletonCard key={card} />
            ))}
          </div>
        </section>
      ))}
      <span className="sr-only">Loading…</span>
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card p-4 shadow-xs">
      <div className="flex items-start gap-3">
        <div className="skeleton-shimmer size-11 shrink-0 rounded-[30%] [corner-shape:squircle]" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <div className="skeleton-shimmer h-4 w-28 rounded-md" />
          <div className="skeleton-shimmer h-3 w-24 rounded-md" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <div className="skeleton-shimmer h-3 w-full rounded-md" />
        <div className="skeleton-shimmer h-3 w-3/4 rounded-md" />
      </div>
      <div className="flex gap-1.5">
        <div className="skeleton-shimmer h-5 w-16 rounded-full" />
        <div className="skeleton-shimmer h-5 w-12 rounded-full" />
        <div className="skeleton-shimmer h-5 w-20 rounded-full" />
      </div>
      <div className="skeleton-shimmer h-10 w-full rounded-lg" />
    </div>
  );
}

function CircularProgress({ value }: { value: number }) {
  const size = 34;
  const stroke = 3;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - value / 100);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="-rotate-90"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        className="opacity-15"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className="transition-[stroke-dashoffset] duration-200 ease-linear"
      />
    </svg>
  );
}
