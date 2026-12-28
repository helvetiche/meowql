//! MeowQL database runtime manager.
//!
//! This crate has no Tauri dependency. It owns the engine catalog, verified downloads, engine
//! installation, instance lifecycle, health checks, and SQL execution. The desktop shell only
//! translates this API into Tauri commands and events, so the same runtime can be driven by a
//! CLI or tests.
//!
//! Layout of the moving parts:
//! - [`RuntimeManager`]: engine-agnostic facade (paths, persisted state, locking, progress events).
//! - `EngineRuntime` (in `engines`): per-engine adapter trait; PostgreSQL is the first
//!   implementation.
//! - Shared building blocks used by engines: download + checksum verification, zip extraction,
//!   hidden process spawning, free-port selection, and JSON state storage.

mod archive;
pub mod catalog;
mod download;
mod engines;
mod error;
mod events;
mod manager;
mod paths;
mod process;
mod store;

pub use engines::{ConnectionInfo, InstanceStatus, QueryResult, ResultSet};
pub use error::{Result, RuntimeError};
pub use events::{RuntimeEvent, Stage};
pub use manager::{EngineView, InstanceView, Overview, RuntimeManager};
