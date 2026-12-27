//! Portable source export: packs a WINTER project folder into one ZIP file.
//! Entries are stored without compression, so no extra crate is needed.
//! Generated folders, secrets and symbolic links are left out.

use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::project::PROJECT_FILE;

const SKIP_DIRS: &[&str] = &["node_modules", "target", ".git", "dist", ".cache", ".build"];
const SKIP_FILE_NAMES: &[&str] = &[".env", "credentials.json", "secrets.json"];
const SKIP_EXTENSIONS: &[&str] = &["key", "pem", "p12", "zip"];
const README_TEXT: &str = "WINTER project export\n\n\
Open the WINTER ENGINE desktop app, choose Open project, and select the folder that contains winter.project.json.\n\
The export leaves out node_modules, build output, git history, and key or credential files, so add any\n\
secrets again on the machine where you run the project.\n";

#[derive(Debug, Serialize)]
pub struct ExportReport {
    pub files: usize,
    pub bytes: u64,
    pub zip: String,
}

/// Standard CRC-32 (IEEE), bit-by-bit.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (!(crc & 1)).wrapping_add(1);
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if !SKIP_DIRS.contains(&name.as_str()) {
                collect(&path, out)?;
            }
        } else if meta.is_file() {
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            if SKIP_FILE_NAMES.contains(&name.as_str()) || SKIP_EXTENSIONS.contains(&ext.as_str()) {
                continue;
            }
            out.push(path);
        }
    }
    Ok(())
}

fn entry_name(root: &Path, path: &Path) -> Result<String, String> {
    let rel = path.strip_prefix(root).map_err(|e| e.to_string())?;
    let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect();
    Ok(parts.join("/"))
}

fn put16<W: Write>(w: &mut W, v: u16) -> io::Result<()> {
    w.write_all(&v.to_le_bytes())
}

fn put32<W: Write>(w: &mut W, v: u32) -> io::Result<()> {
    w.write_all(&v.to_le_bytes())
}

struct CentralEntry {
    name: Vec<u8>,
    crc: u32,
    size: u32,
    offset: u32,
}

const DOS_DATE_1980: u16 = 0x0021; // 1980-01-01
const FLAG_UTF8: u16 = 0x0800;

/// Writes a stored ZIP of `entries`, given as (name, bytes). Returns the byte count.
pub fn write_zip<W: Write>(w: &mut W, entries: &[(String, Vec<u8>)]) -> Result<u64, String> {
    let err = |e: io::Error| e.to_string();
    let mut offset: u64 = 0;
    let mut central: Vec<CentralEntry> = Vec::new();
    for (name, data) in entries {
        let name_bytes = name.as_bytes().to_vec();
        if data.len() > u32::MAX as usize || offset > u32::MAX as u64 {
            return Err("project is too large for a single ZIP without ZIP64".into());
        }
        let crc = crc32(data);
        let size = data.len() as u32;
        put32(w, 0x0403_4b50).map_err(err)?;
        put16(w, 20).map_err(err)?;
        put16(w, FLAG_UTF8).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, DOS_DATE_1980).map_err(err)?;
        put32(w, crc).map_err(err)?;
        put32(w, size).map_err(err)?;
        put32(w, size).map_err(err)?;
        put16(w, name_bytes.len() as u16).map_err(err)?;
        put16(w, 0).map_err(err)?;
        w.write_all(&name_bytes).map_err(err)?;
        w.write_all(data).map_err(err)?;
        central.push(CentralEntry { name: name_bytes, crc, size, offset: offset as u32 });
        offset += 30 + central.last().unwrap().name.len() as u64 + data.len() as u64;
    }
    if central.len() > u16::MAX as usize {
        return Err("too many files for a single ZIP".into());
    }
    let cd_start = offset;
    let mut cd_size: u64 = 0;
    for c in &central {
        put32(w, 0x0201_4b50).map_err(err)?;
        put16(w, 20).map_err(err)?;
        put16(w, 20).map_err(err)?;
        put16(w, FLAG_UTF8).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, DOS_DATE_1980).map_err(err)?;
        put32(w, c.crc).map_err(err)?;
        put32(w, c.size).map_err(err)?;
        put32(w, c.size).map_err(err)?;
        put16(w, c.name.len() as u16).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put16(w, 0).map_err(err)?;
        put32(w, 0).map_err(err)?;
        put32(w, c.offset).map_err(err)?;
        w.write_all(&c.name).map_err(err)?;
        cd_size += 46 + c.name.len() as u64;
    }
    if cd_start > u32::MAX as u64 || cd_size > u32::MAX as u64 {
        return Err("project is too large for a single ZIP without ZIP64".into());
    }
    put32(w, 0x0605_4b50).map_err(err)?;
    put16(w, 0).map_err(err)?;
    put16(w, 0).map_err(err)?;
    put16(w, central.len() as u16).map_err(err)?;
    put16(w, central.len() as u16).map_err(err)?;
    put32(w, cd_size as u32).map_err(err)?;
    put32(w, cd_start as u32).map_err(err)?;
    put16(w, 0).map_err(err)?;
    Ok(cd_start + cd_size + 22)
}

/// Exports a project folder to `out` as a ZIP, with a generated README.md.
pub fn export_project_zip(project_root: &Path, out: &Path) -> Result<ExportReport, String> {
    if !project_root.join(PROJECT_FILE).is_file() {
        return Err("not a WINTER project: winter.project.json is missing".into());
    }
    let mut files = Vec::new();
    collect(project_root, &mut files)?;
    let out_abs: Option<PathBuf> = match (fs::canonicalize(out.parent().unwrap_or(Path::new("."))), out.file_name()) {
        (Ok(dir), Some(name)) => Some(dir.join(name)),
        _ => None,
    };
    files.retain(|p| out_abs.as_ref().map_or(true, |o| p != o));
    files.sort();

    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    for path in &files {
        let name = entry_name(project_root, path)?;
        let data = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
        entries.push((name, data));
    }
    entries.push(("README.md".to_string(), README_TEXT.as_bytes().to_vec()));

    let file = File::create(out).map_err(|e| e.to_string())?;
    let mut w = BufWriter::new(file);
    let bytes = write_zip(&mut w, &entries)?;
    w.flush().map_err(|e| e.to_string())?;
    Ok(ExportReport { files: entries.len(), bytes, zip: out.display().to_string() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::create_project;

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("winter-export-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn crc32_matches_standard_vector() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn export_includes_project_and_skips_secrets_and_generated_folders() {
        let root = temp("project");
        let proj = root.join("game");
        create_project(&proj, "Demo").unwrap();
        fs::create_dir_all(proj.join("assets")).unwrap();
        fs::write(proj.join("assets/x.txt"), b"hello").unwrap();
        fs::write(proj.join(".env"), b"SECRET=1").unwrap();
        fs::create_dir_all(proj.join("node_modules/pkg")).unwrap();
        fs::write(proj.join("node_modules/pkg/index.js"), b"x").unwrap();
        let out = root.join("export.zip");

        let report = export_project_zip(&proj, &out).unwrap();
        // winter.project.json, scenes/main.scene.json, assets/x.txt, README.md
        assert_eq!(report.files, 4);

        let bytes = fs::read(&out).unwrap();
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("winter.project.json"));
        assert!(text.contains("assets/x.txt"));
        assert!(text.contains("README.md"));
        assert!(!text.contains(".env"));
        assert!(!text.contains("node_modules"));

        // End-of-central-directory record: entry count is at offset 10 of the last 22 bytes.
        let eocd = &bytes[bytes.len() - 22..];
        assert_eq!(u16::from_le_bytes([eocd[10], eocd[11]]) as usize, 4);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn export_refuses_folder_that_is_not_a_project() {
        let root = temp("notproj");
        let res = export_project_zip(&root, &root.join("out.zip"));
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
