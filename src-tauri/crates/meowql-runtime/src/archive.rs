use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::Path;

use zip::ZipArchive;

use crate::error::{IoResultExt, Result, RuntimeError};

/// Extracts a zip archive, writing only entries selected by `map_path`.
///
/// `map_path` receives the archive-relative path normalized to `/` separators and returns the
/// output-relative path (also `/` separated) when the entry should be extracted, or `None` to
/// skip it. Both the archive path and the mapped path must consist of plain relative components
/// (no `..`, no absolute/prefix paths), so a malicious archive cannot write outside `dest_dir`.
pub fn extract_zip_filtered(
    zip_path: &Path,
    dest_dir: &Path,
    map_path: impl Fn(&str) -> Option<String>,
    mut on_progress: impl FnMut(usize, usize),
) -> Result<()> {
    let file = File::open(zip_path).io_ctx(format!("open {}", zip_path.display()))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|err| RuntimeError::Archive(format!("open {}: {err}", zip_path.display())))?;

    // Collect the wanted entries first so progress is measured against what is actually extracted.
    let mut wanted: Vec<(usize, String)> = Vec::new();
    for index in 0..archive.len() {
        let entry = archive
            .by_index_raw(index)
            .map_err(|err| RuntimeError::Archive(format!("read entry {index}: {err}")))?;
        let Some(archive_path) = entry.enclosed_name().as_deref().and_then(normalized) else {
            continue;
        };
        let Some(mapped) = map_path(&archive_path) else {
            continue;
        };
        let Some(out_rel) = normalized(Path::new(&mapped)) else {
            return Err(RuntimeError::Archive(format!(
                "refusing unsafe output path: {mapped}"
            )));
        };
        wanted.push((index, out_rel));
    }

    let total = wanted.len();
    if total == 0 {
        return Err(RuntimeError::Archive(
            "archive contains no matching files".into(),
        ));
    }
    fs::create_dir_all(dest_dir).io_ctx(format!("create {}", dest_dir.display()))?;

    for (position, (index, out_rel)) in wanted.into_iter().enumerate() {
        let mut entry = archive
            .by_index(index)
            .map_err(|err| RuntimeError::Archive(format!("read entry {index}: {err}")))?;
        let out_path = dest_dir.join(&out_rel);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).io_ctx(format!("create {}", out_path.display()))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).io_ctx(format!("create {}", parent.display()))?;
            }
            let out = File::create(&out_path).io_ctx(format!("create {}", out_path.display()))?;
            // A larger write buffer batches the decompressor's small reads into fewer disk writes.
            let mut out = BufWriter::with_capacity(64 * 1024, out);
            io::copy(&mut entry, &mut out).io_ctx(format!("extract {}", out_path.display()))?;
            out.flush().io_ctx(format!("extract {}", out_path.display()))?;
            #[cfg(unix)]
            if let Some(mode) = entry.unix_mode() {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(mode));
            }
        }
        on_progress(position + 1, total);
    }
    Ok(())
}

/// Only plain relative components are accepted, joined with `/`.
fn normalized(path: &Path) -> Option<String> {
    let mut parts = Vec::new();
    for component in path.components() {
        match component {
            std::path::Component::Normal(part) => parts.push(part.to_str()?.to_owned()),
            _ => return None,
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("meowql-zip-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn extracts_mapped_entries_and_ignores_unsafe_paths() {
        let dir = temp_dir();
        let zip_path = dir.join("test.zip");
        {
            let mut writer = ZipWriter::new(File::create(&zip_path).unwrap());
            let options = SimpleFileOptions::default();
            writer.add_directory("pgsql/", options).unwrap();
            writer.start_file("pgsql/bin/tool.exe", options).unwrap();
            writer.write_all(b"binary").unwrap();
            writer.start_file("pgsql/pgAdmin/big.exe", options).unwrap();
            writer.write_all(b"skip me").unwrap();
            writer.start_file("pgsql/../evil.txt", options).unwrap();
            writer.write_all(b"escape").unwrap();
            writer.start_file("../evil2.txt", options).unwrap();
            writer.write_all(b"escape").unwrap();
            writer.finish().unwrap();
        }

        let dest = dir.join("out");
        let mut seen = Vec::new();
        extract_zip_filtered(
            &zip_path,
            &dest,
            |path| match path.strip_prefix("pgsql/") {
                Some(relative) if relative.starts_with("bin/") => Some(relative.to_string()),
                _ => None,
            },
            |done, total| seen.push((done, total)),
        )
        .unwrap();

        assert_eq!(fs::read(dest.join("bin/tool.exe")).unwrap(), b"binary");
        assert!(!dest.join("pgsql").exists());
        assert!(!dest.join("pgAdmin").exists());
        assert!(!dest.join("evil.txt").exists());
        assert!(!dir.join("evil.txt").exists());
        assert!(!dir.join("evil2.txt").exists());
        assert_eq!(seen, vec![(1, 1)]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_mapping_that_escapes_destination() {
        let dir = temp_dir();
        let zip_path = dir.join("test.zip");
        {
            let mut writer = ZipWriter::new(File::create(&zip_path).unwrap());
            writer.start_file("a.txt", SimpleFileOptions::default()).unwrap();
            writer.write_all(b"a").unwrap();
            writer.finish().unwrap();
        }
        let result = extract_zip_filtered(&zip_path, &dir.join("out"), |_| Some("../escaped.txt".into()), |_, _| {});
        assert!(matches!(result, Err(RuntimeError::Archive(_))));
        assert!(!dir.join("escaped.txt").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn empty_selection_is_an_error() {
        let dir = temp_dir();
        let zip_path = dir.join("test.zip");
        {
            let mut writer = ZipWriter::new(File::create(&zip_path).unwrap());
            writer.start_file("a.txt", SimpleFileOptions::default()).unwrap();
            writer.write_all(b"a").unwrap();
            writer.finish().unwrap();
        }
        let result = extract_zip_filtered(&zip_path, &dir.join("out"), |_| None, |_, _| {});
        assert!(matches!(result, Err(RuntimeError::Archive(_))));
        let _ = fs::remove_dir_all(dir);
    }
}
