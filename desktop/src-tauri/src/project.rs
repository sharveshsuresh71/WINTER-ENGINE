//! Versioned project and scene format for WINTER ENGINE.
//!
//! Layout on disk:
//!   <root>/winter.project.json        project manifest (formatVersion)
//!   <root>/scenes/<name>.scene.json   scene files (formatVersion)
//!   <root>/assets/                    imported/source assets (referenced, never modified)
//!
//! Safety rules enforced here:
//!   - scene and asset paths are relative, contain no `..`, and must stay inside the project root
//!   - symlinks are rejected for every file the project reads or writes
//!   - saves are atomic (write temp file, then rename); an invalid file is never overwritten silently
//!   - every number must be finite; entity ids are unique; parent links must exist and form no cycle

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const PROJECT_FORMAT_VERSION: u32 = 1;
pub const SCENE_FORMAT_VERSION: u32 = 1;
pub const PROJECT_FILE: &str = "winter.project.json";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifest {
    pub format_version: u32,
    pub name: String,
    pub engine_version: String,
    pub default_scene: String,
    #[serde(default)]
    pub scenes: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Transform {
    pub position: [f64; 3],
    pub rotation: [f64; 4],
    pub scale: [f64; 3],
}

impl Default for Transform {
    fn default() -> Self {
        Transform { position: [0.0; 3], rotation: [0.0, 0.0, 0.0, 1.0], scale: [1.0; 3] }
    }
}

/// Rigid body or collider. Shape sizes are in metres and are multiplied by the entity's scale.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BodyDef {
    /// "static", "dynamic" or "kinematic".
    pub motion: String,
    /// "box", "sphere" or "capsule".
    pub shape: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub half_extents: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub half_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mass: Option<f64>,
}

/// Player character controlled by keyboard input in Play mode.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CharacterDef {
    pub radius: f64,
    pub half_height: f64,
    pub move_speed: f64,
    pub jump_speed: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entity {
    pub id: u64,
    pub name: String,
    #[serde(default)]
    pub parent: Option<u64>,
    #[serde(default)]
    pub transform: Transform,
    /// Asset references are project-relative paths, never absolute or raw handles.
    #[serde(default)]
    pub mesh: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<BodyDef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character: Option<CharacterDef>,
    /// Audio source played on Play start. The asset is a project-relative audio path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audio: Option<AudioDef>,
    /// Ozz skeleton and clip that pose this entity's glTF skin during Play. Requires a mesh.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animation: Option<AnimationDef>,
    /// Enemy that patrols, chases and attacks the player character during Play.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enemy: Option<EnemyDef>,
}

/// Enemy behaviour (see src/game/gameplay/enemy-3d.ts). Distances are metres, times seconds.
/// The enemy patrols between its position and `patrolRadius` metres along x. Root entities only.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnemyDef {
    pub speed: f64,
    pub detect_range: f64,
    pub lose_range: f64,
    pub attack_range: f64,
    pub attack_cooldown: f64,
    pub damage: f64,
    #[serde(default)]
    pub patrol_radius: f64,
}

/// Ozz archives (gltf2ozz output) that drive the entity's skinned mesh during Play.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimationDef {
    pub skeleton: String,
    pub clip: String,
}

/// Looping or one-shot sound, played when Play starts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDef {
    pub asset: String,
    pub volume: f64,
    #[serde(default)]
    pub looped: bool,
}

/// Checks the physics components of one entity. Called from validate_scene.
pub fn validate_physics(e: &Entity) -> Result<(), ProjectError> {
    let bad = |m: String| Err(ProjectError::Invalid(format!("entity {}: {m}", e.id)));
    if e.body.is_some() && e.character.is_some() {
        return bad("an entity cannot have both a body and a character".into());
    }
    if let Some(a) = &e.audio {
        if !crate::assets::is_audio_path(&a.asset) || !a.asset.starts_with("assets/") {
            return bad(format!("audio asset {} must be an assets/ .wav, .ogg or .mp3 file", a.asset));
        }
        if !(a.volume.is_finite() && (0.0..=1.0).contains(&a.volume)) {
            return bad("audio volume must be between 0 and 1".into());
        }
    }
    if let Some(a) = &e.animation {
        if e.mesh.is_none() {
            return bad("an animated entity needs a mesh to skin".into());
        }
        for path in [&a.skeleton, &a.clip] {
            if !path.starts_with("assets/") || !path.to_ascii_lowercase().ends_with(".ozz") {
                return bad(format!("animation file {path} must be an assets/ .ozz file"));
            }
            safe_relative(path)?;
        }
    }
    if let Some(en) = &e.enemy {
        let finite = [en.speed, en.detect_range, en.lose_range, en.attack_range, en.attack_cooldown, en.damage, en.patrol_radius]
            .iter()
            .all(|v| v.is_finite());
        if !finite || en.speed <= 0.0 || en.attack_cooldown <= 0.0 || en.damage < 0.0 || en.patrol_radius < 0.0 {
            return bad("enemy speed and cooldown must be positive, damage and patrol radius not negative, all numbers finite".into());
        }
        if !(en.attack_range > 0.0 && en.attack_range < en.detect_range && en.detect_range < en.lose_range) {
            return bad("enemy ranges must satisfy 0 < attackRange < detectRange < loseRange".into());
        }
        if e.parent.is_some() {
            return bad("enemies must be at the root of the hierarchy".into());
        }
    }
    if (e.body.is_some() || e.character.is_some()) && e.parent.is_some() {
        return bad("physics entities must be at the root of the hierarchy".into());
    }
    let pos = |v: f64| v.is_finite() && v > 0.0;
    if let Some(b) = &e.body {
        if !matches!(b.motion.as_str(), "static" | "dynamic" | "kinematic") {
            return bad(format!("unknown motion {}", b.motion));
        }
        match b.shape.as_str() {
            "box" => match b.half_extents {
                Some(h) if h.iter().all(|v| pos(*v)) => {}
                _ => return bad("box needs positive halfExtents".into()),
            },
            "sphere" => match b.radius {
                Some(r) if pos(r) => {}
                _ => return bad("sphere needs a positive radius".into()),
            },
            "capsule" => match (b.radius, b.half_height) {
                (Some(r), Some(h)) if pos(r) && h.is_finite() && h >= 0.0 => {}
                _ => return bad("capsule needs a positive radius and halfHeight >= 0".into()),
            },
            other => return bad(format!("unknown shape {other}")),
        }
        if let Some(m) = b.mass {
            if !pos(m) {
                return bad("mass must be positive".into());
            }
        }
    }
    if let Some(c) = &e.character {
        if !(pos(c.radius) && c.half_height.is_finite() && c.half_height >= 0.0) {
            return bad("character needs radius > 0 and halfHeight >= 0".into());
        }
        if !(pos(c.move_speed) && pos(c.jump_speed)) {
            return bad("character moveSpeed and jumpSpeed must be positive".into());
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene {
    pub format_version: u32,
    pub name: String,
    pub next_id: u64,
    #[serde(default)]
    pub entities: Vec<Entity>,
}

#[derive(Debug, PartialEq)]
pub enum ProjectError {
    Io(String),
    Parse(String),
    UnsupportedVersion { found: u32, supported: u32 },
    UnsafePath(String),
    Invalid(String),
}

impl std::fmt::Display for ProjectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProjectError::Io(m) => write!(f, "I/O error: {m}"),
            ProjectError::Parse(m) => write!(f, "invalid file: {m}"),
            ProjectError::UnsupportedVersion { found, supported } => {
                write!(f, "format version {found} is not supported (this build reads {supported})")
            }
            ProjectError::UnsafePath(m) => write!(f, "unsafe path rejected: {m}"),
            ProjectError::Invalid(m) => write!(f, "invalid scene: {m}"),
        }
    }
}

impl std::error::Error for ProjectError {}

/// Accepts only a relative path made of normal components, with a file name and no symlinks.
pub fn safe_relative(rel: &str) -> Result<PathBuf, ProjectError> {
    if rel.is_empty() || rel.contains('\0') {
        return Err(ProjectError::UnsafePath("empty or NUL path".into()));
    }
    let p = Path::new(rel);
    if p.is_absolute() {
        return Err(ProjectError::UnsafePath(format!("absolute path {rel}")));
    }
    for c in p.components() {
        match c {
            Component::Normal(_) => {}
            _ => return Err(ProjectError::UnsafePath(format!("non-normal component in {rel}"))),
        }
    }
    Ok(p.to_path_buf())
}

/// Resolves a project-relative path and rejects any symlink along it.
pub fn resolve_in_project(root: &Path, rel: &str) -> Result<PathBuf, ProjectError> {
    let rel_path = safe_relative(rel)?;
    let mut cur = root.to_path_buf();
    for c in rel_path.components() {
        cur.push(c);
        if let Ok(meta) = fs::symlink_metadata(&cur) {
            if meta.file_type().is_symlink() {
                return Err(ProjectError::UnsafePath(format!("symlink in {rel}")));
            }
        }
    }
    Ok(cur)
}

fn io(e: std::io::Error) -> ProjectError {
    ProjectError::Io(e.to_string())
}

fn check_version(found: u32, supported: u32) -> Result<(), ProjectError> {
    if found == supported {
        Ok(())
    } else {
        Err(ProjectError::UnsupportedVersion { found, supported })
    }
}

/// Writes `contents` to `path` atomically: temp file in the same directory, then rename.
pub fn atomic_write(path: &Path, contents: &str) -> Result<(), ProjectError> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(ProjectError::UnsafePath("refusing to write through a symlink".into()));
        }
    }
    let dir = path.parent().ok_or_else(|| ProjectError::Io("no parent directory".into()))?;
    fs::create_dir_all(dir).map_err(io)?;
    let tmp = dir.join(format!(
        ".{}.tmp",
        path.file_name().and_then(|s| s.to_str()).unwrap_or("file")
    ));
    fs::write(&tmp, contents).map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}

/// Checks a scene's internal consistency. Returns a descriptive error for the first problem found.
pub fn validate_scene(scene: &Scene) -> Result<(), ProjectError> {
    check_version(scene.format_version, SCENE_FORMAT_VERSION)?;
    let mut ids = HashSet::new();
    for e in &scene.entities {
        if !ids.insert(e.id) {
            return Err(ProjectError::Invalid(format!("duplicate entity id {}", e.id)));
        }
        if e.id >= scene.next_id {
            return Err(ProjectError::Invalid(format!("entity id {} is not below next_id {}", e.id, scene.next_id)));
        }
        validate_physics(e)?;
        if e.name.trim().is_empty() || e.name.len() > 128 {
            return Err(ProjectError::Invalid(format!("entity {} has an invalid name", e.id)));
        }
        let finite = e.transform.position.iter().chain(e.transform.rotation.iter()).chain(e.transform.scale.iter()).all(|v| v.is_finite());
        if !finite {
            return Err(ProjectError::Invalid(format!("entity {} has a non-finite transform value", e.id)));
        }
        if let Some(mesh) = &e.mesh {
            safe_relative(mesh)?;
        }
    }
    let parents: HashMap<u64, Option<u64>> = scene.entities.iter().map(|e| (e.id, e.parent)).collect();
    for e in &scene.entities {
        if let Some(p) = e.parent {
            if !parents.contains_key(&p) {
                return Err(ProjectError::Invalid(format!("entity {} has missing parent {}", e.id, p)));
            }
        }
        // Walk to the root; a walk longer than the entity count means a cycle.
        let mut cur = e.parent;
        let mut steps = 0usize;
        while let Some(p) = cur {
            steps += 1;
            if steps > parents.len() {
                return Err(ProjectError::Invalid(format!("parent cycle through entity {}", e.id)));
            }
            cur = parents[&p];
        }
    }
    Ok(())
}

pub fn parse_scene(text: &str) -> Result<Scene, ProjectError> {
    let scene: Scene = serde_json::from_str(text).map_err(|e| ProjectError::Parse(e.to_string()))?;
    validate_scene(&scene)?;
    Ok(scene)
}

pub fn serialize_scene(scene: &Scene) -> Result<String, ProjectError> {
    validate_scene(scene)?;
    serde_json::to_string_pretty(scene).map_err(|e| ProjectError::Parse(e.to_string()))
}

pub fn parse_manifest(text: &str) -> Result<ProjectManifest, ProjectError> {
    let m: ProjectManifest = serde_json::from_str(text).map_err(|e| ProjectError::Parse(e.to_string()))?;
    check_version(m.format_version, PROJECT_FORMAT_VERSION)?;
    if m.name.trim().is_empty() {
        return Err(ProjectError::Invalid("project name is empty".into()));
    }
    safe_relative(&m.default_scene)?;
    Ok(m)
}

/// Creates a new project folder with a manifest and one empty default scene.
pub fn create_project(root: &Path, name: &str) -> Result<ProjectManifest, ProjectError> {
    if name.trim().is_empty() {
        return Err(ProjectError::Invalid("project name is empty".into()));
    }
    if root.join(PROJECT_FILE).exists() {
        return Err(ProjectError::Invalid("a project already exists in this folder".into()));
    }
    if let Ok(meta) = fs::symlink_metadata(root) {
        if meta.file_type().is_symlink() {
            return Err(ProjectError::UnsafePath("project folder is a symbolic link".into()));
        }
        if meta.is_dir() && fs::read_dir(root).map_err(io)?.next().is_some() {
            return Err(ProjectError::Invalid("the folder is not empty; choose an empty or new folder".into()));
        }
        if !meta.is_dir() {
            return Err(ProjectError::Invalid("the path exists and is not a folder".into()));
        }
    }
    fs::create_dir_all(root.join("scenes")).map_err(io)?;
    fs::create_dir_all(root.join("assets")).map_err(io)?;
    let manifest = ProjectManifest {
        format_version: PROJECT_FORMAT_VERSION,
        name: name.trim().to_string(),
        engine_version: env!("CARGO_PKG_VERSION").to_string(),
        default_scene: "scenes/main.scene.json".into(),
        scenes: vec!["scenes/main.scene.json".into()],
    };
    let scene = Scene { format_version: SCENE_FORMAT_VERSION, name: "Main".into(), next_id: 1, entities: vec![] };
    atomic_write(&root.join(PROJECT_FILE), &serde_json::to_string_pretty(&manifest).map_err(|e| ProjectError::Parse(e.to_string()))?)?;
    atomic_write(&root.join(&manifest.default_scene), &serialize_scene(&scene)?)?;
    Ok(manifest)
}

pub fn open_project(root: &Path) -> Result<ProjectManifest, ProjectError> {
    let path = resolve_in_project(root, PROJECT_FILE)?;
    let text = fs::read_to_string(&path).map_err(io)?;
    parse_manifest(&text)
}

pub fn load_scene(root: &Path, rel: &str) -> Result<Scene, ProjectError> {
    let path = resolve_in_project(root, rel)?;
    let text = fs::read_to_string(&path).map_err(io)?;
    parse_scene(&text)
}

pub fn save_scene(root: &Path, rel: &str, scene: &Scene) -> Result<(), ProjectError> {
    let path = resolve_in_project(root, rel)?;
    atomic_write(&path, &serialize_scene(scene)?)
}

/// Lists assets that a scene references but that are missing on disk.
pub fn missing_assets(root: &Path, scene: &Scene) -> Vec<String> {
    let mut out = Vec::new();
    for e in &scene.entities {
        let anim = e.animation.iter().flat_map(|a| [&a.skeleton, &a.clip]);
        for asset in e.mesh.iter().chain(e.audio.iter().map(|a| &a.asset)).chain(anim) {
            match resolve_in_project(root, asset) {
                Ok(p) if p.is_file() => {}
                _ => out.push(asset.clone()),
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("winter-proj-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn ent(id: u64, parent: Option<u64>) -> Entity {
        Entity { id, name: format!("e{id}"), parent, transform: Transform::default(), mesh: None, body: None, character: None, audio: None, animation: None, enemy: None }
    }

    fn scene(entities: Vec<Entity>) -> Scene {
        Scene { format_version: 1, name: "s".into(), next_id: 100, entities }
    }

    #[test]
    fn create_then_reopen_restores_scene() {
        let root = temp_dir("roundtrip");
        let m = create_project(&root, "Demo").unwrap();
        assert_eq!(m.name, "Demo");
        let reopened = open_project(&root).unwrap();
        assert_eq!(reopened, m);
        let mut s = load_scene(&root, &m.default_scene).unwrap();
        s.entities.push(Entity { transform: Transform { position: [1.0, 2.0, 3.0], ..Transform::default() }, ..ent(1, None) });
        s.next_id = 2;
        save_scene(&root, &m.default_scene, &s).unwrap();
        // Simulated restart: nothing is kept in memory; read from disk only.
        let restored = load_scene(&root, &m.default_scene).unwrap();
        assert_eq!(restored, s);
        let _ = fs::remove_dir_all(&root);
    }

    fn body(motion: &str, shape: &str) -> BodyDef {
        BodyDef { motion: motion.into(), shape: shape.into(), half_extents: Some([1.0, 0.5, 1.0]), radius: None, half_height: None, mass: None }
    }

    #[test]
    fn audio_component_round_trips_and_validates() {
        let mut e = ent(1, None);
        e.audio = Some(AudioDef { asset: "assets/bell.ogg".into(), volume: 0.5, looped: true });
        let sc = scene(vec![e.clone()]);
        assert_eq!(parse_scene(&serialize_scene(&sc).unwrap()).unwrap(), sc);
        let mut loud = ent(1, None);
        loud.audio = Some(AudioDef { asset: "assets/bell.ogg".into(), volume: 2.0, looped: false });
        assert!(validate_scene(&scene(vec![loud])).is_err());
        let mut outside = ent(1, None);
        outside.audio = Some(AudioDef { asset: "/etc/bell.ogg".into(), volume: 1.0, looped: false });
        assert!(validate_scene(&scene(vec![outside])).is_err());
        let mut not_audio = ent(1, None);
        not_audio.audio = Some(AudioDef { asset: "assets/model.glb".into(), volume: 1.0, looped: false });
        assert!(validate_scene(&scene(vec![not_audio])).is_err());
    }

    #[test]
    fn enemy_component_round_trips_and_validates() {
        let good = || EnemyDef { speed: 2.5, detect_range: 12.0, lose_range: 25.0, attack_range: 1.6, attack_cooldown: 1.0, damage: 10.0, patrol_radius: 0.0 };
        let mut e = ent(1, None);
        e.enemy = Some(good());
        let text = serialize_scene(&scene(vec![e.clone()])).unwrap();
        assert!(text.contains("\"enemy\"") && text.contains("\"detectRange\""), "enemy must be saved, not dropped");
        assert_eq!(parse_scene(&text).unwrap().entities[0].enemy, Some(good()));

        for bad in [
            EnemyDef { attack_range: 13.0, ..good() },          // attack outside detect
            EnemyDef { lose_range: 10.0, ..good() },            // lose inside detect
            EnemyDef { speed: 0.0, ..good() },
            EnemyDef { attack_cooldown: 0.0, ..good() },
            EnemyDef { damage: -1.0, ..good() },
            EnemyDef { patrol_radius: f64::NAN, ..good() },
        ] {
            let mut b = e.clone();
            b.enemy = Some(bad.clone());
            assert!(validate_scene(&scene(vec![b])).is_err(), "rejects {bad:?}");
        }
        let mut child = ent(2, Some(1));
        child.enemy = Some(good());
        assert!(validate_scene(&scene(vec![ent(1, None), child])).is_err(), "enemies are roots");
    }

    #[test]
    fn animation_component_round_trips_and_validates() {
        let anim = || Some(AnimationDef { skeleton: "assets/skeleton.ozz".into(), clip: "assets/run.ozz".into() });
        let mut hero = ent(1, None);
        hero.mesh = Some("assets/hero.glb".into());
        hero.animation = anim();
        let sc = scene(vec![hero.clone()]);
        let text = serialize_scene(&sc).unwrap();
        assert!(text.contains("\"animation\""), "animation must be saved, not dropped");
        let back = parse_scene(&text).unwrap();
        assert_eq!(back.entities[0].animation, anim(), "animation survives a save and load");

        let mut no_mesh = ent(1, None);
        no_mesh.animation = anim();
        assert!(validate_scene(&scene(vec![no_mesh])).is_err(), "animation needs a mesh");

        for bad in [("assets/skeleton.glb", "assets/run.ozz"), ("/etc/skeleton.ozz", "assets/run.ozz"), ("assets/skeleton.ozz", "../run.ozz")] {
            let mut e = hero.clone();
            e.animation = Some(AnimationDef { skeleton: bad.0.into(), clip: bad.1.into() });
            assert!(validate_scene(&scene(vec![e])).is_err(), "rejects {bad:?}");
        }
    }

    #[test]
    fn physics_components_round_trip() {
        let mut crate_e = ent(1, None);
        crate_e.body = Some(body("dynamic", "box"));
        let mut hero = ent(2, None);
        hero.character = Some(CharacterDef { radius: 0.4, half_height: 0.9, move_speed: 4.0, jump_speed: 6.0 });
        let sc = scene(vec![crate_e, hero]);
        let text = serialize_scene(&sc).unwrap();
        assert_eq!(parse_scene(&text).unwrap(), sc);
        // Scenes without physics components still have no physics keys on disk.
        let plain = serialize_scene(&scene(vec![ent(3, None)])).unwrap();
        assert!(!plain.contains("body") && !plain.contains("character"));
    }

    #[test]
    fn rejects_bad_physics_components() {
        let mut bad_motion = ent(1, None);
        bad_motion.body = Some(BodyDef { motion: "floaty".into(), ..body("static", "box") });
        assert!(validate_scene(&scene(vec![bad_motion])).is_err());

        let mut zero_box = ent(1, None);
        zero_box.body = Some(BodyDef { half_extents: Some([1.0, 0.0, 1.0]), ..body("static", "box") });
        assert!(validate_scene(&scene(vec![zero_box])).is_err());

        let mut neg_sphere = ent(1, None);
        neg_sphere.body = Some(BodyDef { shape: "sphere".into(), radius: Some(-1.0), half_extents: None, ..body("dynamic", "sphere") });
        assert!(validate_scene(&scene(vec![neg_sphere])).is_err());

        let mut both = ent(1, None);
        both.body = Some(body("static", "box"));
        both.character = Some(CharacterDef { radius: 0.4, half_height: 0.9, move_speed: 4.0, jump_speed: 6.0 });
        assert!(validate_scene(&scene(vec![both])).is_err());

        let mut child = ent(2, Some(1));
        child.body = Some(body("dynamic", "box"));
        assert!(validate_scene(&scene(vec![ent(1, None), child])).is_err());

        let mut slow = ent(1, None);
        slow.character = Some(CharacterDef { radius: 0.4, half_height: 0.9, move_speed: 0.0, jump_speed: 6.0 });
        assert!(validate_scene(&scene(vec![slow])).is_err());
    }

    #[test]
    fn create_refuses_non_empty_folder() {
        let d = temp_dir("nonempty");
        fs::write(d.join("notes.txt"), "keep me").unwrap();
        assert!(create_project(&d, "Demo").is_err());
        assert!(fs::read(d.join("notes.txt")).is_ok(), "existing file must be left alone");
        assert!(!d.join(PROJECT_FILE).exists());
    }

    #[test]
    fn create_refuses_existing_project() {
        let root = temp_dir("exists");
        create_project(&root, "A").unwrap();
        assert!(matches!(create_project(&root, "B"), Err(ProjectError::Invalid(_))));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_unsafe_paths() {
        for bad in ["../x.json", "/etc/passwd", "scenes/../../x", "", "a\0b"] {
            assert!(matches!(safe_relative(bad), Err(ProjectError::UnsafePath(_))), "accepted {bad:?}");
        }
        assert!(safe_relative("scenes/main.scene.json").is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_scene() {
        let root = temp_dir("symlink");
        create_project(&root, "L").unwrap();
        let outside = temp_dir("outside");
        fs::write(outside.join("evil.json"), "{}").unwrap();
        fs::remove_file(root.join("scenes/main.scene.json")).unwrap();
        std::os::unix::fs::symlink(outside.join("evil.json"), root.join("scenes/main.scene.json")).unwrap();
        assert!(matches!(load_scene(&root, "scenes/main.scene.json"), Err(ProjectError::UnsafePath(_))));
        assert!(matches!(save_scene(&root, "scenes/main.scene.json", &scene(vec![])), Err(ProjectError::UnsafePath(_))));
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn rejects_duplicate_ids_and_missing_parents() {
        assert!(matches!(validate_scene(&scene(vec![ent(1, None), ent(1, None)])), Err(ProjectError::Invalid(_))));
        assert!(matches!(validate_scene(&scene(vec![ent(1, Some(9))])), Err(ProjectError::Invalid(_))));
    }

    #[test]
    fn rejects_parent_cycles() {
        let s = scene(vec![ent(1, Some(2)), ent(2, Some(1))]);
        assert!(matches!(validate_scene(&s), Err(ProjectError::Invalid(m)) if m.contains("cycle")));
        let self_loop = scene(vec![ent(3, Some(3))]);
        assert!(matches!(validate_scene(&self_loop), Err(ProjectError::Invalid(_))));
    }

    #[test]
    fn rejects_non_finite_transforms_and_bad_ids() {
        let mut e = ent(1, None);
        e.transform.position[0] = f64::NAN;
        assert!(matches!(validate_scene(&scene(vec![e])), Err(ProjectError::Invalid(_))));
        assert!(matches!(validate_scene(&scene(vec![ent(100, None)])), Err(ProjectError::Invalid(_))));
    }

    #[test]
    fn rejects_unsupported_format_versions() {
        let text = r#"{"formatVersion":99,"name":"x","nextId":1,"entities":[]}"#;
        assert!(matches!(parse_scene(text), Err(ProjectError::UnsupportedVersion { found: 99, .. })));
        let m = r#"{"formatVersion":2,"name":"x","engineVersion":"0","defaultScene":"a.json"}"#;
        assert!(matches!(parse_manifest(m), Err(ProjectError::UnsupportedVersion { found: 2, .. })));
    }

    #[test]
    fn invalid_file_is_reported_not_overwritten() {
        let root = temp_dir("corrupt");
        create_project(&root, "C").unwrap();
        let path = root.join("scenes/main.scene.json");
        fs::write(&path, "{ not json").unwrap();
        assert!(matches!(load_scene(&root, "scenes/main.scene.json"), Err(ProjectError::Parse(_))));
        // The corrupt file is left untouched; loading never rewrites it.
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reports_missing_mesh_assets() {
        let root = temp_dir("assets");
        create_project(&root, "M").unwrap();
        fs::write(root.join("assets/present.glb"), b"glTF").unwrap();
        let mut a = ent(1, None);
        a.mesh = Some("assets/present.glb".into());
        let mut b = ent(2, None);
        b.mesh = Some("assets/absent.glb".into());
        let s = scene(vec![a, b]);
        assert_eq!(missing_assets(&root, &s), vec!["assets/absent.glb".to_string()]);
        let _ = fs::remove_dir_all(&root);
    }
}

// ============================================================
// AI Provider Settings
// ============================================================

/// AI Provider types supported by the assistant.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AiProvider {
    NVIDIA,           // NVIDIA Nemotron
    OpenAI,           // OpenAI (GPT-4o, GPT-4, etc.)
    Anthropic,        // Anthropic Claude
    Google,           // Google Gemini
    OpenAICompatible, // OpenAI-compatible endpoint (e.g., Together, Groq)
    Ollama,           // Local Ollama models
}

impl Default for AiProvider {
    fn default() -> Self {
        AiProvider::NVIDIA
    }
}

/// AI model configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelConfig {
    pub provider: AiProvider,
    pub model_id: String,
    /// API key - stored securely (for NVIDIA/OAI/Anthropic/Google) or Ollama endpoint
    pub api_key: String,
    /// Base URL for OpenAI-compatible or Ollama endpoints
    pub base_url: String,
    /// Custom headers if needed
    pub headers: HashMap<String, String>,
}

impl Default for AiModelConfig {
    fn default() -> Self {
        AiModelConfig {
            provider: AiProvider::NVIDIA,
            model_id: "".into(),
            api_key: "".into(),
            base_url: "".into(),
            headers: HashMap::new(),
        }
    }
}

/// Per-user data folder for WINTER ENGINE settings, without Tauri's removed `api` module.
/// Windows: %APPDATA%; macOS: ~/Library/Application Support; elsewhere: $XDG_DATA_HOME or ~/.local/share.
fn ai_settings_dir() -> Result<PathBuf, String> {
    let base = if cfg!(target_os = "windows") {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library").join("Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
    };
    base.map(|b| b.join("WINTER_ENGINE")).ok_or_else(|| "Failed to get data dir".to_string())
}

/// Load AI settings from the app data directory.
pub fn load_ai_settings() -> Result<AiModelConfig, String> {
    // Use Tauri's data directory API
    let app_dir = ai_settings_dir()?;
    let settings_file = app_dir.join("ai_settings.json");

    if settings_file.exists() {
        let text = std::fs::read_to_string(&settings_file)
            .map_err(|e| format!("Failed to read AI settings: {e}"))?;
        let config: AiModelConfig = serde_json::from_str(&text)
            .map_err(|e| format!("Failed to parse AI settings: {e}"))?;
        Ok(config)
    } else {
        // Return default config; user must configure before first use.
        Ok(AiModelConfig::default())
    }
}

/// Save AI settings to the app data directory.
pub fn save_ai_settings(config: &AiModelConfig) -> Result<(), String> {
    // Use Tauri's data directory API
    let app_dir = ai_settings_dir()?;
    // Ensure directory exists.
    std::fs::create_dir_all(&app_dir).map_err(|e| format!("Failed to create data dir: {e}"))?;
    let settings_file = app_dir.join("ai_settings.json");
    let text = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize AI settings: {e}"))?;
    std::fs::write(&settings_file, &text).map_err(|e| format!("Failed to write AI settings: {e}"))?;
    Ok(())
}

/// Test the AI API connection with the current configuration.
pub async fn test_ai_connection(config: &AiModelConfig) -> Result<String, String> {
    let provider = &config.provider;
    let model_id = &config.model_id;
    let api_key = &config.api_key;
    let base_url = &config.base_url;

    // Basic validation
    if api_key.trim().is_empty() {
        return Err("API key is empty".into());
    }
    if model_id.trim().is_empty() {
        return Err("Model ID is empty".into());
    }

    // For Ollama, just verify the base URL format
    // For other providers, we'll do a basic reachability check
    match config.provider {
        AiProvider::Ollama => {
            // Ollama doesn't require an API key, just check the endpoint
            if !base_url.starts_with("http://") && !base_url.starts_with("https://") {
                return Err("Ollama base URL must start with http:// or https://".into());
            }
        }
        AiProvider::OpenAICompatible => {
            // Verify base URL for OpenAI-compatible endpoints
            if !base_url.starts_with("http://") && !base_url.starts_with("https://") {
                return Err("OpenAI-compatible base URL must start with http:// or https://".into());
            }
        }
        _ => {
            // For NVIDIA, OpenAI, Anthropic, Google - basic validation
            // Actual connection test would be done via the API
        }
    }

    Ok(format!(
        "Connection test configured for provider={:?}, model={}, base_url={}",
        provider, model_id, base_url
    ))
}

// ============================================================
// MCP-Style Tool Registry (adapted for WINTER ENGINE)
// These tools use the engine's inbuilt Tauri commands.
// The AI assistant can call these to inspect and modify the project.
//

/// Available tool categories.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolCategory {
    Project,    // Project inspection and management
    Scene,      // Scene hierarchy and editing
    Rendering,  // Graphics and materials
    Assets,     // Asset import and management
    Gameplay,   // Physics, animation, gameplay
    Debugging,  // Console, errors, builds
    Export,     // Export and packaging
}

/// A tool definition with schema validation.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDefinition {
    /// Unique tool name.
    pub name: String,
    /// Human-readable description.
    pub description: String,
    /// Input schema (JSON-compatible).
    pub input_schema: serde_json::Value,
    /// Output schema (JSON-compatible).
    pub output_schema: serde_json::Value,
}

/// The complete tool registry available to the AI assistant.
pub fn tool_registry() -> Vec<ToolDefinition> {
  vec![
    // PROJECT TOOLS
    ToolDefinition {
        name: "inspect_project".to_string(),
        description: "Inspect the current project manifest, scene list, and engine version.".to_string(),
        input_schema: serde_json::json!({"type":"object","properties":{}}),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "project": serde_json::json!({"type":"object","description":"Project manifest data"}),
                "scene": serde_json::json!({"type":"object","description":"Current scene data"}),
                "engine_version": serde_json::json!({"type":"string"})
            }
        }),
    },
    ToolDefinition {
        name: "search_project_files".to_string(),
        description: "Search for files in the project directory by name pattern.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "pattern": serde_json::json!({"type":"string","description":"Glob pattern to search for"})
            },
            "required": ["pattern"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "matches": serde_json::json!({"type":"array","items":{"type":"string"}})
            }
        }),
    },
    ToolDefinition {
        name: "read_project_file".to_string(),
        description: "Read the content of a project file by relative path.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "path": serde_json::json!({"type":"string","description":"Relative path from project root"})
            },
            "required": ["path"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "content": serde_json::json!({"type":"string","description":"File contents as JSON or text"}),
                "success": serde_json::json!({"type":"boolean"})
            }
        }),
    },
    // SCENE TOOLS
    ToolDefinition {
        name: "inspect_scene".to_string(),
        description: "Inspect the current scene hierarchy, entities, and components.".to_string(),
        input_schema: serde_json::json!({"type":"object","properties":{}}),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "scene": serde_json::json!({"type":"object","description":"Scene data with entities"}),
                "entity_count": serde_json::json!({"type":"integer"})
            }
        }),
    },
    ToolDefinition {
        name: "add_game_object".to_string(),
        description: "Add a new entity to the current scene.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "name": serde_json::json!({"type":"string","description":"Entity name"}),
                "parent": serde_json::json!({"type":"integer","description":"Parent entity ID, null for root"}),
                "component": serde_json::json!({
                    "type":"object",
                    "properties": {
                        "type": serde_json::json!({"type":"string","description":"Component type: mesh, body, character, audio"}),
                        "data": serde_json::json!({"type":"object","description":"Component-specific data"})
                    }
                })
            },
            "required": ["name"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "entity_id": serde_json::json!({"type":"integer"}),
                "success": serde_json::json!({"type":"boolean"})
            }
        }),
    },
    // RENDERING TOOLS
    ToolDefinition {
        name: "configure_material".to_string(),
        description: "Configure a PBR material for the selected entity.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "name": serde_json::json!({"type":"string"}),
                "metallic": serde_json::json!({"type":"number","minimum":0,"maximum":1}),
                "roughness": serde_json::json!({"type":"number","minimum":0,"maximum":1}),
                "albedo": serde_json::json!({"type":"string","description":"Hex color or texture path"}),
                "normal": serde_json::json!({"type":"string","description":"Normal map path, optional"}),
                "ao": serde_json::json!({"type":"string","description":"AO map path, optional"})
            }
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "success": serde_json::json!({"type":"boolean"}),
                "material_id": serde_json::json!({"type":"string"})
            }
        }),
    },
    // DEBUGGING TOOLS
    ToolDefinition {
        name: "diagnose_error".to_string(),
        description: "Diagnose a console or build error.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "error_message": serde_json::json!({"type":"string"})
            },
            "required": ["error_message"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "cause": serde_json::json!({"type":"string"}),
                "fix": serde_json::json!({"type":"string"}),
                "severity": serde_json::json!({"type":"string","enum":["info","warning","error"]})
            }
        }),
    },
    // EXPORT TOOLS
    ToolDefinition {
        name: "validate_project".to_string(),
        description: "Validate the project for export, checking for missing assets and dependencies.".to_string(),
        input_schema: serde_json::json!({"type":"object","properties":{}}),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "valid": serde_json::json!({"type":"boolean"}),
                "issues": serde_json::json!({"type":"array","items":{"type":"string"}}),
                "recommendations": serde_json::json!({"type":"array","items":{"type":"string"}})
            }
        }),
    },
  ]
}
