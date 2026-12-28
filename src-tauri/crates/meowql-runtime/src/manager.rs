use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tokio::sync::{Mutex, broadcast};
use uuid::Uuid;

use crate::catalog::{self, EngineDescriptor, ReleaseDescriptor};
use crate::engines::postgres::PostgresEngine;
use crate::engines::{ConnectionInfo, EngineRuntime, HealthReport, InstanceStatus, QueryResult};
use crate::error::{IoResultExt, Result, RuntimeError};
use crate::events::{EventBus, Progress, RuntimeEvent, Stage};
use crate::paths::RuntimePaths;
use crate::process;
use crate::store::{self, InstanceRecord};

#[derive(Debug, Clone, Serialize)]
pub struct EngineView {
    pub id: String,
    pub name: String,
    pub tagline: String,
    pub version: String,
    pub installed: bool,
    pub release: Option<ReleaseDescriptor>,
}

#[derive(Debug, Clone, Serialize)]
pub struct InstanceView {
    pub id: String,
    pub engine: String,
    pub version: String,
    pub status: InstanceStatus,
    pub connection: ConnectionInfo,
    pub uri: String,
    pub data_dir: String,
    pub log_file: String,
    pub server_version: Option<String>,
    pub health_detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Overview {
    pub engines: Vec<EngineView>,
    pub instances: Vec<InstanceView>,
    pub data_dir: String,
}

/// Engine-agnostic facade over installed engine runtimes.
///
/// The manager owns paths, persisted instance records, progress events, and serialization of
/// mutating operations. Engine adapters only implement [`EngineRuntime`].
pub struct RuntimeManager {
    paths: RuntimePaths,
    bus: EventBus,
    engines: HashMap<&'static str, Arc<dyn EngineRuntime>>,
    records: StdMutex<Vec<InstanceRecord>>,
    /// Serializes install/start/stop/remove so two lifecycle operations never race.
    op_lock: Mutex<()>,
}

impl RuntimeManager {
    pub fn new(data_dir: impl Into<PathBuf>) -> Result<Arc<Self>> {
        let paths = RuntimePaths::new(data_dir);
        paths.ensure_layout()?;
        let records = store::load(&paths.state_file())?;

        let mut engines: HashMap<&'static str, Arc<dyn EngineRuntime>> = HashMap::new();
        let postgres = Arc::new(PostgresEngine::new());
        engines.insert(postgres.engine_id(), postgres);

        Ok(Arc::new(Self {
            paths,
            bus: EventBus::new(),
            engines,
            records: StdMutex::new(records),
            op_lock: Mutex::new(()),
        }))
    }

    pub fn subscribe(&self) -> broadcast::Receiver<RuntimeEvent> {
        self.bus.subscribe()
    }

    fn engine_for(&self, engine_id: &str) -> Result<(EngineDescriptor, Arc<dyn EngineRuntime>)> {
        let descriptor = catalog::engine(engine_id)
            .ok_or_else(|| RuntimeError::UnknownEngine(engine_id.to_string()))?;
        let runtime = self
            .engines
            .get(descriptor.id)
            .cloned()
            .ok_or_else(|| RuntimeError::UnknownEngine(engine_id.to_string()))?;
        Ok((descriptor, runtime))
    }

    fn binaries_dir(&self, engine_id: &str, version: &str) -> PathBuf {
        self.paths.engine_dir(engine_id, version)
    }

    fn snapshot(&self) -> Vec<InstanceRecord> {
        self.records.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn record(&self, id: &str) -> Result<InstanceRecord> {
        self.snapshot()
            .into_iter()
            .find(|record| record.id == id)
            .ok_or_else(|| RuntimeError::UnknownInstance(id.to_string()))
    }

    /// Applies a change to the record list and persists it before exposing it in memory.
    fn update_records(&self, change: impl FnOnce(&mut Vec<InstanceRecord>)) -> Result<()> {
        let mut guard = self.records.lock().unwrap_or_else(|e| e.into_inner());
        let mut next = guard.clone();
        change(&mut next);
        store::save(&self.paths.state_file(), &next)?;
        *guard = next;
        Ok(())
    }

    fn connection(record: &InstanceRecord) -> ConnectionInfo {
        ConnectionInfo {
            host: "127.0.0.1".into(),
            port: record.port,
            username: record.username.clone(),
            password: record.password.clone(),
            database: record.database.clone(),
        }
    }

    fn build_view(
        &self,
        runtime: &dyn EngineRuntime,
        record: &InstanceRecord,
        status: InstanceStatus,
        health: &HealthReport,
    ) -> InstanceView {
        let conn = Self::connection(record);
        let instance_dir = self.paths.instance_dir(&record.id);
        InstanceView {
            id: record.id.clone(),
            engine: record.engine.clone(),
            version: record.version.clone(),
            status,
            uri: runtime.connection_uri(&conn),
            connection: conn,
            data_dir: runtime.data_dir(&instance_dir).display().to_string(),
            log_file: runtime.log_file(&instance_dir).display().to_string(),
            server_version: health.version.clone(),
            health_detail: health.detail.clone(),
        }
    }

    async fn view(&self, runtime: &dyn EngineRuntime, record: &InstanceRecord) -> InstanceView {
        let conn = Self::connection(record);
        let health = runtime.health(&conn).await;
        let status = if health.healthy {
            InstanceStatus::Running
        } else if runtime
            .process_running(
                &self.binaries_dir(&record.engine, &record.version),
                &self.paths.instance_dir(&record.id),
            )
            .await
        {
            InstanceStatus::Unhealthy
        } else {
            InstanceStatus::Stopped
        };
        self.build_view(runtime, record, status, &health)
    }

    fn emit_ready(&self, record: &InstanceRecord, conn: &ConnectionInfo) {
        let name = catalog::engine(&record.engine)
            .map(|descriptor| descriptor.name)
            .unwrap_or(record.engine.as_str());
        let progress = Progress::new(self.bus.clone(), &record.engine, Some(&record.id));
        progress.stage(
            Stage::Ready,
            format!(
                "{} {} is ready on {}:{} ({})",
                name, record.version, conn.host, conn.port, conn.database
            ),
            Some(100.0),
        );
    }

    pub async fn overview(&self) -> Overview {
        let mut engines = Vec::new();
        for descriptor in catalog::engines() {
            let installed = self.engines.get(descriptor.id).is_some_and(|runtime| {
                runtime.binaries_ready(&self.binaries_dir(descriptor.id, descriptor.version))
            });
            engines.push(EngineView {
                id: descriptor.id.to_string(),
                name: descriptor.name.to_string(),
                tagline: descriptor.tagline.to_string(),
                version: descriptor.version.to_string(),
                installed,
                release: descriptor.release,
            });
        }

        let mut instances = Vec::new();
        for record in self.snapshot() {
            if let Ok((_, runtime)) = self.engine_for(&record.engine) {
                instances.push(self.view(runtime.as_ref(), &record).await);
            }
        }

        Overview {
            engines,
            instances,
            data_dir: self.paths.root().display().to_string(),
        }
    }

    /// One-click install: ensure verified binaries, create and initialize an instance if none
    /// exists, then make sure it is running and healthy. Idempotent, so retrying after a partial
    /// failure resumes where it stopped.
    pub async fn install(&self, engine_id: &str) -> Result<InstanceView> {
        let _guard = self.op_lock.lock().await;
        let (descriptor, runtime) = self.engine_for(engine_id)?;
        let release = descriptor.release.clone().ok_or_else(|| {
            RuntimeError::UnsupportedPlatform(format!(
                "{} {} downloads are not available for this platform yet",
                descriptor.name, descriptor.version
            ))
        })?;

        let binaries_dir = self.binaries_dir(descriptor.id, release.version);
        let install_progress = Progress::new(self.bus.clone(), descriptor.id, None);
        runtime
            .install_binaries(&release, &binaries_dir, &self.paths.cache_dir(), &install_progress)
            .await?;
        if !runtime.binaries_ready(&binaries_dir) {
            return Err(RuntimeError::Process(
                "engine binaries are incomplete after installation".into(),
            ));
        }

        let existing = self
            .snapshot()
            .into_iter()
            .find(|record| record.engine == descriptor.id);
        let record = match existing {
            Some(record) => record,
            None => {
                let port = process::free_loopback_port(Some(descriptor.default_port))
                    .io_ctx("find a free local port")?;
                let record = new_record(&descriptor, release.version, port);

                // Debris from an interrupted earlier attempt must not block initdb.
                let instance_dir = self.paths.instance_dir(&record.id);
                if instance_dir.exists() {
                    remove_dir(&instance_dir, "clear stale instance directory").await?;
                }

                let conn = Self::connection(&record);
                let progress = Progress::new(self.bus.clone(), descriptor.id, Some(&record.id));
                if let Err(err) = runtime
                    .initialize_instance(&binaries_dir, &instance_dir, &conn, &progress)
                    .await
                {
                    let _ = std::fs::remove_dir_all(&instance_dir);
                    return Err(err);
                }

                // Persist before starting, so a failed start leaves a visible, restartable instance.
                self.update_records(|records| records.push(record.clone()))?;
                record
            }
        };

        self.ensure_running(&runtime, &record).await
    }

    pub async fn start_instance(&self, instance_id: &str) -> Result<InstanceView> {
        let _guard = self.op_lock.lock().await;
        let record = self.record(instance_id)?;
        let (_, runtime) = self.engine_for(&record.engine)?;
        self.ensure_running(&runtime, &record).await
    }

    pub async fn stop_instance(&self, instance_id: &str) -> Result<InstanceView> {
        let _guard = self.op_lock.lock().await;
        let record = self.record(instance_id)?;
        let (_, runtime) = self.engine_for(&record.engine)?;
        let binaries = self.binaries_dir(&record.engine, &record.version);
        let instance_dir = self.paths.instance_dir(&record.id);
        let progress = Progress::new(self.bus.clone(), &record.engine, Some(&record.id));

        if runtime.process_running(&binaries, &instance_dir).await {
            progress.stage(Stage::Stopping, "Stopping database server", Some(0.0));
            runtime.stop(&binaries, &instance_dir).await?;
        }
        progress.stage(Stage::Stopped, "Database server stopped", Some(100.0));
        Ok(self.view(runtime.as_ref(), &record).await)
    }

    /// Stops the instance, then deletes its cluster data and record. Engine binaries stay.
    pub async fn remove_instance(&self, instance_id: &str) -> Result<()> {
        let _guard = self.op_lock.lock().await;
        let record = self.record(instance_id)?;
        let (descriptor, runtime) = self.engine_for(&record.engine)?;
        let binaries = self.binaries_dir(&record.engine, &record.version);
        let instance_dir = self.paths.instance_dir(&record.id);
        let progress = Progress::new(self.bus.clone(), &record.engine, Some(&record.id));

        // Stop first: never delete files under a server that might still be writing to them.
        if runtime.process_running(&binaries, &instance_dir).await {
            progress.stage(Stage::Stopping, "Stopping database server", Some(0.0));
            runtime.stop(&binaries, &instance_dir).await?;
        }
        progress.stage(
            Stage::Removing,
            format!("Deleting {} instance and all of its data", descriptor.name),
            Some(0.0),
        );
        remove_dir(&instance_dir, "remove instance data").await?;
        self.update_records(|records| records.retain(|r| r.id != record.id))?;
        progress.stage(Stage::Removed, format!("{} instance removed", descriptor.name), Some(100.0));
        Ok(())
    }

    /// Stops and deletes every instance of an engine, then deletes its binaries.
    pub async fn uninstall_engine(&self, engine_id: &str) -> Result<()> {
        let _guard = self.op_lock.lock().await;
        let (descriptor, runtime) = self.engine_for(engine_id)?;
        let progress = Progress::new(self.bus.clone(), descriptor.id, None);

        let records: Vec<InstanceRecord> = self
            .snapshot()
            .into_iter()
            .filter(|record| record.engine == descriptor.id)
            .collect();
        for record in &records {
            let binaries = self.binaries_dir(&record.engine, &record.version);
            let instance_dir = self.paths.instance_dir(&record.id);
            if runtime.process_running(&binaries, &instance_dir).await {
                progress.stage(Stage::Stopping, "Stopping database server", Some(0.0));
                runtime.stop(&binaries, &instance_dir).await?;
            }
            progress.stage(
                Stage::Removing,
                format!("Deleting {} instance and all of its data", descriptor.name),
                None,
            );
            remove_dir(&instance_dir, "remove instance data").await?;
        }
        self.update_records(|all| all.retain(|record| record.engine != descriptor.id))?;

        progress.stage(
            Stage::Removing,
            format!("Deleting {} binaries", descriptor.name),
            Some(50.0),
        );
        let engine_root = self.paths.engines_dir().join(descriptor.id);
        remove_dir(&engine_root, "remove engine binaries").await?;

        // Leftover downloaded archives from failed installs; harmless to remove best-effort.
        if let Ok(entries) = std::fs::read_dir(self.paths.cache_dir()) {
            for entry in entries.flatten() {
                if entry.path().is_file() {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }

        progress.stage(Stage::Removed, format!("{} was uninstalled", descriptor.name), Some(100.0));
        Ok(())
    }

    pub async fn query(&self, instance_id: &str, sql: &str) -> Result<QueryResult> {
        self.query_in_database(instance_id, None, sql).await
    }

    /// Runs SQL against a specific database of the instance; `None` uses the instance's default
    /// database. The name is validated by the engine when the connection is established.
    pub async fn query_in_database(
        &self,
        instance_id: &str,
        database: Option<&str>,
        sql: &str,
    ) -> Result<QueryResult> {
        let record = self.record(instance_id)?;
        let (_, runtime) = self.engine_for(&record.engine)?;
        let mut conn = Self::connection(&record);
        if let Some(database) = database.filter(|name| !name.is_empty()) {
            conn.database = database.to_string();
        }
        runtime.query(&conn, sql).await
    }

    /// Best-effort graceful stop of every running instance; called when the app exits.
    pub async fn shutdown(&self) {
        for record in self.snapshot() {
            let Ok((_, runtime)) = self.engine_for(&record.engine) else {
                continue;
            };
            let binaries = self.binaries_dir(&record.engine, &record.version);
            let instance_dir = self.paths.instance_dir(&record.id);
            if runtime.process_running(&binaries, &instance_dir).await
                && let Err(err) = runtime.stop(&binaries, &instance_dir).await
            {
                eprintln!("meowql: failed to stop {}: {err}", record.id);
            }
        }
    }

    /// Health-checks first, adopts an already healthy server, otherwise starts it and waits
    /// until it accepts connections. Caller must hold `op_lock`.
    async fn ensure_running(
        &self,
        runtime: &Arc<dyn EngineRuntime>,
        record: &InstanceRecord,
    ) -> Result<InstanceView> {
        let binaries = self.binaries_dir(&record.engine, &record.version);
        let instance_dir = self.paths.instance_dir(&record.id);
        let mut record = record.clone();
        let mut conn = Self::connection(&record);

        let health = runtime.health(&conn).await;
        if health.healthy {
            self.emit_ready(&record, &conn);
            return Ok(self.build_view(runtime.as_ref(), &record, InstanceStatus::Running, &health));
        }
        if runtime.process_running(&binaries, &instance_dir).await {
            return Err(RuntimeError::Unhealthy(
                "the server process is running but not accepting connections; stop it, then start it again"
                    .into(),
            ));
        }

        // The saved port may have been taken by another app while the instance was stopped.
        if !process::loopback_port_available(record.port) {
            let port = process::free_loopback_port(None).io_ctx("find a free local port")?;
            self.update_records(|records| {
                if let Some(saved) = records.iter_mut().find(|r| r.id == record.id) {
                    saved.port = port;
                }
            })?;
            record.port = port;
            conn.port = port;
        }

        let progress = Progress::new(self.bus.clone(), &record.engine, Some(&record.id));
        runtime.start(&binaries, &instance_dir, &conn, &progress).await?;

        let health = runtime.health(&conn).await;
        if !health.healthy {
            return Err(RuntimeError::Unhealthy(format!(
                "the server started but is not accepting connections: {}",
                health.detail.unwrap_or_default()
            )));
        }
        self.emit_ready(&record, &conn);
        Ok(self.build_view(runtime.as_ref(), &record, InstanceStatus::Running, &health))
    }
}

async fn remove_dir(path: &Path, context: &'static str) -> Result<()> {
    if !path.exists() {
        return Ok(());
    }
    let path = path.to_path_buf();
    tokio::task::spawn_blocking(move || std::fs::remove_dir_all(&path).io_ctx(context))
        .await
        .map_err(|err| RuntimeError::State(format!("{context}: {err}")))?
}

fn short_id() -> String {
    Uuid::new_v4().simple().to_string()[..8].to_string()
}

fn new_record(descriptor: &EngineDescriptor, version: &str, port: u16) -> InstanceRecord {
    let created_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    InstanceRecord {
        id: format!("{}-{}", descriptor.id, short_id()),
        engine: descriptor.id.to_string(),
        version: version.to_string(),
        port,
        username: descriptor.default_username.to_string(),
        // 256 bits of hex: no quoting or escaping issues in initdb's password file or URIs.
        password: format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()),
        database: descriptor.default_database.to_string(),
        created_at_ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        std::env::temp_dir().join(format!("meowql-mgr-{}", Uuid::new_v4().simple()))
    }

    #[tokio::test]
    async fn fresh_manager_reports_engine_not_installed() {
        let root = temp_root();
        let manager = RuntimeManager::new(&root).unwrap();
        let overview = manager.overview().await;
        assert_eq!(overview.instances.len(), 0);
        assert_eq!(overview.engines.len(), 1);
        let engine = &overview.engines[0];
        assert_eq!(engine.id, "postgresql");
        assert!(!engine.installed);
        assert!(root.join("instances").is_dir());
        assert!(root.join("engines").is_dir());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn lifecycle_calls_reject_unknown_ids_without_touching_disk() {
        let root = temp_root();
        let manager = RuntimeManager::new(&root).unwrap();
        assert!(matches!(manager.install("mysql").await, Err(RuntimeError::UnknownEngine(_))));
        assert!(matches!(manager.start_instance("postgresql-nope").await, Err(RuntimeError::UnknownInstance(_))));
        assert!(matches!(manager.stop_instance("postgresql-nope").await, Err(RuntimeError::UnknownInstance(_))));
        assert!(matches!(manager.query("postgresql-nope", "SELECT 1").await, Err(RuntimeError::UnknownInstance(_))));
        assert!(matches!(manager.remove_instance("../escape").await, Err(RuntimeError::UnknownInstance(_))));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn generated_records_are_safe_and_unique() {
        let descriptor = catalog::postgres();
        let a = new_record(&descriptor, "18.7", 5432);
        let b = new_record(&descriptor, "18.7", 5432);
        assert_ne!(a.id, b.id);
        assert_ne!(a.password, b.password);
        assert_eq!(a.password.len(), 64);
        assert!(a.id.starts_with("postgresql-"));
        crate::paths::validate_id(&a.id).unwrap();
    }
}
