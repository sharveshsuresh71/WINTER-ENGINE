<<<<<<< HEAD
//! Asset import and read for WINTER ENGINE projects: GLB models and audio (WAV, OGG, MP3).
//!
//! Imported files are copied into `<root>/assets/`. The source file is never modified, is read
//! once, and must be a real file (not a symlink) whose header matches its extension. An existing
//! asset is never overwritten.
=======
//! GLB asset import and read for WINTER ENGINE projects.
//!
//! Imported files are copied into `<root>/assets/`. The source file is never modified, is read
//! once, and must be a real file (not a symlink) with a valid GLB 2.0 header whose declared length
//! matches the file size. An existing asset is never overwritten.
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6

use crate::project::{resolve_in_project, ProjectError, PROJECT_FILE};
use std::fs;
use std::io::{Read, Write};
use std::path::Path;

pub const MAX_GLB_BYTES: u64 = 256 * 1024 * 1024;
const ASSETS_DIR: &str = "assets";

fn io(e: std::io::Error) -> ProjectError {
    ProjectError::Io(e.to_string())
}

/// Checks the 12-byte GLB header: magic "glTF", version 2, declared length equal to the file size.
pub fn check_glb_header(bytes: &[u8]) -> Result<(), ProjectError> {
    if bytes.len() < 12 {
        return Err(ProjectError::Invalid("file is shorter than a GLB header".into()));
    }
    if &bytes[0..4] != b"glTF" {
        return Err(ProjectError::Invalid("not a GLB file (bad magic)".into()));
    }
    let version = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if version != 2 {
        return Err(ProjectError::Invalid(format!("GLB version {version} is not supported (need 2)")));
    }
    let declared = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    if declared != bytes.len() {
        return Err(ProjectError::Invalid(format!(
            "GLB header declares {declared} bytes but the file has {}",
            bytes.len()
        )));
    }
    Ok(())
}

<<<<<<< HEAD
/// Supported asset extensions (lowercase).
pub const MODEL_EXT: &str = "glb";
pub const AUDIO_EXTS: [&str; 3] = ["wav", "ogg", "mp3"];

/// True for an audio asset path (project-relative), by extension.
pub fn is_audio_path(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    AUDIO_EXTS.iter().any(|e| lower.ends_with(&format!(".{e}")))
}

/// Checks the file's first bytes against its extension: WAV ("RIFF....WAVE"), OGG ("OggS") or
/// MP3 (an ID3 tag or an MPEG frame sync). GLB is checked by `check_glb_header`.
pub fn check_audio_header(ext: &str, bytes: &[u8]) -> Result<(), ProjectError> {
    let ok = match ext {
        "wav" => bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE",
        "ogg" => bytes.len() >= 4 && &bytes[0..4] == b"OggS",
        "mp3" => bytes.len() >= 3 && (&bytes[0..3] == b"ID3" || (bytes[0] == 0xFF && bytes[1] & 0xE0 == 0xE0)),
        _ => false,
    };
    if ok { Ok(()) } else { Err(ProjectError::Invalid(format!("file is not a valid .{ext}"))) }
}

/// Returns a safe file name for the asset: a base name with a supported extension, with only
/// ASCII letters, digits, '-', '_' and '.' kept from the stem. The extension is lowercased.
=======
/// Returns a safe file name for the asset: a base name ending in .glb, with only
/// ASCII letters, digits, '-', '_' and '.' kept from the stem.
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
pub fn sanitize_file_name(source: &Path) -> Result<String, ProjectError> {
    let base = source
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| ProjectError::UnsafePath("source has no file name".into()))?;
<<<<<<< HEAD
    let dot = base.rfind('.').ok_or_else(|| ProjectError::Invalid("file has no extension".into()))?;
    let ext = base[dot + 1..].to_ascii_lowercase();
    if ext != MODEL_EXT && !AUDIO_EXTS.contains(&ext.as_str()) {
        return Err(ProjectError::Invalid("only .glb, .wav, .ogg and .mp3 files can be imported".into()));
    }
    let stem = &base[..dot];
=======
    if base.len() < 4 || !base[base.len() - 4..].eq_ignore_ascii_case(".glb") {
        return Err(ProjectError::Invalid("only .glb files can be imported".into()));
    }
    let stem = &base[..base.len() - 4];
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    let clean: String = stem
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' })
        .collect();
    if clean.is_empty() || clean.starts_with('.') {
        return Err(ProjectError::Invalid("asset name is empty after cleanup".into()));
    }
<<<<<<< HEAD
    Ok(format!("{clean}.{ext}"))
=======
    Ok(format!("{clean}.glb"))
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
}

fn require_project(root: &Path) -> Result<(), ProjectError> {
    if !root.join(PROJECT_FILE).is_file() {
        return Err(ProjectError::Invalid("this folder is not a WINTER project".into()));
    }
    Ok(())
}

fn write_new_file(path: &Path, bytes: &[u8]) -> Result<(), ProjectError> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.tmp"));
    let _ = fs::remove_file(&tmp);
    {
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(io)?;
        f.write_all(bytes).map_err(io)?;
        f.sync_all().map_err(io)?;
    }
    fs::rename(&tmp, path).map_err(io)
}

<<<<<<< HEAD
/// Copies a validated asset into the project's assets folder and returns its project-relative path.
pub fn import_asset(root: &Path, source: &Path) -> Result<String, ProjectError> {
=======
/// Copies a validated GLB into the project's assets folder and returns its project-relative path.
pub fn import_glb(root: &Path, source: &Path) -> Result<String, ProjectError> {
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    require_project(root)?;
    let file_name = sanitize_file_name(source)?;
    let meta = fs::symlink_metadata(source).map_err(io)?;
    if meta.file_type().is_symlink() {
        return Err(ProjectError::UnsafePath("source is a symbolic link".into()));
    }
    if !meta.is_file() {
        return Err(ProjectError::Invalid("source is not a file".into()));
    }
    if meta.len() > MAX_GLB_BYTES {
        return Err(ProjectError::Invalid(format!("file is larger than {} MiB", MAX_GLB_BYTES >> 20)));
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    fs::File::open(source)
        .map_err(io)?
        .take(MAX_GLB_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io)?;
<<<<<<< HEAD
    let ext = file_name.rsplit('.').next().unwrap_or_default().to_string();
    if ext == MODEL_EXT {
        check_glb_header(&bytes)?;
    } else {
        check_audio_header(&ext, &bytes)?;
    }
=======
    check_glb_header(&bytes)?;
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6

    let assets = resolve_in_project(root, ASSETS_DIR)?;
    if !assets.is_dir() {
        return Err(ProjectError::Invalid("project has no assets folder".into()));
    }
    let rel = format!("{ASSETS_DIR}/{file_name}");
    let dest = resolve_in_project(root, &rel)?;
    if fs::symlink_metadata(&dest).is_ok() {
        return Err(ProjectError::Invalid(format!("an asset named {file_name} already exists")));
    }
    write_new_file(&dest, &bytes)?;
    Ok(rel)
}

<<<<<<< HEAD
/// Lists the model and audio assets in the project, sorted. Symlinks are skipped.
=======
/// Lists the .glb assets in the project, sorted. Symlinks are skipped.
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
pub fn list_assets(root: &Path) -> Result<Vec<String>, ProjectError> {
    require_project(root)?;
    let dir = resolve_in_project(root, ASSETS_DIR)?;
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir).map_err(io)? {
        let entry = entry.map_err(io)?;
        let meta = fs::symlink_metadata(entry.path()).map_err(io)?;
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
<<<<<<< HEAD
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".glb") || is_audio_path(&lower) {
=======
        if name.to_ascii_lowercase().ends_with(".glb") {
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
            out.push(format!("{ASSETS_DIR}/{name}"));
        }
    }
    out.sort();
    Ok(out)
}

/// Reads one asset's bytes. Only files under assets/ are readable.
pub fn read_asset(root: &Path, rel: &str) -> Result<Vec<u8>, ProjectError> {
    if !rel.starts_with("assets/") {
        return Err(ProjectError::UnsafePath(format!("{rel} is outside assets/")));
    }
    let path = resolve_in_project(root, rel)?;
    let meta = fs::symlink_metadata(&path).map_err(io)?;
    if !meta.is_file() {
        return Err(ProjectError::Invalid(format!("{rel} is not a file")));
    }
    if meta.len() > MAX_GLB_BYTES {
        return Err(ProjectError::Invalid(format!("{rel} is too large")));
    }
    fs::read(&path).map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::create_project;
    use std::path::PathBuf;

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("winter-asset-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn fixture() -> Vec<u8> {
        let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../test/fixtures/two-tris.glb");
        fs::read(p).expect("two-tris.glb fixture")
    }

    fn write_src(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let p = dir.join(name);
        fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn imports_and_reads_back_identical_bytes() {
        let base = temp("ok");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        let bytes = fixture();
        let src = write_src(&base, "two tris!.glb", &bytes);
<<<<<<< HEAD
        let rel = import_asset(&root, &src).unwrap();
=======
        let rel = import_glb(&root, &src).unwrap();
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
        assert_eq!(rel, "assets/two_tris_.glb");
        assert_eq!(read_asset(&root, &rel).unwrap(), bytes);
        assert_eq!(list_assets(&root).unwrap(), vec![rel]);
    }

    #[test]
<<<<<<< HEAD
    fn imports_audio_and_rejects_fake_audio() {
        let base = temp("audio");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        let mut wav = b"RIFF".to_vec();
        wav.extend_from_slice(&[36, 0, 0, 0]);
        wav.extend_from_slice(b"WAVEfmt ");
        let src = write_src(&base, "Tone.WAV", &wav);
        assert_eq!(import_asset(&root, &src).unwrap(), "assets/Tone.wav");
        assert_eq!(list_assets(&root).unwrap(), vec!["assets/Tone.wav".to_string()]);
        let ogg = write_src(&base, "bell.ogg", b"OggS\0\0\0\0");
        assert!(import_asset(&root, &ogg).is_ok());
        let mp3 = write_src(&base, "song.mp3", b"ID3\x03\0\0\0\0\0\0");
        assert!(import_asset(&root, &mp3).is_ok());
        let fake = write_src(&base, "fake.wav", b"not audio at all");
        assert!(matches!(import_asset(&root, &fake), Err(ProjectError::Invalid(m)) if m.contains("valid .wav")));
    }

    #[test]
=======
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    fn rejects_non_glb_extension() {
        let base = temp("ext");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        let src = write_src(&base, "model.obj", &fixture());
<<<<<<< HEAD
        assert!(matches!(import_asset(&root, &src), Err(ProjectError::Invalid(_))));
=======
        assert!(matches!(import_glb(&root, &src), Err(ProjectError::Invalid(_))));
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    }

    #[test]
    fn rejects_bad_magic_and_wrong_length() {
        let base = temp("hdr");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        let mut bad_magic = fixture();
        bad_magic[0] = b'X';
        let src = write_src(&base, "bad.glb", &bad_magic);
<<<<<<< HEAD
        assert!(matches!(import_asset(&root, &src), Err(ProjectError::Invalid(m)) if m.contains("magic")));
        let mut truncated = fixture();
        truncated.truncate(truncated.len() - 4);
        let src2 = write_src(&base, "short.glb", &truncated);
        assert!(matches!(import_asset(&root, &src2), Err(ProjectError::Invalid(m)) if m.contains("declares")));
=======
        assert!(matches!(import_glb(&root, &src), Err(ProjectError::Invalid(m)) if m.contains("magic")));
        let mut truncated = fixture();
        truncated.truncate(truncated.len() - 4);
        let src2 = write_src(&base, "short.glb", &truncated);
        assert!(matches!(import_glb(&root, &src2), Err(ProjectError::Invalid(m)) if m.contains("declares")));
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    }

    #[test]
    fn never_overwrites_an_existing_asset() {
        let base = temp("dup");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        let src = write_src(&base, "a.glb", &fixture());
<<<<<<< HEAD
        import_asset(&root, &src).unwrap();
        assert!(matches!(import_asset(&root, &src), Err(ProjectError::Invalid(m)) if m.contains("already exists")));
=======
        import_glb(&root, &src).unwrap();
        assert!(matches!(import_glb(&root, &src), Err(ProjectError::Invalid(m)) if m.contains("already exists")));
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    }

    #[test]
    fn rejects_reads_outside_assets_and_missing_projects() {
        let base = temp("read");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        assert!(matches!(read_asset(&root, "scenes/main.scene.json"), Err(ProjectError::UnsafePath(_))));
        assert!(matches!(read_asset(&root, "assets/../winter.project.json"), Err(ProjectError::UnsafePath(_))));
        let src = write_src(&base, "x.glb", &fixture());
<<<<<<< HEAD
        assert!(matches!(import_asset(&base, &src), Err(ProjectError::Invalid(_))));
=======
        assert!(matches!(import_glb(&base, &src), Err(ProjectError::Invalid(_))));
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_source() {
        let base = temp("link");
        let root = base.join("proj");
        create_project(&root, "Demo").unwrap();
        let real = write_src(&base, "real.glb", &fixture());
        let link = base.join("link.glb");
        std::os::unix::fs::symlink(&real, &link).unwrap();
<<<<<<< HEAD
        assert!(matches!(import_asset(&root, &link), Err(ProjectError::UnsafePath(_))));
=======
        assert!(matches!(import_glb(&root, &link), Err(ProjectError::UnsafePath(_))));
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
    }
}
