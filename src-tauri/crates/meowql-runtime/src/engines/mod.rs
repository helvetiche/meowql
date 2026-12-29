pub mod postgres;

use std::path::{Path, PathBuf};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::catalog::ReleaseDescriptor;
use crate::error::Result;
use crate::events::Progress;

/// How MeowQL reaches an instance. Always loopback for managed engines.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConnectionInfo {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub database: String,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstanceStatus {
    Running,
    Stopped,
    /// The engine process is alive but not accepting connections.
    Unhealthy,
}

#[derive(Debug, Clone)]
pub struct HealthReport {
    pub healthy: bool,
    pub version: Option<String>,
    pub detail: Option<String>,
}

/// One result set produced by a query. Statements that return no rows (INSERT, DDL, ...)
/// have empty `columns`/`rows` and carry the affected row count in `row_count`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ResultSet {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Option<String>>>,
    pub row_count: u64,
    /// True when the row or byte budget stopped this set early; the rest was not transferred.
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct QueryResult {
    pub results: Vec<ResultSet>,
    pub elapsed_ms: u64,
}

/// Everything the runtime manager needs from a database engine implementation.
///
/// Shared runtime concerns (paths, state, ports, progress events, locking) live in the manager.
/// Adding an engine means implementing this trait, registering it in the manager, and adding a
/// catalog entry — no changes to the manager's lifecycle logic or to the desktop shell.
#[async_trait]
pub trait EngineRuntime: Send + Sync {
    fn engine_id(&self) -> &'static str;

    /// Directory that holds the cluster data for an instance.
    fn data_dir(&self, instance_dir: &Path) -> PathBuf;

    /// Server log file for an instance.
    fn log_file(&self, instance_dir: &Path) -> PathBuf;

    /// True when `binaries_dir` holds a complete, usable engine installation.
    fn binaries_ready(&self, binaries_dir: &Path) -> bool;

    /// Ensure verified binaries for `release` are installed at `binaries_dir`.
    async fn install_binaries(
        &self,
        release: &ReleaseDescriptor,
        binaries_dir: &Path,
        cache_dir: &Path,
        progress: &Progress,
    ) -> Result<()>;

    /// Create and configure a brand-new cluster in `instance_dir` (which must not exist yet).
    async fn initialize_instance(
        &self,
        binaries_dir: &Path,
        instance_dir: &Path,
        conn: &ConnectionInfo,
        progress: &Progress,
    ) -> Result<()>;

    async fn start(
        &self,
        binaries_dir: &Path,
        instance_dir: &Path,
        conn: &ConnectionInfo,
        progress: &Progress,
    ) -> Result<()>;

    /// Stop the engine process for this instance. Must succeed when already stopped.
    async fn stop(&self, binaries_dir: &Path, instance_dir: &Path) -> Result<()>;

    /// True when an engine process for this instance appears to be alive.
    async fn process_running(&self, binaries_dir: &Path, instance_dir: &Path) -> bool;

    /// Connect and report readiness. A stopped instance is a normal report, not an error.
    async fn health(&self, conn: &ConnectionInfo) -> HealthReport;

    async fn query(&self, conn: &ConnectionInfo, sql: &str) -> Result<QueryResult>;

    /// Connection URI (including credentials) for display and external clients.
    fn connection_uri(&self, conn: &ConnectionInfo) -> String;
}
