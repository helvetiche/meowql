# MeowQL

Self-contained database management for the desktop. Open MeowQL, click **Install PostgreSQL**, and run `SELECT version();` — no Docker, no separate installer, no environment variables, no terminal.

Built with **Tauri 2, Rust, React and TypeScript**.

## What works today

Milestone 1 ships PostgreSQL 18.7 on Windows x64, presented inside a store-style **download hub**:

- **Download hub** — a grid of database cards. PostgreSQL is the only engine backed by the runtime; MySQL, MariaDB, SQLite, MongoDB, Redis, Qdrant, Cassandra, ClickHouse, Neo4j, InfluxDB and DuckDB are placeholder catalog entries for the mockup, shown with a disabled "Coming soon" button.
- **One-click install** — click **Install** on the PostgreSQL card: it downloads the official EnterpriseDB portable build, streams it with progress, verifies the SHA-256 against the pinned official checksum, and extracts only the server runtime (`bin/`, `lib/`, `share/`; pgAdmin, StackBuilder, docs and headers are skipped — ~144 MB extracted instead of ~1 GB).
- **Managed local cluster** — `initdb` with a generated password, `scram-sha-256` authentication, loopback-only (`127.0.0.1`) access, port 5432 when free or an OS-assigned free port otherwise. The generated config is desktop-tuned: 32 MB shared buffers, 20 connections, 32 MB maintenance memory, at most 2 background/parallel workers, and JIT disabled.
- **Lifecycle** — start/stop with readiness polling and health checks, graceful stop when MeowQL exits, and adoption of a still-running server after an unclean exit. Retrying **Install** resumes after a partial failure.
- **Browser-style workspace tabs** — a Chrome-style tab strip at the very top with a pinned **Database Hub** tab on the far left and one closable tab per open database (closing a tab keeps the server running). The **`+`** button opens a searchable new-tab menu: PostgreSQL (with a click-through panel listing the server's real databases plus **New database…**, which creates a database and opens it in a new tab) and the not-yet-supported engines shown dimmed (3 listed, the rest collapsed into `N+ others` linking to the hub). Each tab keeps its own SQL text and results.
- **Data workspace** — the left rail lists the selected database's tables and views; clicking one previews up to 100 rows. A query bar above the results runs any SQL (`Enter`), a funnel button detects the table in the query, reads its columns and data types, and builds type-aware WHERE filters, and results render in a sortable data grid (NULLs shown distinctly) with an auto-chart view (KPI tiles, time trend, category breakdowns) and PostgreSQL error messages. A sample sales table can be loaded for a quick tour.
- **Clean uninstall** — stops the server and deletes the cluster data, binaries and cached archives.

macOS and Linux are not available yet: the catalog only has a verified artifact for Windows x64 and the UI says so on other platforms. Most of the runtime is already portable; adding a platform means adding a release entry in `catalog.rs` (plus tar.gz extraction if that distribution is not a zip).

## Architecture

```text
src-tauri/
  src/lib.rs                    Tauri shell: commands, event forwarding, exit hook
  crates/meowql-runtime/        Runtime manager crate (no Tauri dependency)
    src/manager.rs              RuntimeManager: paths, persisted state, op lock, install/start/stop/query
    src/engines/mod.rs          EngineRuntime trait (per-engine adapter contract)
    src/engines/postgres/       PostgreSQL adapter: binaries, initdb, config, process, SQL
    src/download.rs             Streaming download + incremental SHA-256 verification
    src/archive.rs              Filtered, traversal-safe zip extraction
    src/process.rs              Hidden console spawning (Windows), free loopback port
    src/store.rs                Atomic JSON state (instances.json)
    src/catalog.rs              Pinned engine catalog (PostgreSQL 18.7, EDB build 4)
    tests/postgres_e2e.rs       Full real-server lifecycle test (ignored by default)
src/                            React + TypeScript UI
  lib/api.ts, lib/types.ts      Typed bridge to Tauri commands/events
  lib/catalog.ts                Download-hub catalog (PostgreSQL + mock engines with tags)
  components/ui/                shadcn/ui components (Radix primitives, Tailwind CSS v4)
  components/HubView.tsx        Download-hub grid: real PostgreSQL card + mock engine cards
  components/TabBar.tsx         Chrome-style tab strip + "+" new-tab menu (search, engine panel)
  components/ConsoleView.tsx    Database workspace: results panel (data grid + auto charts)
  components/DatabaseSidebar.tsx  Edge-to-edge left rail: database header + actions, search, tables/views
  components/ResultTable.tsx    Sortable result grid (sticky header, type-aware cells)
  components/ResultChart.tsx    Auto visuals for a result set: KPIs, trend, donut/bar charts
  lib/sql.ts                    Shared explorer SQL (list databases/tables, preview query)
  lib/resultData.ts             Column inference + chart aggregation helpers (+ node test)
  index.css                     Tailwind entry, shadcn theme tokens
  App.tsx                       State, hub/console navigation, uninstall dialog
```

The runtime crate owns everything database-related and knows nothing about Tauri: the shell only translates its API into commands and forwards progress (`runtime:progress`) to the webview. Engine-specific behavior lives behind `EngineRuntime`; shared concerns (download/verify/extract, paths, free ports, state persistence, locking, events) live in the manager. The PostgreSQL adapter keeps a small pool of authenticated loopback connections (released after 60 s idle), so repeated queries skip the expensive per-query connect + process spawn. Query results stream from the server and are capped at 5,000 rows / 8 MB; hitting the cap cancels the remaining server query and requires a fresh connection for the next request.

### Adding another engine

1. Implement `EngineRuntime` in `src-tauri/crates/meowql-runtime/src/engines/<engine>/`, reusing the download, archive, process and store modules.
2. Register it in `RuntimeManager::new` and add its descriptor to `catalog::engines()`.
3. The manager and Tauri commands are already engine-agnostic (`install_engine(engineId)`, …). The UI currently renders the first catalog entry, so a second engine also needs an engine picker/instance list.

### Where data lives

- **Windows:** `%LOCALAPPDATA%\com.njdelponso.meowql\`
  - `engines\postgresql\18.7\` — extracted server binaries
  - `instances\<instance-id>\data\` — the PostgreSQL cluster (`postgres.log` sits next to `data`)
  - `instances.json` — instance records, including generated credentials
  - `cache\` — scratch space for downloads (the archive is deleted after a successful install)
- WebView2 keeps its own `EBWebView` folder in the same directory.

## Development

Prerequisites: Rust stable with the MSVC toolchain on Windows, Node.js 20+, and the WebView2 runtime (preinstalled on Windows 10/11).

```sh
npm install
npm run tauri dev       # run the desktop app
npm run tauri build     # build release binaries / installers
npm run build           # type-check + build the frontend only
```

### Tests

```sh
cd src-tauri
cargo test -p meowql-runtime --lib                                        # unit tests (fast, offline)
cargo test -p meowql-runtime --test postgres_e2e -- --ignored --nocapture # real PostgreSQL, ~70 s, downloads ~390 MB
```

To run the E2E test against a pre-downloaded archive (its checksum is still verified): set `MEOWQL_E2E_ARCHIVE` to the zip path. Set `MEOWQL_E2E_DIR` to choose the scratch data directory.

## Security notes

- Downloads come only from the catalog's HTTPS URL and are accepted only when their SHA-256 matches the pinned digest (taken from EDB's published `.sha256` file next to the archive).
- Archive entries are validated against path traversal; only `pgsql/bin`, `pgsql/lib`, `pgsql/share` and root license texts are extracted.
- The cluster listens on `127.0.0.1` only, requires `scram-sha-256` for connections, uses a generated 256-bit password passed to `initdb` through a temporary file (deleted immediately), and never puts passwords on a command line.
- The generated password is stored in `instances.json` in the per-user local app data folder because MeowQL needs it to reconnect; anyone who can read your user profile can read it.
- Child tools (`initdb`, `pg_ctl`, `postgres`) start with `CREATE_NO_WINDOW`, so no console windows flash.

## Known limits / next steps

- Windows x64 only for now (PostgreSQL 18.7). Catalog updates are code changes: bump URL, build number, SHA-256 and size.
- The hub's non-PostgreSQL cards are mock data: their versions, sizes, descriptions and tags are placeholders, and their "Coming soon" buttons do nothing.
- The UI uses shadcn/ui (Radix + Tailwind CSS v4), Poppins (bundled via Fontsource) and Phosphor icons.
- One engine, one instance: the manager supports multiple instances/engines, but only PostgreSQL is wired to the UI.
- Query results are streamed and capped at 5,000 rows / 8 MB per request and rendered in a sortable data grid with an auto-chart view (KPI tiles, time trend, category donut/bar breakdowns); a capped multi-statement batch stops after the capped statement, so use `LIMIT` for complete large results.
- Closing MeowQL stops the database server; launching it again shows **Start server**. A tray/background mode would be the natural upgrade.
- The frontend has no automated test runner; the runtime layer carries the unit and E2E tests, and the UI flow was exercised against the real app during development.
