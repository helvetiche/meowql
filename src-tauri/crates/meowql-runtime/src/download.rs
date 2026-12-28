use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::error::{IoResultExt, Result, RuntimeError};
use crate::events::{Progress, Stage};

const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);
/// A download that receives no bytes for this long is treated as stalled. Without this, a dead
/// TCP connection to the CDN would keep the UI in "Downloading" forever.
const STALL_TIMEOUT: Duration = Duration::from_secs(30);

pub fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

pub async fn sha256_file(path: &Path) -> Result<String> {
    let mut file = tokio::fs::File::open(path)
        .await
        .io_ctx(format!("open {}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let read = file
            .read(&mut buf)
            .await
            .io_ctx(format!("read {}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hex(&hasher.finalize()))
}

fn part_path(dest: &Path) -> PathBuf {
    let mut name = dest.as_os_str().to_os_string();
    name.push(".part");
    PathBuf::from(name)
}

/// Ensures a verified archive exists at `dest`.
///
/// A file already at `dest` is reused only when its SHA-256 matches `expected_sha256`. Downloads
/// stream into `<dest>.part` while being hashed and are moved into place only after the checksum
/// matches, so an interrupted or corrupted download can never be mistaken for a verified archive.
pub async fn ensure_archive(
    url: &str,
    expected_sha256: &str,
    expected_size: Option<u64>,
    dest: &Path,
    progress: &Progress,
    label: &str,
) -> Result<()> {
    let expected = expected_sha256.to_ascii_lowercase();

    if dest.exists() {
        progress.stage(
            Stage::Verifying,
            format!("Verifying cached {label} archive"),
            Some(0.0),
        );
        let actual = sha256_file(dest).await?;
        if actual == expected {
            progress.stage(Stage::Verifying, "Cached archive verified", Some(100.0));
            return Ok(());
        }
        // Corrupt or stale cache: drop it and download a fresh copy.
        tokio::fs::remove_file(dest)
            .await
            .io_ctx(format!("remove stale {}", dest.display()))?;
    }

    let part = part_path(dest);
    let result = download_to(
        url,
        &expected,
        expected_size,
        &part,
        progress,
        label,
        STALL_TIMEOUT,
    )
    .await;
    if let Err(err) = result {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(err);
    }
    tokio::fs::rename(&part, dest)
        .await
        .io_ctx(format!("move download into {}", dest.display()))?;
    Ok(())
}

async fn download_to(
    url: &str,
    expected_sha256: &str,
    expected_size: Option<u64>,
    part: &Path,
    progress: &Progress,
    label: &str,
    stall_timeout: Duration,
) -> Result<()> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("MeowQL/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(30))
        .build()
        .map_err(|err| RuntimeError::Download(format!("cannot create HTTP client: {err}")))?;

    let response = client
        .get(url)
        .send()
        .await
        .map_err(|err| RuntimeError::Download(format!("{label}: {err}")))?
        .error_for_status()
        .map_err(|err| RuntimeError::Download(format!("{label}: {err}")))?;

    let total = response.content_length().or(expected_size);
    let message = format!("Downloading {label}");
    let mut file = tokio::fs::File::create(part)
        .await
        .io_ctx(format!("create {}", part.display()))?;
    let mut hasher = Sha256::new();
    let mut done: u64 = 0;
    let mut last_emit: Option<Instant> = None;

    progress.transfer(Stage::Downloading, &message, 0, total);
    let mut stream = response.bytes_stream();
    loop {
        let next = tokio::time::timeout(stall_timeout, stream.next())
            .await
            .map_err(|_| {
                RuntimeError::Download(format!(
                    "download stalled: no data received for {stall_timeout:?}"
                ))
            })?;
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|err| RuntimeError::Download(format!("{label}: {err}")))?;
        hasher.update(&chunk);
        file.write_all(&chunk)
            .await
            .io_ctx(format!("write {}", part.display()))?;
        done += chunk.len() as u64;
        if last_emit.is_none_or(|at| at.elapsed() >= PROGRESS_INTERVAL) {
            last_emit = Some(Instant::now());
            progress.transfer(Stage::Downloading, &message, done, total);
        }
    }
    file.flush()
        .await
        .io_ctx(format!("flush {}", part.display()))?;
    drop(file);
    if let Some(total) = total
        && done < total
    {
        return Err(RuntimeError::Download(format!(
            "{label}: download ended early after {done} of {total} bytes"
        )));
    }
    progress.transfer(Stage::Downloading, &message, done, total);

    progress.stage(
        Stage::Verifying,
        format!("Verifying SHA-256 checksum of {label}"),
        Some(50.0),
    );
    let actual = hex(&hasher.finalize());
    if actual != expected_sha256 {
        return Err(RuntimeError::ChecksumMismatch {
            file: label.to_string(),
            expected: expected_sha256.to_string(),
            actual,
        });
    }
    progress.stage(Stage::Verifying, "Checksum verified", Some(100.0));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::EventBus;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("meowql-dl-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn hex_encodes_lowercase() {
        assert_eq!(hex(&[0x00, 0x0f, 0xa5, 0xff]), "000fa5ff");
    }

    #[tokio::test]
    async fn sha256_matches_known_vector() {
        let dir = temp_dir();
        let file = dir.join("abc.txt");
        tokio::fs::write(&file, b"abc").await.unwrap();
        assert_eq!(
            sha256_file(&file).await.unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn cached_archive_is_reused_only_when_checksum_matches() {
        let dir = temp_dir();
        let archive = dir.join("cached.zip");
        tokio::fs::write(&archive, b"abc").await.unwrap();
        let bus = EventBus::new();
        let progress = Progress::new(bus, "test", None);
        // Unroutable URL: success proves the network was never touched.
        let ok = ensure_archive(
            "http://127.0.0.1:1/never",
            "BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD",
            Some(3),
            &archive,
            &progress,
            "test",
        )
        .await;
        assert!(ok.is_ok(), "valid cache should be accepted: {ok:?}");
        assert_eq!(std::fs::read(&archive).unwrap(), b"abc");

        // A cache that does not match the expected digest must never be accepted.
        let bad = ensure_archive(
            "http://127.0.0.1:1/never",
            "0000000000000000000000000000000000000000000000000000000000000000",
            Some(3),
            &archive,
            &progress,
            "test",
        )
        .await;
        assert!(matches!(bad, Err(RuntimeError::Download(_))), "unexpected: {bad:?}");
        assert!(!archive.exists(), "invalid cache must be removed");
        assert!(!part_path(&archive).exists(), "partial download must be cleaned up");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn stalled_download_times_out_instead_of_hanging() {
        use std::io::{Read, Write};

        // A local server that sends headers and a few bytes, then goes silent without closing.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            if let Ok((mut socket, _)) = listener.accept() {
                let mut request = [0u8; 1024];
                let _ = socket.read(&mut request);
                let _ = socket.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\n\r\nhello",
                );
                let _ = socket.flush();
                std::thread::sleep(Duration::from_secs(10));
            }
        });

        let dir = temp_dir();
        let part = dir.join("stalled.zip.part");
        let progress = Progress::new(EventBus::new(), "test", None);
        let started = Instant::now();
        let result = download_to(
            &format!("http://{addr}/stalled.zip"),
            "deadbeef",
            None,
            &part,
            &progress,
            "test",
            Duration::from_millis(300),
        )
        .await;

        match result {
            Err(RuntimeError::Download(message)) => {
                assert!(message.contains("stalled"), "unexpected message: {message}");
            }
            other => panic!("expected a stall error, got {other:?}"),
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "stalled download should fail after the timeout, took {:?}",
            started.elapsed()
        );
        let _ = std::fs::remove_dir_all(dir);
    }
}
