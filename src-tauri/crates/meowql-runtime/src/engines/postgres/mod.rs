mod sql;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;

use crate::archive::extract_zip_filtered;
use crate::catalog::{POSTGRES_ID, ReleaseDescriptor};
use crate::download;
use crate::engines::{ConnectionInfo, EngineRuntime, HealthReport, QueryResult};
use crate::error::{IoResultExt, Result, RuntimeError};
use crate::events::{Progress, Stage};
use crate::process;

const READY_TIMEOUT: Duration = Duration::from_secs(45);
const STARTUP_POLL: Duration = Duration::from_millis(200);
const REQUIRED_TOOLS: [&str; 3] = ["initdb", "pg_ctl", "postgres"];
/// Idle connections are released after this long so an unused app keeps no idle server backend.
const POOL_IDLE_TTL: Duration = Duration::from_secs(60);
const POOL_MAX_IDLE: usize = 4;

#[derive(Clone, PartialEq, Eq)]
struct ConnectionKey {
    host: String,
    port: u16,
    username: String,
    password: String,
    database: String,
}

impl From<&ConnectionInfo> for ConnectionKey {
    fn from(conn: &ConnectionInfo) -> Self {
        Self {
            host: conn.host.clone(),
            port: conn.port,
            username: conn.username.clone(),
            password: conn.password.clone(),
            database: conn.database.clone(),
        }
    }
}

struct PooledConnection {
    key: ConnectionKey,
    session: sql::Session,
    idle_since: Instant,
}

/// Small idle pool of authenticated connections. Opening a connection on Windows costs well over
/// 100 ms (process spawn + SCRAM), while reusing one is sub-millisecond.
struct ConnectionPool {
    idle: StdMutex<Vec<PooledConnection>>,
    reaper_started: AtomicBool,
}

impl ConnectionPool {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            idle: StdMutex::new(Vec::new()),
            reaper_started: AtomicBool::new(false),
        })
    }

    fn is_usable(entry: &PooledConnection, now: Instant) -> bool {
        !entry.session.is_closed()
            && now.saturating_duration_since(entry.idle_since) < POOL_IDLE_TTL
    }

    fn checkout(&self, key: &ConnectionKey) -> Option<sql::Session> {
        let mut idle = self.idle.lock().unwrap_or_else(|err| err.into_inner());
        let now = Instant::now();
        let position = idle.iter().position(|entry| entry.key == *key && Self::is_usable(entry, now));
        let session = position.map(|index| idle.swap_remove(index).session);
        idle.retain(|entry| Self::is_usable(entry, now));
        session
    }

    fn checkin(self: &Arc<Self>, key: ConnectionKey, session: sql::Session) {
        {
            let mut idle = self.idle.lock().unwrap_or_else(|err| err.into_inner());
            let now = Instant::now();
            idle.retain(|entry| entry.key != key && Self::is_usable(entry, now));
            if idle.len() < POOL_MAX_IDLE {
                idle.push(PooledConnection {
                    key,
                    session,
                    idle_since: now,
                });
            }
        }
        self.ensure_reaper();
    }

    fn reap(&self) {
        let now = Instant::now();
        let mut idle = self.idle.lock().unwrap_or_else(|err| err.into_inner());
        idle.retain(|entry| Self::is_usable(entry, now));
    }

    fn ensure_reaper(self: &Arc<Self>) {
        if self.reaper_started.swap(true, Ordering::AcqRel) {
            return;
        }
        let pool = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(POOL_IDLE_TTL).await;
                let Some(pool) = pool.upgrade() else {
                    break;
                };
                pool.reap();
            }
        });
    }
}

/// PostgreSQL engine adapter. Everything PostgreSQL-specific (EDB archive layout, initdb flags,
/// configuration files, pg_ctl, wire protocol) is contained in this module.
pub struct PostgresEngine {
    pool: Arc<ConnectionPool>,
}

impl PostgresEngine {
    pub fn new() -> Self {
        Self {
            pool: ConnectionPool::new(),
        }
    }
}

impl Default for PostgresEngine {
    fn default() -> Self {
        Self::new()
    }
}

fn tool(binaries_dir: &Path, name: &str) -> PathBuf {
    binaries_dir
        .join("bin")
        .join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

fn data_path(instance_dir: &Path) -> PathBuf {
    instance_dir.join("data")
}

fn log_path(instance_dir: &Path) -> PathBuf {
    instance_dir.join("postgres.log")
}

/// The EDB archive bundles pgAdmin, StackBuilder, docs and headers that the runtime never uses
/// (about 90% of the 22k entries). Keep only the server runtime and root license texts, and strip
/// the archive's `pgsql/` top-level folder so `bin/`, `lib/` and `share/` sit at the engine root.
fn runtime_entry_path(archive_path: &str) -> Option<String> {
    let rel = archive_path.strip_prefix("pgsql/")?;
    if rel.split('/').any(|segment| segment.is_empty() || segment == "." || segment == "..") {
        return None;
    }
    let keep = rel.starts_with("bin/")
        || rel.starts_with("lib/")
        || rel.starts_with("share/")
        || (!rel.contains('/') && rel.ends_with(".txt"));
    keep.then(|| rel.to_string())
}

/// Desktop-friendly resource limits: defaults assume a shared server (128 MB shared buffers,
/// 100 connections, LLVM JIT, 8 parallel workers). A local single-user workspace needs far less.
fn render_main_conf(port: u16) -> String {
    format!(
        "# Managed by MeowQL; edits are overwritten.\n\
         listen_addresses = '127.0.0.1'\n\
         port = {port}\n\
         password_encryption = 'scram-sha-256'\n\
         ssl = off\n\
         huge_pages = off\n\
         shared_buffers = 32MB\n\
         max_connections = 20\n\
         work_mem = 4MB\n\
         maintenance_work_mem = 32MB\n\
         autovacuum_work_mem = 16MB\n\
         autovacuum_max_workers = 2\n\
         max_parallel_workers = 2\n\
         max_parallel_workers_per_gather = 1\n\
         jit = off\n\
         logging_collector = off\n"
    )
}

const HBA_CONF: &str = "\
# Managed by MeowQL; edits are overwritten.
# TYPE  DATABASE  USER  ADDRESS         METHOD
host    all       all   127.0.0.1/32    scram-sha-256
host    all       all   ::1/128         scram-sha-256
";

const INCLUDE_LINE: &str = "include 'meowql.conf'";

/// Writes MeowQL's settings into the cluster. Safe to call repeatedly: the include line is
/// added to initdb's postgresql.conf only once, and MeowQL's own files are rewritten.
fn configure_instance(instance_dir: &Path, port: u16) -> Result<()> {
    let data = data_path(instance_dir);
    std::fs::write(data.join("meowql.conf"), render_main_conf(port))
        .io_ctx("write meowql.conf")?;
    std::fs::write(data.join("pg_hba.conf"), HBA_CONF).io_ctx("write pg_hba.conf")?;

    let postgresql_conf = data.join("postgresql.conf");
    let existing = std::fs::read_to_string(&postgresql_conf).io_ctx("read postgresql.conf")?;
    if !existing.lines().any(|line| line.trim() == INCLUDE_LINE) {
        // Appended last so MeowQL's settings win over initdb defaults.
        let mut content = existing;
        if !content.ends_with('\n') {
            content.push('\n');
        }
        content.push_str(&format!("\n# Added by MeowQL\n{INCLUDE_LINE}\n"));
        std::fs::write(&postgresql_conf, content).io_ctx("update postgresql.conf")?;
    }
    Ok(())
}

fn tail(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().skip(count - max_chars).collect()
    }
}

fn output_text(output: &std::process::Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    tail(&format!("{}\n{}", stderr.trim(), stdout.trim()), 2000)
}

fn exit_code_text(output: &std::process::Output) -> String {
    output
        .status
        .code()
        .map(|code| code.to_string())
        .unwrap_or_else(|| "unknown".into())
}

fn tool_failure(what: &str, output: &std::process::Output) -> RuntimeError {
    let detail = output_text(output);
    if detail.is_empty() {
        RuntimeError::Process(format!("{what} failed (exit code {})", exit_code_text(output)))
    } else {
        RuntimeError::Process(format!(
            "{what} failed (exit code {}): {detail}",
            exit_code_text(output)
        ))
    }
}

fn read_log_tail(instance_dir: &Path) -> String {
    std::fs::read_to_string(log_path(instance_dir))
        .map(|text| tail(&text, 2000))
        .unwrap_or_default()
}

async fn run_tool(program: &Path, args: &[OsString]) -> Result<std::process::Output> {
    let program = program.to_path_buf();
    let args = args.to_vec();
    let shown = program.display().to_string();
    tokio::task::spawn_blocking(move || process::run(&program, &args))
        .await
        .map_err(|err| RuntimeError::Process(format!("{shown}: task failed: {err}")))?
        .io_ctx(format!("run {shown}"))
}

fn os(value: impl Into<OsString>) -> OsString {
    value.into()
}

#[async_trait]
impl EngineRuntime for PostgresEngine {
    fn engine_id(&self) -> &'static str {
        POSTGRES_ID
    }

    fn data_dir(&self, instance_dir: &Path) -> PathBuf {
        data_path(instance_dir)
    }

    fn log_file(&self, instance_dir: &Path) -> PathBuf {
        log_path(instance_dir)
    }

    fn binaries_ready(&self, binaries_dir: &Path) -> bool {
        REQUIRED_TOOLS
            .iter()
            .all(|name| tool(binaries_dir, name).is_file())
            && binaries_dir.join("share").join("postgres.bki").is_file()
    }

    async fn install_binaries(
        &self,
        release: &ReleaseDescriptor,
        binaries_dir: &Path,
        cache_dir: &Path,
        progress: &Progress,
    ) -> Result<()> {
        let label = format!("PostgreSQL {}", release.version);
        if self.binaries_ready(binaries_dir) {
            progress.stage(Stage::Extracting, format!("{label} binaries are already installed"), Some(100.0));
            return Ok(());
        }

        let archive_path = cache_dir.join(release.file_name);
        download::ensure_archive(
            release.url,
            release.sha256,
            Some(release.size_bytes),
            &archive_path,
            progress,
            &label,
        )
        .await?;

        let parent = binaries_dir
            .parent()
            .ok_or_else(|| RuntimeError::Archive("invalid binaries directory".into()))?;
        std::fs::create_dir_all(parent).io_ctx(format!("create {}", parent.display()))?;

        let prefix = format!(".{}.extracting-", release.version);
        // Remove leftovers from an interrupted extraction.
        if let Ok(entries) = std::fs::read_dir(parent) {
            for entry in entries.flatten() {
                if entry.file_name().to_string_lossy().starts_with(&prefix) {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
        let tmp_dir = parent.join(format!("{prefix}{}", &uuid::Uuid::new_v4().simple().to_string()[..8]));

        // Extract into a sibling temp dir first so a half-extracted tree never looks installed.
        let zip_path = archive_path.clone();
        let extract_dir = tmp_dir.clone();
        let extract_progress = progress.clone();
        let extract_label = label.clone();
        let extracted = tokio::task::spawn_blocking(move || -> Result<()> {
            let mut last_percent: i32 = -1;
            let mut last_emit: Option<Instant> = None;
            extract_zip_filtered(&zip_path, &extract_dir, runtime_entry_path, |done, total| {
                let percent = (done * 100 / total) as i32;
                let now = Instant::now();
                let due = last_emit.is_none_or(|at| now.duration_since(at) >= Duration::from_millis(100));
                if percent != last_percent && (due || percent >= 100) {
                    last_percent = percent;
                    last_emit = Some(now);
                    extract_progress.stage(
                        Stage::Extracting,
                        format!("Extracting {extract_label} ({done}/{total} files)"),
                        Some(percent as f64),
                    );
                }
            })
        })
        .await
        .map_err(|err| RuntimeError::Archive(format!("extraction task failed: {err}")))?;

        if let Err(err) = extracted {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err(err);
        }
        if !self.binaries_ready(&tmp_dir) {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err(RuntimeError::Archive(
                "archive did not contain the expected PostgreSQL server files".into(),
            ));
        }
        if binaries_dir.exists() {
            std::fs::remove_dir_all(binaries_dir)
                .io_ctx(format!("replace {}", binaries_dir.display()))?;
        }
        std::fs::rename(&tmp_dir, binaries_dir)
            .io_ctx(format!("install binaries into {}", binaries_dir.display()))?;

        // The archive is a one-use download; don't keep ~390 MB around after a successful install.
        let _ = std::fs::remove_file(&archive_path);
        progress.stage(Stage::Extracting, format!("{label} binaries installed"), Some(100.0));
        Ok(())
    }

    async fn initialize_instance(
        &self,
        binaries_dir: &Path,
        instance_dir: &Path,
        conn: &ConnectionInfo,
        progress: &Progress,
    ) -> Result<()> {
        if !self.binaries_ready(binaries_dir) {
            return Err(RuntimeError::Process("PostgreSQL binaries are not installed".into()));
        }
        if instance_dir.exists() {
            return Err(RuntimeError::Process(format!(
                "instance directory already exists: {}",
                instance_dir.display()
            )));
        }

        progress.stage(Stage::Initializing, "Initializing database cluster", Some(0.0));
        std::fs::create_dir_all(instance_dir).io_ctx(format!("create {}", instance_dir.display()))?;

        // The password goes through a short-lived file instead of the command line.
        let pwfile = instance_dir.join(".initdb-pwfile");
        std::fs::write(&pwfile, format!("{}\n", conn.password))
            .io_ctx("write temporary password file")?;
        let args: Vec<OsString> = vec![
            os("-D"),
            data_path(instance_dir).into_os_string(),
            os("-U"),
            os(conn.username.clone()),
            os("--pwfile"),
            pwfile.clone().into_os_string(),
            os("--auth"),
            os("scram-sha-256"),
            os("--encoding"),
            os("UTF8"),
            os("--locale"),
            os("C"),
        ];
        let output = run_tool(&tool(binaries_dir, "initdb"), &args).await;
        let _ = std::fs::remove_file(&pwfile);
        let output = output?;
        if !output.status.success() {
            return Err(tool_failure("initdb", &output));
        }

        progress.stage(
            Stage::Configuring,
            "Configuring loopback-only access and password authentication",
            Some(50.0),
        );
        configure_instance(instance_dir, conn.port)?;
        progress.stage(Stage::Configuring, "Cluster configured", Some(100.0));
        Ok(())
    }

    async fn start(
        &self,
        binaries_dir: &Path,
        instance_dir: &Path,
        conn: &ConnectionInfo,
        progress: &Progress,
    ) -> Result<()> {
        if !self.binaries_ready(binaries_dir) {
            return Err(RuntimeError::Process("PostgreSQL binaries are not installed".into()));
        }
        let data_dir = data_path(instance_dir);
        if !data_dir.join("PG_VERSION").is_file() {
            return Err(RuntimeError::Process(format!(
                "database cluster is missing at {}",
                data_dir.display()
            )));
        }

        configure_instance(instance_dir, conn.port)?;

        progress.stage(
            Stage::Starting,
            format!("Starting PostgreSQL on {}:{}", conn.host, conn.port),
            Some(0.0),
        );
        // Truncate the log on each start so failures always describe the current run.
        let log_file = std::fs::File::create(log_path(instance_dir)).io_ctx("create postgres log file")?;
        let log_err = log_file.try_clone().io_ctx("prepare postgres log file")?;
        let mut cmd = process::hidden_command(tool(binaries_dir, "postgres"));
        cmd.arg("-D")
            .arg(&data_dir)
            .arg("-p")
            .arg(conn.port.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::from(log_file))
            .stderr(Stdio::from(log_err));
        let mut child = cmd.spawn().io_ctx("spawn postgres")?;

        let deadline = Instant::now() + READY_TIMEOUT;
        let mut last_note = Instant::now();
        loop {
            if let Some(status) = child.try_wait().io_ctx("poll postgres process")? {
                let log = read_log_tail(instance_dir);
                return Err(RuntimeError::Process(format!(
                    "PostgreSQL exited during startup ({status}): {log}"
                )));
            }
            if sql::ping(conn, Duration::from_secs(2)).await {
                progress.stage(Stage::Starting, "PostgreSQL is accepting connections", Some(100.0));
                return Ok(());
            }
            if Instant::now() >= deadline {
                let _ = self.stop(binaries_dir, instance_dir).await;
                if child.try_wait().ok().flatten().is_none() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
                let log = read_log_tail(instance_dir);
                return Err(RuntimeError::Process(format!(
                    "timed out waiting for PostgreSQL to accept connections: {log}"
                )));
            }
            if last_note.elapsed() >= Duration::from_secs(5) {
                last_note = Instant::now();
                progress.stage(Stage::Starting, "Waiting for PostgreSQL to accept connections", None);
            }
            tokio::time::sleep(STARTUP_POLL).await;
        }
    }

    async fn stop(&self, binaries_dir: &Path, instance_dir: &Path) -> Result<()> {
        let data_dir = data_path(instance_dir);
        if !data_dir.join("PG_VERSION").is_file() {
            return Ok(());
        }
        let pg_ctl = tool(binaries_dir, "pg_ctl");
        if !pg_ctl.is_file() || !self.process_running(binaries_dir, instance_dir).await {
            return Ok(());
        }
        let output = run_tool(
            &pg_ctl,
            &[os("-D"), data_dir.clone().into_os_string(), os("stop"), os("-m"), os("fast"), os("-w"), os("-t"), os("30")],
        )
        .await?;
        if output.status.success() || !self.process_running(binaries_dir, instance_dir).await {
            return Ok(());
        }
        // Fast shutdown failed; immediate is the last resort to avoid leaving a zombie server.
        let output = run_tool(
            &pg_ctl,
            &[os("-D"), data_dir.into_os_string(), os("stop"), os("-m"), os("immediate"), os("-w"), os("-t"), os("10")],
        )
        .await?;
        if output.status.success() || !self.process_running(binaries_dir, instance_dir).await {
            Ok(())
        } else {
            Err(tool_failure("pg_ctl stop", &output))
        }
    }

    async fn process_running(&self, binaries_dir: &Path, instance_dir: &Path) -> bool {
        let data_dir = data_path(instance_dir);
        if !data_dir.join("PG_VERSION").is_file() {
            return false;
        }
        let pg_ctl = tool(binaries_dir, "pg_ctl");
        if !pg_ctl.is_file() {
            return false;
        }
        let args = [os("-D"), data_dir.into_os_string(), os("status")];
        matches!(run_tool(&pg_ctl, &args).await, Ok(output) if output.status.success())
    }

    async fn health(&self, conn: &ConnectionInfo) -> HealthReport {
        sql::health(conn).await
    }

    async fn query(&self, conn: &ConnectionInfo, sql: &str) -> Result<QueryResult> {
        // Validate before checkout so a blank statement never discards a warm pooled connection.
        if sql.trim().is_empty() {
            return Err(RuntimeError::InvalidInput("SQL is empty".into()));
        }
        let key = ConnectionKey::from(conn);
        if let Some(session) = self.pool.checkout(&key) {
            return match self::sql::query_on(&session.client, sql).await {
                Ok(result) => {
                    // A capped response dropped its stream mid-batch, so that session must close.
                    if !result.results.iter().any(|set| set.truncated) {
                        self.pool.checkin(key, session);
                    }
                    Ok(result)
                }
                Err(err) => Err(err),
            };
        }
        let session = self::sql::connect_session(conn, self::sql::QUERY_CONNECT_TIMEOUT).await?;
        let result = self::sql::query_on(&session.client, sql).await?;
        if !result.results.iter().any(|set| set.truncated) {
            self.pool.checkin(key, session);
        }
        Ok(result)
    }

    fn connection_uri(&self, conn: &ConnectionInfo) -> String {
        format!(
            "postgresql://{}:{}@{}:{}/{}",
            conn.username, conn.password, conn.host, conn.port, conn.database
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("meowql-pg-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn archive_filter_keeps_only_runtime_files_at_engine_root() {
        assert_eq!(
            runtime_entry_path("pgsql/bin/postgres.exe").as_deref(),
            Some("bin/postgres.exe")
        );
        assert_eq!(
            runtime_entry_path("pgsql/lib/utf8_and_ascii.dll").as_deref(),
            Some("lib/utf8_and_ascii.dll")
        );
        assert_eq!(
            runtime_entry_path("pgsql/share/postgres.bki").as_deref(),
            Some("share/postgres.bki")
        );
        assert_eq!(
            runtime_entry_path("pgsql/server_license.txt").as_deref(),
            Some("server_license.txt")
        );
        for skip in [
            "pgsql/pgAdmin 4/runtime/foo.dll",
            "pgsql/doc/html/index.html",
            "pgsql/include/postgres.h",
            "pgsql/StackBuilder/foo.exe",
            "pgsql/bin/../../../evil.txt",
            "pgsql/bin//evil.exe",
            "bin/postgres.exe",
        ] {
            assert_eq!(runtime_entry_path(skip), None, "{skip} should be skipped");
        }
    }

    #[test]
    fn configure_is_idempotent_and_respects_port_changes() {
        let dir = temp_dir();
        let conf = dir.join("data");
        std::fs::create_dir_all(&conf).unwrap();
        std::fs::write(conf.join("postgresql.conf"), "# defaults\nport = 5432").unwrap();

        configure_instance(&dir, 55001).unwrap();
        configure_instance(&dir, 55002).unwrap();

        let main = std::fs::read_to_string(conf.join("postgresql.conf")).unwrap();
        assert_eq!(main.matches(INCLUDE_LINE).count(), 1, "include added exactly once");
        let managed = std::fs::read_to_string(conf.join("meowql.conf")).unwrap();
        assert!(managed.contains("port = 55002"));
        assert!(managed.contains("listen_addresses = '127.0.0.1'"));
        assert!(managed.contains("scram-sha-256"));
        assert!(managed.contains("shared_buffers = 32MB"));
        assert!(managed.contains("max_connections = 20"));
        assert!(managed.contains("jit = off"));
        let hba = std::fs::read_to_string(conf.join("pg_hba.conf")).unwrap();
        assert!(hba.contains("host    all       all   127.0.0.1/32    scram-sha-256"));
        assert!(!hba.contains("trust"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn binaries_ready_requires_runtime_files() {
        let dir = temp_dir();
        let engine = PostgresEngine::new();
        assert!(!engine.binaries_ready(&dir));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        std::fs::create_dir_all(dir.join("share")).unwrap();
        for name in REQUIRED_TOOLS {
            std::fs::write(tool(&dir, name), b"").unwrap();
        }
        assert!(!engine.binaries_ready(&dir), "share/postgres.bki is still missing");
        std::fs::write(dir.join("share").join("postgres.bki"), b"").unwrap();
        assert!(engine.binaries_ready(&dir));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn tail_keeps_the_end_of_long_output() {
        assert_eq!(tail("  hello world  ", 5), "world");
        assert_eq!(tail("short", 50), "short");
    }
}
