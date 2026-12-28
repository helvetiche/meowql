use std::path::{Path, PathBuf};

use crate::error::{IoResultExt, Result, RuntimeError};

/// Layout of everything MeowQL persists under its data directory:
///
/// ```text
/// <root>/instances.json                          runtime state
/// <root>/engines/<engine>/<version>/             extracted engine binaries
/// <root>/instances/<instance-id>/                one cluster (data + logs)
/// <root>/cache/                                  temporary downloads
/// ```
#[derive(Debug, Clone)]
pub struct RuntimePaths {
    root: PathBuf,
}

impl RuntimePaths {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn engines_dir(&self) -> PathBuf {
        self.root.join("engines")
    }

    pub fn engine_dir(&self, engine_id: &str, version: &str) -> PathBuf {
        self.engines_dir().join(engine_id).join(version)
    }

    pub fn instances_dir(&self) -> PathBuf {
        self.root.join("instances")
    }

    pub fn instance_dir(&self, id: &str) -> PathBuf {
        self.instances_dir().join(id)
    }

    pub fn cache_dir(&self) -> PathBuf {
        self.root.join("cache")
    }

    pub fn state_file(&self) -> PathBuf {
        self.root.join("instances.json")
    }

    pub fn ensure_layout(&self) -> Result<()> {
        for dir in [self.engines_dir(), self.instances_dir(), self.cache_dir()] {
            std::fs::create_dir_all(&dir).io_ctx(format!("create {}", dir.display()))?;
        }
        Ok(())
    }
}

/// Instance ids become directory names, so only a conservative character set is allowed.
pub fn validate_id(id: &str) -> Result<()> {
    let valid = !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if valid {
        Ok(())
    } else {
        Err(RuntimeError::InvalidInput(format!(
            "invalid identifier: {id}"
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn id_validation_rejects_path_tricks() {
        assert!(validate_id("postgresql-1a2b3c4d").is_ok());
        assert!(validate_id("PG_01").is_ok());
        for bad in ["", "../x", "a/b", "a\\b", "..", "name with space", "c:"] {
            assert!(validate_id(bad).is_err(), "{bad:?} should be rejected");
        }
    }
}
