use std::sync::Arc;

use meowql_runtime::{InstanceView, Overview, QueryResult, RuntimeManager};
use tauri::{Emitter, Manager, RunEvent, State};
use tokio::sync::broadcast::error::RecvError;

struct AppState {
    runtime: Arc<RuntimeManager>,
}

/// Runtime errors are already user-readable; commands surface them to the webview as strings.
fn message(err: impl std::fmt::Display) -> String {
    err.to_string()
}

#[tauri::command]
async fn get_overview(state: State<'_, AppState>) -> Result<Overview, String> {
    Ok(state.runtime.overview().await)
}

#[tauri::command]
async fn install_engine(
    state: State<'_, AppState>,
    engine_id: String,
) -> Result<InstanceView, String> {
    state.runtime.install(&engine_id).await.map_err(message)
}

#[tauri::command]
async fn start_instance(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<InstanceView, String> {
    state
        .runtime
        .start_instance(&instance_id)
        .await
        .map_err(message)
}

#[tauri::command]
async fn stop_instance(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<InstanceView, String> {
    state
        .runtime
        .stop_instance(&instance_id)
        .await
        .map_err(message)
}

#[tauri::command]
async fn uninstall_engine(state: State<'_, AppState>, engine_id: String) -> Result<(), String> {
    state
        .runtime
        .uninstall_engine(&engine_id)
        .await
        .map_err(message)
}

#[tauri::command]
async fn run_query(
    state: State<'_, AppState>,
    instance_id: String,
    sql: String,
    database: Option<String>,
) -> Result<QueryResult, String> {
    state
        .runtime
        .query_in_database(&instance_id, database.as_deref(), &sql)
        .await
        .map_err(message)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            // Per-user local app data: %LOCALAPPDATA%\com.njdelponso.meowql on Windows.
            let data_dir = app.path().app_local_data_dir()?;
            let runtime = RuntimeManager::new(data_dir)?;
            app.manage(AppState {
                runtime: runtime.clone(),
            });

            // Forward runtime progress to the webview so the runtime crate stays Tauri-free.
            let handle = app.handle().clone();
            let mut events = runtime.subscribe();
            tauri::async_runtime::spawn(async move {
                loop {
                    match events.recv().await {
                        Ok(event) => {
                            let _ = handle.emit("runtime:progress", &event);
                        }
                        Err(RecvError::Lagged(skipped)) => {
                            eprintln!("meowql: dropped {skipped} runtime progress events");
                        }
                        Err(RecvError::Closed) => break,
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_overview,
            install_engine,
            start_instance,
            stop_instance,
            uninstall_engine,
            run_query
        ])
        .build(tauri::generate_context!())
        .expect("error while building MeowQL");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // Stop managed servers gracefully so no postgres.exe is left behind after exit.
            let runtime = handle.state::<AppState>().runtime.clone();
            tauri::async_runtime::block_on(runtime.shutdown());
        }
    });
}
