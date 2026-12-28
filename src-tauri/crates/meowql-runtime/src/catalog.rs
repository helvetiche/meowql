use serde::Serialize;

pub const POSTGRES_ID: &str = "postgresql";
pub const POSTGRES_VERSION: &str = "18.7";

#[derive(Debug, Clone, Serialize)]
pub struct ReleaseDescriptor {
    pub version: &'static str,
    pub build: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size_bytes: u64,
    pub file_name: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct EngineDescriptor {
    pub id: &'static str,
    pub name: &'static str,
    pub tagline: &'static str,
    pub version: &'static str,
    pub default_port: u16,
    pub default_username: &'static str,
    pub default_database: &'static str,
    /// Artifact for the current platform, or `None` when this platform is not supported yet.
    pub release: Option<ReleaseDescriptor>,
}

/// Official EDB portable build of PostgreSQL 18.7 (build 4) for Windows x64.
/// Size and SHA-256 were verified against the checksum EDB publishes next to the archive:
/// <https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip.sha256>
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
mod postgres_windows_x64 {
    pub const BUILD: &str = "4";
    pub const URL: &str =
        "https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip";
    pub const SHA256: &str = "c9bf7cec5fc3943bd89a3212db22d23394b1b14fa021432395bd1cbd05e77347";
    pub const SIZE: u64 = 389_514_203;
    pub const FILE_NAME: &str = "postgresql-18.7-4-windows-x64-binaries.zip";
}

pub fn engines() -> Vec<EngineDescriptor> {
    vec![postgres()]
}

pub fn engine(id: &str) -> Option<EngineDescriptor> {
    engines().into_iter().find(|engine| engine.id == id)
}

pub fn postgres() -> EngineDescriptor {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    let release = Some(ReleaseDescriptor {
        version: POSTGRES_VERSION,
        build: postgres_windows_x64::BUILD,
        url: postgres_windows_x64::URL,
        sha256: postgres_windows_x64::SHA256,
        size_bytes: postgres_windows_x64::SIZE,
        file_name: postgres_windows_x64::FILE_NAME,
    });
    #[cfg(not(all(target_os = "windows", target_arch = "x86_64")))]
    let release = None;

    EngineDescriptor {
        id: POSTGRES_ID,
        name: "PostgreSQL",
        tagline: "The world's most advanced open source relational database.",
        version: POSTGRES_VERSION,
        default_port: 5432,
        default_username: "postgres",
        default_database: "postgres",
        release,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_metadata_is_self_consistent() {
        let engine = postgres();
        assert_eq!(engine.id, POSTGRES_ID);
        assert_eq!(engine.version, POSTGRES_VERSION);
        if let Some(release) = &engine.release {
            assert_eq!(release.version, engine.version);
            assert_eq!(release.sha256.len(), 64);
            assert!(release.sha256.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
            assert!(release.url.starts_with("https://"));
            assert!(release.url.ends_with(release.file_name));
            assert!(release.file_name.contains(release.version));
            assert!(release.size_bytes > 100_000_000);
        }
    }
}
