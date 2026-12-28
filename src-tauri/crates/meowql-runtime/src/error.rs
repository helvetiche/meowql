use std::io;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum RuntimeError {
    #[error("unsupported platform: {0}")]
    UnsupportedPlatform(String),
    #[error("unknown engine: {0}")]
    UnknownEngine(String),
    #[error("unknown instance: {0}")]
    UnknownInstance(String),
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("download failed: {0}")]
    Download(String),
    #[error("checksum mismatch for {file}: expected {expected}, got {actual}")]
    ChecksumMismatch {
        file: String,
        expected: String,
        actual: String,
    },
    #[error("archive error: {0}")]
    Archive(String),
    #[error("io error ({context}): {source}")]
    Io {
        context: String,
        #[source]
        source: io::Error,
    },
    #[error("{0}")]
    Process(String),
    #[error("database error: {0}")]
    Database(String),
    #[error("{0}")]
    Unhealthy(String),
    #[error("state error: {0}")]
    State(String),
}

pub type Result<T> = std::result::Result<T, RuntimeError>;

pub trait IoResultExt<T> {
    fn io_ctx(self, context: impl Into<String>) -> Result<T>;
}

impl<T> IoResultExt<T> for io::Result<T> {
    fn io_ctx(self, context: impl Into<String>) -> Result<T> {
        self.map_err(|source| RuntimeError::Io {
            context: context.into(),
            source,
        })
    }
}
