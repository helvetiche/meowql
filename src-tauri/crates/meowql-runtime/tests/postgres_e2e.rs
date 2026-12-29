//! Full lifecycle test against real PostgreSQL binaries.
//!
//! Run with:
//!   cargo test -p meowql-runtime --test postgres_e2e -- --ignored --nocapture
//!
//! Environment:
//! - `MEOWQL_E2E_DIR`: data directory to use (defaults to `<target>/tmp/meowql-e2e`). It is wiped.
//! - `MEOWQL_E2E_ARCHIVE`: path to a local copy of the PostgreSQL zip. When set, it is copied into
//!   the cache so install exercises the cached-archive checksum path instead of downloading.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use meowql_runtime::{InstanceStatus, RuntimeError, RuntimeManager, Stage};
use tokio::task::JoinHandle;

fn data_dir() -> PathBuf {
    match std::env::var_os("MEOWQL_E2E_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("meowql-e2e"),
    }
}

fn spawn_printer(manager: &RuntimeManager, seen: &Arc<Mutex<Vec<Stage>>>) -> JoinHandle<()> {
    let mut events = manager.subscribe();
    let seen = seen.clone();
    tokio::spawn(async move {
        let mut last_download_print: Option<Instant> = None;
        while let Ok(event) = events.recv().await {
            {
                let mut seen = seen.lock().unwrap();
                if seen.last() != Some(&event.stage) {
                    seen.push(event.stage);
                }
            }
            match event.stage {
                Stage::Downloading => {
                    let due = last_download_print.is_none_or(|at| at.elapsed().as_secs() >= 2);
                    if due || event.percent == Some(100.0) {
                        last_download_print = Some(Instant::now());
                        println!(
                            "[event] downloading {:.0}% ({}/{} bytes)",
                            event.percent.unwrap_or(0.0),
                            event.bytes_done.unwrap_or(0),
                            event.bytes_total.unwrap_or(0)
                        );
                    }
                }
                _ => println!(
                    "[event] {:?} {}: {}",
                    event.stage,
                    event.percent.map(|p| format!("{p:.0}%")).unwrap_or_default(),
                    event.message
                ),
            }
        }
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "downloads, installs, and runs a real PostgreSQL server"]
async fn postgres_install_query_restart_and_uninstall() {
    let dir = data_dir();
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();

    let seeded = std::env::var_os("MEOWQL_E2E_ARCHIVE").map(PathBuf::from);
    if let Some(archive) = &seeded {
        // Install still has to verify the checksum before trusting a cached archive.
        let cache = dir.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::copy(archive, cache.join("postgresql-18.7-4-windows-x64-binaries.zip")).unwrap();
        println!("seeded archive from {}", archive.display());
    }

    let seen = Arc::new(Mutex::new(Vec::<Stage>::new()));
    let manager = RuntimeManager::new(&dir).expect("create runtime manager");
    let mut printer = spawn_printer(&manager, &seen);

    let overview = manager.overview().await;
    assert_eq!(overview.engines.len(), 1);
    assert_eq!(overview.engines[0].id, "postgresql");
    assert!(!overview.engines[0].installed);
    assert!(overview.instances.is_empty());
    assert!(
        overview.engines[0].release.is_some(),
        "this test requires the Windows x64 release artifact"
    );

    println!("== install ==");
    let instance = manager.install("postgresql").await.expect("install");
    assert_eq!(instance.status, InstanceStatus::Running);
    assert_eq!(instance.engine, "postgresql");
    assert_eq!(instance.connection.host, "127.0.0.1");
    assert_eq!(instance.connection.username, "postgres");
    assert_eq!(instance.connection.database, "postgres");
    assert!(instance.uri.starts_with("postgresql://postgres:"));
    let server_version = instance.server_version.clone().expect("server version");
    println!("server version: {server_version}");
    assert!(server_version.contains("PostgreSQL 18.7"), "{server_version}");

    // Core success criterion: SELECT version();
    let result = manager
        .query(&instance.id, "SELECT version();")
        .await
        .expect("SELECT version()");
    assert_eq!(result.results.len(), 1);
    assert_eq!(result.results[0].columns, vec!["version"]);
    let version_row = result.results[0].rows[0][0].as_deref().unwrap();
    println!("SELECT version() => {version_row}");
    assert!(version_row.contains("PostgreSQL 18.7"));
    assert_eq!(result.results[0].row_count, 1);

    // NULL handling and multiple columns.
    let result = manager
        .query(
            &instance.id,
            "SELECT 1 AS one, NULL::text AS nothing, 'meow' AS word;",
        )
        .await
        .unwrap();
    assert_eq!(result.results[0].columns, vec!["one", "nothing", "word"]);
    assert_eq!(
        result.results[0].rows,
        vec![vec![Some("1".into()), None, Some("meow".into())]]
    );

    // DDL, DML and affected row counts.
    manager
        .query(
            &instance.id,
            "CREATE TABLE meowql_e2e (id integer PRIMARY KEY, name text);",
        )
        .await
        .unwrap();
    let insert = manager
        .query(
            &instance.id,
            "INSERT INTO meowql_e2e VALUES (1, 'a'), (2, NULL);",
        )
        .await
        .unwrap();
    assert_eq!(insert.results.len(), 1);
    assert!(insert.results[0].columns.is_empty());
    assert_eq!(insert.results[0].row_count, 2);

    let select = manager
        .query(
            &instance.id,
            "SELECT id, name FROM meowql_e2e ORDER BY id;",
        )
        .await
        .unwrap();
    assert_eq!(select.results[0].rows.len(), 2);
    assert_eq!(select.results[0].rows[0], vec![Some("1".into()), Some("a".into())]);
    assert_eq!(select.results[0].rows[1], vec![Some("2".into()), None]);

    // Multiple statements in one request produce one result set per statement that returns data
    // or a command tag.
    let multi = manager
        .query(&instance.id, "SELECT 1; SELECT 2 AS two;")
        .await
        .unwrap();
    assert_eq!(multi.results.len(), 2);
    assert_eq!(multi.results[1].columns, vec!["two"]);
    assert_eq!(multi.results[1].rows, vec![vec![Some("2".into())]]);

    // Oversized results stop at the row cap, cancel the server query, and the next query still
    // works on a fresh connection.
    let capped = manager
        .query(&instance.id, "SELECT g FROM generate_series(1, 6000) AS g;")
        .await
        .unwrap();
    assert_eq!(capped.results[0].rows.len(), 5000);
    assert_eq!(capped.results[0].row_count, 5000);
    assert!(capped.results[0].truncated);
    let after_cap = manager
        .query(&instance.id, "SELECT 3 AS three;")
        .await
        .unwrap();
    assert_eq!(after_cap.results[0].rows, vec![vec![Some("3".into())]]);

    // A second database can be created and queried independently of the default one.
    manager
        .query(&instance.id, "CREATE DATABASE meowql_second;")
        .await
        .expect("create second database");
    let second = manager
        .query_in_database(
            &instance.id,
            Some("meowql_second"),
            "SELECT current_database() AS db;",
        )
        .await
        .expect("query second database");
    assert_eq!(second.results[0].rows[0][0].as_deref(), Some("meowql_second"));
    let still_default = manager
        .query(&instance.id, "SELECT current_database() AS db;")
        .await
        .unwrap();
    assert_eq!(still_default.results[0].rows[0][0].as_deref(), Some("postgres"));

    // SQL errors come back as database errors and the server stays usable.
    let err = manager
        .query(&instance.id, "SELECT * FROM table_that_does_not_exist;")
        .await
        .unwrap_err();
    println!("expected query error: {err}");
    assert!(matches!(err, RuntimeError::Database(_)));
    assert!(err.to_string().contains("does not exist"));
    assert!(
        manager.query(&instance.id, "  \n ").await.is_err(),
        "blank SQL must be rejected"
    );

    // Stop: queries fail; start: data is still there.
    let stopped = manager.stop_instance(&instance.id).await.expect("stop");
    assert_eq!(stopped.status, InstanceStatus::Stopped);
    assert!(
        manager.query(&instance.id, "SELECT 1;").await.is_err(),
        "query against a stopped server must fail"
    );
    let started = manager.start_instance(&instance.id).await.expect("start");
    assert_eq!(started.status, InstanceStatus::Running);
    let count = manager
        .query(&instance.id, "SELECT count(*) AS n FROM meowql_e2e;")
        .await
        .unwrap();
    assert_eq!(count.results[0].rows[0][0].as_deref(), Some("2"));

    // A new manager on the same data directory adopts the still-running server (the crash /
    // forced-exit case) and reads the persisted instance.
    printer.abort();
    drop(manager);
    let manager = RuntimeManager::new(&dir).expect("reopen runtime manager");
    printer = spawn_printer(&manager, &seen);
    let overview = manager.overview().await;
    assert_eq!(overview.instances.len(), 1);
    assert_eq!(overview.instances[0].id, instance.id);
    assert_eq!(
        overview.instances[0].status,
        InstanceStatus::Running,
        "orphaned server should be adopted"
    );
    assert!(overview.engines[0].installed);
    assert_eq!(
        manager
            .query(&instance.id, "SELECT count(*) AS n FROM meowql_e2e;")
            .await
            .unwrap()
            .results[0]
            .rows[0][0]
            .as_deref(),
        Some("2")
    );

    // Graceful shutdown stops the adopted server; data survives a full restart.
    manager.shutdown().await;
    assert_eq!(manager.overview().await.instances[0].status, InstanceStatus::Stopped);
    printer.abort();
    drop(manager);

    let manager = RuntimeManager::new(&dir).expect("reopen runtime manager again");
    printer = spawn_printer(&manager, &seen);
    let view = manager
        .start_instance(&instance.id)
        .await
        .expect("start from persisted state");
    assert_eq!(view.status, InstanceStatus::Running);
    assert_eq!(view.id, instance.id);
    assert_eq!(view.connection.port, instance.connection.port);
    assert_eq!(
        manager
            .query(&instance.id, "SELECT count(*) AS n FROM meowql_e2e;")
            .await
            .unwrap()
            .results[0]
            .rows[0][0]
            .as_deref(),
        Some("2")
    );

    // Install is idempotent when binaries, instance and running server already exist.
    let again = manager.install("postgresql").await.expect("idempotent install");
    assert_eq!(again.id, instance.id);
    assert_eq!(again.status, InstanceStatus::Running);

    // Remove instance: data deleted, binaries kept.
    manager.remove_instance(&instance.id).await.expect("remove instance");
    let overview = manager.overview().await;
    assert!(overview.instances.is_empty());
    assert!(overview.engines[0].installed);
    assert!(!manager.stop_instance(&instance.id).await.is_ok());

    // Uninstall engine: binaries and any cache archives are removed.
    manager.uninstall_engine("postgresql").await.expect("uninstall engine");
    let overview = manager.overview().await;
    assert!(!overview.engines[0].installed);
    assert!(overview.instances.is_empty());
    assert!(!dir.join("engines").join("postgresql").exists());
    assert!(!dir.join("cache").join("postgresql-18.7-4-windows-x64-binaries.zip").exists());
    let state = std::fs::read_to_string(dir.join("instances.json")).unwrap();
    assert!(state.contains("\"instances\": []"), "{state}");

    printer.abort();
    let stages = seen.lock().unwrap().clone();
    println!("stages seen: {stages:?}");
    let mut expected = vec![
        Stage::Verifying,
        Stage::Extracting,
        Stage::Initializing,
        Stage::Configuring,
        Stage::Starting,
        Stage::Ready,
        Stage::Stopping,
        Stage::Stopped,
        Stage::Removing,
        Stage::Removed,
    ];
    if seeded.is_none() {
        expected.push(Stage::Downloading);
    }
    for stage in expected {
        assert!(stages.contains(&stage), "expected stage {stage:?} in {stages:?}");
    }
    println!("E2E OK");
}
