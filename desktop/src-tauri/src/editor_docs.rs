// Project-backed storage for Babylon node editor documents.
// Documents live under editors/<kind>/<name>.json inside the project folder.
// Every path goes through project::resolve_in_project, and writes go through atomic_write,
// so editor saves cannot escape the project or follow symlinks.

use crate::project::{atomic_write, resolve_in_project, ProjectError};
use std::fs;
use std::path::Path;

pub const KINDS: [&str; 4] = ["nodeMaterial", "geometry", "particles", "renderGraph"];
pub const MAX_DOC_BYTES: usize = 8 * 1024 * 1024;

fn check_kind(kind: &str) -> Result<(), ProjectError> {
    if KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(ProjectError::Invalid(format!("unknown editor kind {kind}")))
    }
}

/// Turns a user-typed name into a safe file stem: letters, digits, '-', '_', and spaces.
pub fn sanitize_doc_name(name: &str) -> Result<String, ProjectError> {
    let t = name.trim();
    if t.is_empty() || t.len() > 64 {
        return Err(ProjectError::Invalid("document name must be 1 to 64 characters".into()));
    }
    if !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == ' ') {
        return Err(ProjectError::Invalid(
            "document name may only use letters, digits, spaces, '-' and '_'".into(),
        ));
    }
    Ok(t.replace(' ', "-").to_ascii_lowercase())
}

fn doc_rel(kind: &str, stem: &str) -> String {
    format!("editors/{kind}/{stem}.json")
}

/// Saves a document and returns its project-relative path.
pub fn save(root: &Path, kind: &str, name: &str, json: &str) -> Result<String, ProjectError> {
    check_kind(kind)?;
    let stem = sanitize_doc_name(name)?;
    if json.len() > MAX_DOC_BYTES {
        return Err(ProjectError::Invalid("editor document is too large".into()));
    }
    serde_json::from_str::<serde_json::Value>(json).map_err(|e| ProjectError::Parse(e.to_string()))?;
    let rel = doc_rel(kind, &stem);
    let path = resolve_in_project(root, &rel)?;
    atomic_write(&path, json)?;
    Ok(rel)
}

pub fn load(root: &Path, kind: &str, name: &str) -> Result<String, ProjectError> {
    check_kind(kind)?;
    let stem = sanitize_doc_name(name)?;
    let path = resolve_in_project(root, &doc_rel(kind, &stem))?;
    fs::read_to_string(&path).map_err(|e| ProjectError::Io(e.to_string()))
}

/// Lists saved document names (without extension) for one editor kind, sorted.
pub fn list(root: &Path, kind: &str) -> Result<Vec<String>, ProjectError> {
    check_kind(kind)?;
    let dir = resolve_in_project(root, &format!("editors/{kind}"))?;
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut names = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| ProjectError::Io(e.to_string()))? {
        let entry = entry.map_err(|e| ProjectError::Io(e.to_string()))?;
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| ProjectError::Io(e.to_string()))?;
        if !meta.file_type().is_file() {
            continue;
        }
        let file = entry.file_name().to_string_lossy().to_string();
        if let Some(stem) = file.strip_suffix(".json") {
            if !stem.starts_with('.') {
                names.push(stem.to_string());
            }
        }
    }
    names.sort();
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("winter-editor-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn save_then_load_round_trips() {
        let root = temp_root("roundtrip");
        let json = r#"{"customType":"BABYLON.NodeMaterial","name":"Brick Wall"}"#;
        let rel = save(&root, "nodeMaterial", "Brick Wall", json).unwrap();
        assert_eq!(rel, "editors/nodeMaterial/brick-wall.json");
        assert_eq!(load(&root, "nodeMaterial", "brick-wall").unwrap(), json);
        assert_eq!(list(&root, "nodeMaterial").unwrap(), vec!["brick-wall".to_string()]);
    }

    #[test]
    fn list_is_empty_before_first_save() {
        let root = temp_root("empty");
        assert!(list(&root, "geometry").unwrap().is_empty());
    }

    #[test]
    fn rejects_unknown_kinds_and_bad_names() {
        let root = temp_root("bad");
        assert!(save(&root, "scene", "x", "{}").is_err());
        for bad in ["../evil", "a/b", "", "name.json", "x\0y"] {
            assert!(sanitize_doc_name(bad).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn rejects_invalid_json_and_writes_nothing() {
        let root = temp_root("json");
        assert!(save(&root, "particles", "fx", "{not json").is_err());
        assert!(list(&root, "particles").unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinked_editor_folder() {
        use std::os::unix::fs::symlink;
        let root = temp_root("symlink");
        let outside = temp_root("symlink-outside");
        fs::create_dir_all(root.join("editors")).unwrap();
        symlink(&outside, root.join("editors/geometry")).unwrap();
        assert!(save(&root, "geometry", "g", "{}").is_err());
        assert!(list(&root, "geometry").is_err());
        assert!(!outside.join("g.json").exists());
    }
}
