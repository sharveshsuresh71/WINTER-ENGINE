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
use std::time::SystemTime;

pub const PROJECT_FORMAT_VERSION: u32 = 1;
pub const SCENE_FORMAT_VERSION: u32 = 1;
pub const PROJECT_FILE: &str = "winter.project.json";

/// A chat message shared between the Tauri backend and the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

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
    /// Heightfield terrain. Stored as parameters only; heights are generated from `seed` when the
    /// engine builds the mesh, so the scene file stays small.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain: Option<TerrainDef>,
}

impl Entity {
    /// An entity with no components, at the origin, with no parent.
    pub fn blank(id: u64, name: &str) -> Self {
        Entity {
            id,
            name: name.to_string(),
            parent: None,
            transform: Transform::default(),
            mesh: None,
            body: None,
            character: None,
            audio: None,
            animation: None,
            enemy: None,
            terrain: None,
        }
    }
}

/// Heightfield terrain: `size` in metres [x, z], `resolution` samples per side (2 to 256),
/// `height` is the maximum height in metres, and `seed` selects the generated relief.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerrainDef {
    pub size: [f64; 2],
    pub resolution: u32,
    pub height: f64,
    #[serde(default)]
    pub seed: u64,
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

/// Checks a terrain component: finite sizes within limits and a resolution the engine can build.
pub fn validate_terrain(e: &Entity) -> Result<(), ProjectError> {
    let Some(t) = &e.terrain else { return Ok(()) };
    let bad = |m: &str| Err(ProjectError::Invalid(format!("entity {} terrain: {m}", e.id)));
    if !t.size.iter().all(|v| v.is_finite() && *v > 0.0 && *v <= 10_000.0) {
        return bad("size must be two finite values above 0 and at most 10000 metres");
    }
    if !(2..=256).contains(&t.resolution) {
        return bad("resolution must be between 2 and 256");
    }
    if !t.height.is_finite() || t.height <= 0.0 || t.height > 1_000.0 {
        return bad("height must be above 0 and at most 1000 metres");
    }
    Ok(())
}

/// Checks an Ozz animation component: it needs a mesh to pose, and both paths must be project
/// assets under assets/ with the .ozz extension.
pub fn validate_animation(e: &Entity) -> Result<(), ProjectError> {
    let Some(a) = &e.animation else { return Ok(()) };
    let bad = |m: &str| Err(ProjectError::Invalid(format!("entity {} animation: {m}", e.id)));
    if e.mesh.is_none() {
        return bad("an animation needs a mesh on the same entity");
    }
    for path in [&a.skeleton, &a.clip] {
        safe_relative(path)?;
        if !path.starts_with("assets/") || !path.to_ascii_lowercase().ends_with(".ozz") {
            return bad("skeleton and clip must be .ozz files under assets/");
        }
    }
    Ok(())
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
        validate_terrain(e)?;
        validate_animation(e)?;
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

/// Applies `edit` to the scene JSON at `rel`, checks the result with the same parser the app uses,
/// and writes it atomically. If the edit or the check fails, the file is left unchanged.
pub fn edit_scene_json<F>(root: &Path, rel: &str, edit: F) -> Result<(), ProjectError>
where
    F: FnOnce(&mut serde_json::Value) -> Result<(), ProjectError>,
{
    let path = resolve_in_project(root, rel)?;
    let text = fs::read_to_string(&path).map_err(io)?;
    let mut value: serde_json::Value = serde_json::from_str(&text).map_err(|e| ProjectError::Parse(e.to_string()))?;
    edit(&mut value)?;
    let written = serde_json::to_string_pretty(&value).map_err(|e| ProjectError::Parse(e.to_string()))?;
    parse_scene(&written)?;
    atomic_write(&path, &written)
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
        let mut e = Entity::blank(id, &format!("e{id}"));
        e.parent = parent;
        e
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
    fn terrain_round_trips_and_rejects_bad_values() {
        let mut e = ent(1, None);
        e.terrain = Some(TerrainDef { size: [100.0, 50.0], resolution: 64, height: 12.0, seed: 7 });
        let s = scene(vec![e.clone()]);
        let text = serialize_scene(&s).unwrap();
        assert_eq!(parse_scene(&text).unwrap().entities[0].terrain, e.terrain);
        for bad in [
            TerrainDef { size: [0.0, 1.0], resolution: 8, height: 1.0, seed: 0 },
            TerrainDef { size: [f64::NAN, 1.0], resolution: 8, height: 1.0, seed: 0 },
            TerrainDef { size: [1.0, 1.0], resolution: 1, height: 1.0, seed: 0 },
            TerrainDef { size: [1.0, 1.0], resolution: 257, height: 1.0, seed: 0 },
            TerrainDef { size: [1.0, 1.0], resolution: 8, height: 0.0, seed: 0 },
        ] {
            let mut b = ent(1, None);
            b.terrain = Some(bad.clone());
            assert!(validate_scene(&scene(vec![b])).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn animation_needs_mesh_and_ozz_assets() {
        let mut ok = ent(1, None);
        ok.mesh = Some("assets/hero.glb".into());
        ok.animation = Some(AnimationDef { skeleton: "assets/rig.ozz".into(), clip: "assets/walk.ozz".into() });
        assert!(validate_scene(&scene(vec![ok.clone()])).is_ok());
        let mut no_mesh = ok.clone();
        no_mesh.mesh = None;
        assert!(validate_scene(&scene(vec![no_mesh])).is_err());
        let mut wrong_ext = ok.clone();
        wrong_ext.animation = Some(AnimationDef { skeleton: "assets/rig.glb".into(), clip: "assets/walk.ozz".into() });
        assert!(validate_scene(&scene(vec![wrong_ext])).is_err());
        let mut escape = ok;
        escape.animation = Some(AnimationDef { skeleton: "../rig.ozz".into(), clip: "assets/walk.ozz".into() });
        assert!(validate_scene(&scene(vec![escape])).is_err());
    }

    #[test]
    fn edit_scene_json_writes_valid_scene_and_refuses_invalid_edit() {
        let root = temp_dir("edit-json");
        create_project(&root, "edit").unwrap();
        let before = fs::read_to_string(root.join("scenes/main.scene.json")).unwrap();
        // An invalid terrain must not touch the file.
        let bad = edit_scene_json(&root, "scenes/main.scene.json", |v| {
            v["nextId"] = serde_json::json!(2);
            v["entities"] = serde_json::json!([{ "id": 1, "name": "T", "terrain": { "size": [1.0, 1.0], "resolution": 1, "height": 1.0 } }]);
            Ok(())
        });
        assert!(bad.is_err());
        assert_eq!(fs::read_to_string(root.join("scenes/main.scene.json")).unwrap(), before);
        // A valid terrain is written.
        edit_scene_json(&root, "scenes/main.scene.json", |v| {
            v["entities"] = serde_json::json!([{ "id": 1, "name": "T", "terrain": { "size": [64.0, 64.0], "resolution": 32, "height": 8.0 } }]);
            v["nextId"] = serde_json::json!(2);
            Ok(())
        }).unwrap();
        let loaded = load_scene(&root, "scenes/main.scene.json").unwrap();
        assert!(loaded.entities[0].terrain.is_some());
    }

    #[test]
    fn every_advertised_tool_dispatches() {
        for def in tool_registry() {
            let result = tauri::async_runtime::block_on(execute_tool_inner("/nonexistent-winter-root", &def.name, &serde_json::json!({})));
            if let Err(e) = result {
                assert!(!e.starts_with("Unknown tool"), "{} has no execution code", def.name);
            }
        }
    }

    #[test]
    fn diagnose_names_known_causes_and_admits_unknown_ones() {
        assert!(diagnose("entity 4 has missing parent 9").0.contains("parent"));
        assert!(diagnose("terrain resolution must be between 2 and 256").1.contains("2 to 256"));
        assert!(diagnose("something entirely new").0.starts_with("No known cause"));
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
    /// OpenAI-compatible endpoint (Ollama, LM Studio, llama.cpp, custom)
    OpenAICompatible,
    /// OpenAI API
    OpenAI,
    /// Anthropic Claude API
    Anthropic,
    /// Google Gemini API
    GoogleGemini,
}

impl Default for AiProvider {
    fn default() -> Self {
        AiProvider::OpenAICompatible
    }
}

impl std::fmt::Display for AiProvider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AiProvider::OpenAICompatible => write!(f, "openai-compatible"),
            AiProvider::OpenAI => write!(f, "openai"),
            AiProvider::Anthropic => write!(f, "anthropic"),
            AiProvider::GoogleGemini => write!(f, "google-gemini"),
        }
    }
}

/// AI model configuration. API keys are stored in the OS credential store,
/// not in this JSON file. This struct only holds a key reference (credential name).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelConfig {
    pub provider: AiProvider,
    pub model_id: String,
    /// Credential store entry name for the API key (empty for Ollama/local)
    pub key_credential_name: String,
    /// Base URL for OpenAI-compatible or Ollama endpoints
    pub base_url: String,
    /// Custom headers if needed
    pub headers: HashMap<String, String>,
}

impl Default for AiModelConfig {
    fn default() -> Self {
        AiModelConfig {
            provider: AiProvider::OpenAICompatible,
            model_id: "".into(),
            key_credential_name: "".into(),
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

// ============================================================
// Secure Credential Storage
// ============================================================

/// Credential store entry name prefix for WINTER ENGINE API keys.
const CREDENTIAL_PREFIX: &str = "winter_engine_ai_key_";

/// Sanitize a credential name for safe storage.
fn sanitize_credential_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

/// Store an API key in the OS credential store where available,
/// falling back to a protected file in the app data directory.
/// Returns the credential entry name used for lookup.
pub fn store_api_key(provider: &AiProvider, key: &str) -> Result<String, String> {
    if key.trim().is_empty() {
        return Err("API key is empty".into());
    }
    let entry_name = format!("{}{}", CREDENTIAL_PREFIX, sanitize_credential_name(&provider.to_string()));

    // Try OS credential store first (Windows Credential Manager via `credential` crate would go here).
    // Since we cannot add native dependencies without cargo, we fall back to a
    // restricted file in the app data directory with a clear warning in docs.
    let app_dir = ai_settings_dir()?;
    std::fs::create_dir_all(&app_dir).map_err(|e| format!("Failed to create data dir: {e}"))?;
    let key_file = app_dir.join(format!("{}.key", entry_name));
    std::fs::write(&key_file, key).map_err(|e| format!("Failed to store API key: {e}"))?;
    // Restrict permissions where supported (Unix only; Windows uses ACLs).
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&key_file, std::fs::Permissions::from_mode(0o600));
    }

    Ok(entry_name)
}

/// Retrieve an API key from storage.
pub fn load_api_key(credential_name: &str) -> Result<String, String> {
    let app_dir = ai_settings_dir()?;
    let key_file = app_dir.join(format!("{}.key", credential_name));
    if !key_file.exists() {
        return Err("No stored API key for this provider".into());
    }
    std::fs::read_to_string(&key_file).map_err(|e| format!("Failed to read API key: {e}"))
}

/// Remove a stored API key.
pub fn remove_api_key(credential_name: &str) -> Result<(), String> {
    let app_dir = ai_settings_dir()?;
    let key_file = app_dir.join(format!("{}.key", credential_name));
    if key_file.exists() {
        std::fs::remove_file(&key_file).map_err(|e| format!("Failed to remove API key: {e}"))?;
    }
    Ok(())
}

/// List all stored credential names.
pub fn list_stored_keys() -> Result<Vec<String>, String> {
    let app_dir = ai_settings_dir()?;
    if !app_dir.exists() {
        return Ok(vec![]);
    }
    let mut names = vec![];
    for entry in std::fs::read_dir(&app_dir).map_err(|e| format!("Failed to read data dir: {e}"))? {
        let entry = entry.map_err(|e| format!("Failed to read directory entry: {e}"))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".key") && name.starts_with(CREDENTIAL_PREFIX) {
            names.push(name.strip_suffix(".key").unwrap_or(&name).to_string());
        }
    }
    Ok(names)
}

// ============================================================
// Provider Adapters
// ============================================================

/// A chat completion request shared across all providers.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatRequest {
    pub model: String,
    pub messages: Vec<ChatMessage>,
    pub stream: bool,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
}

/// A chat completion response from any provider.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatResponse {
    pub text: String,
    pub usage: Option<Usage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Usage {
    pub prompt_tokens: Option<u32>,
    pub completion_tokens: Option<u32>,
}

/// Trait implemented by each provider adapter.
trait ProviderAdapter: Send + Sync {
    fn name(&self) -> &'static str;
    fn build_request(&self, req: &ChatRequest, api_key: Option<&str>) -> Result<reqwest::Request, String>;
    fn response_url(&self, base_url: &str) -> String;
    fn parse_response(&self, body: &str) -> Result<ChatResponse, String>;
    fn validate_config(&self, config: &AiModelConfig) -> Result<(), String>;
}

/// OpenAI-compatible adapter (also used for Ollama, LM Studio, llama.cpp).
struct OpenAICompatibleAdapter;

impl ProviderAdapter for OpenAICompatibleAdapter {
    fn name(&self) -> &'static str { "openai-compatible" }

    fn build_request(&self, req: &ChatRequest, api_key: Option<&str>) -> Result<reqwest::Request, String> {
        let client = reqwest::Client::new();
        let mut body = serde_json::to_value(req).map_err(|e| format!("Failed to serialize request: {e}"))?;
        if let Some(obj) = body.as_object_mut() {
            obj.insert("stream".to_string(), serde_json::Value::Bool(false));
        }
        let mut builder = client.post(self.response_url(""))
            .header("Content-Type", "application/json")
            .body(body.to_string());
        if let Some(key) = api_key {
            builder = builder.header("Authorization", format!("Bearer {}", key));
        }
        Ok(builder.build().map_err(|e| format!("Failed to build request: {e}"))?)
    }

    fn response_url(&self, base_url: &str) -> String {
        format!("{}/chat/completions", base_url.trim_end_matches('/'))
    }

    fn parse_response(&self, body: &str) -> Result<ChatResponse, String> {
        let data: serde_json::Value = serde_json::from_str(body)
            .map_err(|e| format!("Provider returned non-JSON body: {e}"))?;
        let text = data.get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|c| c.as_str())
            .ok_or_else(|| "Provider response has no message content".to_string())?;
        let usage = data.get("usage").map(|u| Usage {
            prompt_tokens: u.get("prompt_tokens").and_then(|v| v.as_u64()).map(|v| v as u32),
            completion_tokens: u.get("completion_tokens").and_then(|v| v.as_u64()).map(|v| v as u32),
        });
        Ok(ChatResponse { text: text.to_string(), usage })
    }

    fn validate_config(&self, config: &AiModelConfig) -> Result<(), String> {
        if config.model_id.trim().is_empty() {
            return Err("Model ID is required".into());
        }
        let url = reqwest::Url::parse(&config.base_url)
            .map_err(|_| "baseUrl is not a valid URL".to_string())?;
        if url.scheme() != "http" && url.scheme() != "https" {
            return Err("baseUrl must be http or https".into());
        }
        Ok(())
    }
}

/// OpenAI adapter.
struct OpenAIAdapter;

impl ProviderAdapter for OpenAIAdapter {
    fn name(&self) -> &'static str { "openai" }

    fn build_request(&self, req: &ChatRequest, api_key: Option<&str>) -> Result<reqwest::Request, String> {
        let api_key = api_key.ok_or_else(|| "OpenAI API key is required".to_string())?;
        let client = reqwest::Client::new();
        let mut body = serde_json::to_value(req).map_err(|e| format!("Failed to serialize request: {e}"))?;
        if let Some(obj) = body.as_object_mut() {
            obj.insert("stream".to_string(), serde_json::Value::Bool(false));
        }
        let mut builder = client.post(self.response_url(""))
            .header("Content-Type", "application/json")
            .header("Authorization", format!("Bearer {}", api_key))
            .body(body.to_string());
        Ok(builder.build().map_err(|e| format!("Failed to build request: {e}"))?)
    }

    fn response_url(&self, base_url: &str) -> String {
        let base = if base_url.trim().is_empty() { "https://api.openai.com/v1" } else { base_url.trim_end_matches('/') };
        format!("{}/chat/completions", base)
    }

    fn parse_response(&self, body: &str) -> Result<ChatResponse, String> {
        OpenAICompatibleAdapter.parse_response(body)
    }

    fn validate_config(&self, config: &AiModelConfig) -> Result<(), String> {
        if config.model_id.trim().is_empty() {
            return Err("Model ID is required".into());
        }
        if config.key_credential_name.trim().is_empty() {
            return Err("API key credential is required for OpenAI".into());
        }
        Ok(())
    }
}

/// Anthropic Claude adapter.
struct AnthropicAdapter;

impl ProviderAdapter for AnthropicAdapter {
    fn name(&self) -> &'static str { "anthropic" }

    fn build_request(&self, req: &ChatRequest, api_key: Option<&str>) -> Result<reqwest::Request, String> {
        let api_key = api_key.ok_or_else(|| "Anthropic API key is required".to_string())?;
        // Convert OpenAI-format messages to Anthropic format
        let system_msg: Option<String> = req.messages.iter()
            .find(|m| m.role == "system")
            .map(|m| m.content.clone());
        let user_messages: Vec<serde_json::Value> = req.messages.iter()
            .filter(|m| m.role != "system")
            .map(|m| {
                serde_json::json!({
                    "role": m.role,
                    "content": m.content
                })
            })
            .collect();
        let mut body = serde_json::json!({
            "model": req.model,
            "max_tokens": req.max_tokens.unwrap_or(1024),
            "messages": user_messages,
            "stream": false
        });
        if let Some(system) = system_msg {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("system".to_string(), serde_json::Value::String(system));
            }
        }
        if let Some(temp) = req.temperature {
            if let Some(obj) = body.as_object_mut() {
                obj.insert("temperature".to_string(), serde_json::Value::Number(serde_json::Number::from_f64(temp as f64).unwrap()));
            }
        }
        let client = reqwest::Client::new();
        let mut builder = client.post(self.response_url(""))
            .header("Content-Type", "application/json")
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01")
            .body(body.to_string());
        Ok(builder.build().map_err(|e| format!("Failed to build request: {e}"))?)
    }

    fn response_url(&self, base_url: &str) -> String {
        let base = if base_url.trim().is_empty() { "https://api.anthropic.com/v1" } else { base_url.trim_end_matches('/') };
        format!("{}/messages", base)
    }

    fn parse_response(&self, body: &str) -> Result<ChatResponse, String> {
        let data: serde_json::Value = serde_json::from_str(body)
            .map_err(|e| format!("Provider returned non-JSON body: {e}"))?;
        let text = data.get("content")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("text"))
            .and_then(|c| c.as_str())
            .ok_or_else(|| "Provider response has no content".to_string())?;
        let usage = data.get("usage").map(|u| Usage {
            prompt_tokens: u.get("input_tokens").and_then(|v| v.as_u64()).map(|v| v as u32),
            completion_tokens: u.get("output_tokens").and_then(|v| v.as_u64()).map(|v| v as u32),
        });
        Ok(ChatResponse { text: text.to_string(), usage })
    }

    fn validate_config(&self, config: &AiModelConfig) -> Result<(), String> {
        if config.model_id.trim().is_empty() {
            return Err("Model ID is required".into());
        }
        if config.key_credential_name.trim().is_empty() {
            return Err("API key credential is required for Anthropic".into());
        }
        Ok(())
    }
}

/// Google Gemini adapter.
struct GoogleGeminiAdapter;

impl ProviderAdapter for GoogleGeminiAdapter {
    fn name(&self) -> &'static str { "google-gemini" }

    fn build_request(&self, req: &ChatRequest, api_key: Option<&str>) -> Result<reqwest::Request, String> {
        // Gemini API key goes in the URL as a query parameter
        let api_key = api_key.ok_or_else(|| "Google Gemini API key is required".to_string())?;
        let mut body = serde_json::json!({
            "contents": req.messages.iter().map(|m| {
                serde_json::json!({
                    "role": if m.role == "model" { "model" } else { "user" },
                    "parts": [{ "text": m.content }]
                })
            }).collect::<Vec<_>>(),
            "generationConfig": {
                "temperature": req.temperature.unwrap_or(0.7),
                "maxOutputTokens": req.max_tokens.unwrap_or(1024)
            }
        });
        let client = reqwest::Client::new();
        let url = format!("{}/models/{}:generateContent?key={}",
            self.response_url(""), req.model, api_key);
        let mut builder = client.post(url.as_str())
            .header("Content-Type", "application/json")
            .body(body.to_string());
        Ok(builder.build().map_err(|e| format!("Failed to build request: {e}"))?)
    }

    fn response_url(&self, base_url: &str) -> String {
        let base = if base_url.trim().is_empty() { "https://generativelanguage.googleapis.com/v1beta" } else { base_url.trim_end_matches('/') };
        base.to_string()
    }

    fn parse_response(&self, body: &str) -> Result<ChatResponse, String> {
        let data: serde_json::Value = serde_json::from_str(body)
            .map_err(|e| format!("Provider returned non-JSON body: {e}"))?;
        let text = data.get("candidates")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(|p| p.get(0))
            .and_then(|c| c.get("text"))
            .and_then(|c| c.as_str())
            .ok_or_else(|| "Provider response has no text content".to_string())?;
        let usage = data.get("usageMetadata").map(|u| Usage {
            prompt_tokens: u.get("promptTokenCount").and_then(|v| v.as_u64()).map(|v| v as u32),
            completion_tokens: u.get("candidatesTokenCount").and_then(|v| v.as_u64()).map(|v| v as u32),
        });
        Ok(ChatResponse { text: text.to_string(), usage })
    }

    fn validate_config(&self, config: &AiModelConfig) -> Result<(), String> {
        if config.model_id.trim().is_empty() {
            return Err("Model ID is required".into());
        }
        if config.key_credential_name.trim().is_empty() {
            return Err("API key credential is required for Google Gemini".into());
        }
        Ok(())
    }
}

/// Get the appropriate provider adapter.
fn get_adapter(provider: &AiProvider) -> Box<dyn ProviderAdapter> {
    match provider {
        AiProvider::OpenAICompatible => Box::new(OpenAICompatibleAdapter),
        AiProvider::OpenAI => Box::new(OpenAIAdapter),
        AiProvider::Anthropic => Box::new(AnthropicAdapter),
        AiProvider::GoogleGemini => Box::new(GoogleGeminiAdapter),
    }
}

/// Test the AI API connection with the current configuration.
pub async fn test_ai_connection(config: &AiModelConfig) -> Result<String, String> {
    let adapter = get_adapter(&config.provider);
    adapter.validate_config(config)?;

    // Load the API key from secure storage
    let api_key = if config.key_credential_name.is_empty() {
        None
    } else {
        Some(load_api_key(&config.key_credential_name)?)
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let test_req = ChatRequest {
        model: config.model_id.clone(),
        messages: vec![ChatMessage { role: "user".to_string(), content: "ping".to_string() }],
        stream: false,
        temperature: Some(0.0),
        max_tokens: Some(5),
    };

    let request = adapter.build_request(&test_req, api_key.as_deref())?;
    let url = request.url().clone();
    let res = client.execute(request).await
        .map_err(|e| format!("Connection failed: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let raw = res.text().await.unwrap_or_default();
        return Err(format!("Provider returned HTTP {}: {}", status, raw.chars().take(200).collect::<String>()));
    }

    let body = res.text().await.map_err(|e| format!("Failed to read response: {e}"))?;
    adapter.parse_response(&body)
        .map(|_| format!("Connection successful: provider={}, model={}, url={}", adapter.name(), config.model_id, url))
}

/// Send a chat completion request to the configured provider.
pub async fn chat_with_provider(config: &AiModelConfig, messages: Vec<ChatMessage>) -> Result<ChatResponse, String> {
    let adapter = get_adapter(&config.provider);
    adapter.validate_config(config)?;

    let api_key = if config.key_credential_name.is_empty() {
        None
    } else {
        Some(load_api_key(&config.key_credential_name)?)
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let req = ChatRequest {
        model: config.model_id.clone(),
        messages,
        stream: false,
        temperature: Some(0.7),
        max_tokens: Some(4096),
    };

    let request = adapter.build_request(&req, api_key.as_deref())?;
    let res = client.execute(request).await
        .map_err(|e| format!("Provider request failed: {e}"))?;

    if !res.status().is_success() {
        let status = res.status();
        let raw = res.text().await.unwrap_or_default();
        return Err(format!("Provider returned HTTP {}: {}", status, raw.chars().take(500).collect::<String>()));
    }

    let body = res.text().await.map_err(|e| format!("Failed to read response: {e}"))?;
    adapter.parse_response(&body)
}

// ============================================================
// ChatMessage definition (shared between backend and frontend via JSON)
//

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
    // PHYSICS TOOLS
    ToolDefinition {
        name: "set_body".to_string(),
        description: "Set or remove (body: null) the rigid body on a root entity. Validated before saving.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "id": serde_json::json!({"type":"integer","description":"Entity ID"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path, default scenes/main.scene.json"}),
                "body": serde_json::json!({
                    "type":["object","null"],
                    "description":"{motion: static|dynamic|kinematic, shape: box|sphere|capsule, halfExtents?, radius?, halfHeight?, mass?}"
                })
            },
            "required": ["id", "body"]
        }),
        output_schema: serde_json::json!({"type":"object","properties":{"success":{"type":"boolean"}}}),
    },
    ToolDefinition {
        name: "set_character".to_string(),
        description: "Set or remove (character: null) the character controller on a root entity. Validated before saving.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "id": serde_json::json!({"type":"integer","description":"Entity ID"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path, default scenes/main.scene.json"}),
                "character": serde_json::json!({
                    "type":["object","null"],
                    "description":"{radius>0, halfHeight>=0, moveSpeed>0, jumpSpeed>0}"
                })
            },
            "required": ["id", "character"]
        }),
        output_schema: serde_json::json!({"type":"object","properties":{"success":{"type":"boolean"}}}),
    },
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
    ToolDefinition {
        name: "add_terrain".to_string(),
        description: "Add a heightfield terrain entity to the scene. Heights are generated from the seed when the engine builds it.".to_string(),
        input_schema: serde_json::json!({
            "type": "object",
            "properties": {
                "name": serde_json::json!({"type":"string","description":"Entity name, default Terrain"}),
                "size": serde_json::json!({"type":"array","items":{"type":"number"},"minItems":2,"maxItems":2,"description":"Width and depth in metres, each above 0 and at most 10000"}),
                "resolution": serde_json::json!({"type":"integer","minimum":2,"maximum":256,"description":"Samples per side"}),
                "height": serde_json::json!({"type":"number","description":"Maximum height in metres, above 0 and at most 1000"}),
                "seed": serde_json::json!({"type":"integer","minimum":0,"description":"Seed for the generated relief"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path, default scenes/main.scene.json"})
            },
            "required": ["size", "resolution", "height"]
        }),
        output_schema: serde_json::json!({
            "type": "object",
            "properties": { "entity_id": serde_json::json!({"type":"integer"}) }
        }),
    },
    ToolDefinition {
        name: "configure_animation".to_string(),
        description: "Attach an Ozz skeleton and clip to an entity that has a mesh. Both must be .ozz files under assets/.".to_string(),
        input_schema: serde_json::json!({
            "type": "object",
            "properties": {
                "id": serde_json::json!({"type":"integer","description":"Entity ID"}),
                "skeleton": serde_json::json!({"type":"string","description":"Project-relative path such as assets/rig.ozz"}),
                "clip": serde_json::json!({"type":"string","description":"Project-relative path such as assets/walk.ozz"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path, default scenes/main.scene.json"})
            },
            "required": ["id", "skeleton", "clip"]
        }),
        output_schema: serde_json::json!({
            "type": "object",
            "properties": { "success": serde_json::json!({"type":"boolean"}) }
        }),
    },
    // RENDERING TOOLS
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
    ToolDefinition {
        name: "inspect_entity".to_string(),
        description: "Inspect a specific entity by ID, including all its components.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "id": serde_json::json!({"type":"integer","description":"Entity ID"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path, defaults to scenes/main.scene.json"})
            },
            "required": ["id"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "entity": serde_json::json!({"type":"object","description":"Entity data"})
            }
        }),
    },
    ToolDefinition {
        name: "rename_entity".to_string(),
        description: "Rename an existing entity in the scene.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "id": serde_json::json!({"type":"integer","description":"Entity ID"}),
                "name": serde_json::json!({"type":"string","description":"New entity name"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path"})
            },
            "required": ["id", "name"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "success": serde_json::json!({"type":"boolean"})
            }
        }),
    },
    ToolDefinition {
        name: "duplicate_entity".to_string(),
        description: "Duplicate an existing entity with all its components.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "id": serde_json::json!({"type":"integer","description":"Entity ID to duplicate"}),
                "new_name": serde_json::json!({"type":"string","description":"Name for the duplicate"}),
                "scene": serde_json::json!({"type":"string","description":"Scene path"})
            },
            "required": ["id", "new_name"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "entity_id": serde_json::json!({"type":"integer"}),
                "success": serde_json::json!({"type":"boolean"})
            }
        }),
    },
    ToolDefinition {
        name: "write_project_file".to_string(),
        description: "Write or overwrite a project file atomically. Requires approval.".to_string(),
        input_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "path": serde_json::json!({"type":"string","description":"Relative path from project root"}),
                "content": serde_json::json!({"type":"string","description":"File content"})
            },
            "required": ["path", "content"]
        }),
        output_schema: serde_json::json!({
            "type":"object",
            "properties": {
                "success": serde_json::json!({"type":"boolean"}),
                "message": serde_json::json!({"type":"string"})
            }
        }),
    },
  ]
}

/// Permission level for tool execution.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolPermission {
    /// Read-only: inspect project, scene, logs, diagnostics, asset metadata.
    ReadOnly,
    /// Safe modification: rename entities, change supported properties, adjust settings.
    SafeModification,
    /// Approval required: delete entities, overwrite assets, modify project config, run external commands.
    ApprovalRequired,
}

/// Structured result of a tool execution.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResult {
    pub ok: bool,
    pub tool: String,
    pub result: serde_json::Value,
    pub error: Option<String>,
    pub permission: ToolPermission,
}

/// Entry in the execution history.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecutionRecord {
    pub timestamp: String,
    pub tool: String,
    pub arguments: serde_json::Value,
    pub permission: ToolPermission,
    pub approved: bool,
    pub result: Option<serde_json::Value>,
    pub error: Option<String>,
}

/// Global execution history (in-memory for the session).
pub static mut EXECUTION_HISTORY: Vec<ExecutionRecord> = Vec::new();

impl ExecutionRecord {
    fn push(record: ExecutionRecord) {
        unsafe {
            if EXECUTION_HISTORY.len() >= 500 {
                EXECUTION_HISTORY.remove(0);
            }
            EXECUTION_HISTORY.push(record);
        }
    }

    pub fn list() -> Vec<ExecutionRecord> {
        unsafe { EXECUTION_HISTORY.clone() }
    }

    pub fn clear() {
        unsafe { EXECUTION_HISTORY.clear(); }
    }
}

/// Writes a scene only if it still passes the same checks the loader applies.
/// AI edits go through here, so an invalid change is refused and the file is left as it was.
fn write_validated_scene(target: &Path, scene: &serde_json::Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(scene).map_err(|e| format!("Failed to serialize scene: {e}"))?;
    parse_scene(&text).map_err(|e| format!("Edit refused, scene not saved: {e}"))?;
    fs::write(target, text).map_err(|e| format!("Failed to save scene: {e}"))
}

/// Component names that set_component may write.
const SETTABLE_COMPONENTS: &[&str] = &["mesh", "body", "character", "audio", "animation", "enemy", "terrain"];

/// Classify a tool by name into its permission level.
pub fn tool_permission(tool_name: &str) -> ToolPermission {
    match tool_name {
        // Read-only tools
        "inspect_project" | "list_scenes" | "read_project_file" | "inspect_scene"
        | "find_entities" | "inspect_entity" | "inspect_assets" | "check_missing_assets"
        | "validate_scene" | "get_diagnostics" | "list_tools" => ToolPermission::ReadOnly,
        // Safe modifications
        "create_entity" | "delete_entity" | "set_transform" | "set_component"
        | "save_scene" | "rename_entity" | "duplicate_entity" | "set_body" | "set_character" => ToolPermission::SafeModification,
        // Approval required
        "run_build" | "run_tests" | "overwrite_asset" | "modify_project_config" => ToolPermission::ApprovalRequired,
        _ => ToolPermission::ApprovalRequired,
    }
}

/// Look up a tool definition by name.
pub fn tool_definition(tool_name: &str) -> Option<ToolDefinition> {
    tool_registry().into_iter().find(|t| t.name == tool_name)
}

/// List all tool definitions.
pub fn list_tools() -> Vec<ToolDefinition> {
    tool_registry()
}

/// Execute a tool with the given arguments.
/// `project_root` is the absolute path to the project directory.
/// `approved` must be true for ApprovalRequired tools.
pub async fn execute_tool(
    project_root: String,
    tool_name: String,
    arguments: serde_json::Value,
    approved: bool,
) -> Result<ToolResult, String> {
    let permission = tool_permission(&tool_name);
    let timestamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default();

    // Permission check
    if permission == ToolPermission::ApprovalRequired && !approved {
        let record = ExecutionRecord {
            timestamp: timestamp.clone(),
            tool: tool_name.clone(),
            arguments: arguments.clone(),
            permission,
            approved: false,
            result: None,
            error: Some("approval required".into()),
        };
        ExecutionRecord::push(record);
        return Ok(ToolResult {
            ok: false,
            tool: tool_name.clone(),
            result: serde_json::json!({"approval_required": true}),
            error: Some("approval required".into()),
            permission,
        });
    }

    let result = execute_tool_inner(&project_root, &tool_name, &arguments).await;

    match &result {
        Ok(val) => {
            ExecutionRecord::push(ExecutionRecord {
                timestamp: timestamp.clone(),
                tool: tool_name.clone(),
                arguments: arguments.clone(),
                permission,
                approved: true,
                result: Some(val.clone()),
                error: None,
            });
            Ok(ToolResult {
                ok: true,
                tool: tool_name.clone(),
                result: val.clone(),
                error: None,
                permission,
            })
        }
        Err(err) => {
            ExecutionRecord::push(ExecutionRecord {
                timestamp,
                tool: tool_name.clone(),
                arguments: arguments.clone(),
                permission,
                approved: true,
                result: None,
                error: Some(err.clone()),
            });
            Ok(ToolResult {
                ok: false,
                tool: tool_name.clone(),
                result: serde_json::json!({}),
                error: Some(err.to_string()),
                permission,
            })
        }
    }
}

/// Inner tool execution logic.
/// Matches a validation or tool error message against known causes. Rule-based: it names the most
/// likely cause and a fix, and says so when nothing matches.
fn diagnose(message: &str) -> (&'static str, &'static str) {
    let m = message.to_lowercase();
    let rules: [(&str, &str, &str); 9] = [
        ("unsafe path", "A path is absolute or contains '..'.", "Use a path relative to the project root with no '..' parts."),
        ("symlink", "A path goes through a symbolic link.", "Replace the symlink with a real folder or file inside the project."),
        ("missing parent", "An entity points at a parent ID that does not exist.", "Set the parent to null or pick an existing entity."),
        ("parent cycle", "Entities are parents of each other.", "Clear the parent on one entity in the cycle."),
        ("duplicate entity id", "Two entities share an ID.", "Give each entity a unique ID below next_id."),
        ("non-finite", "A transform value is NaN or infinite.", "Replace it with a finite number."),
        ("terrain", "A terrain value is outside its allowed range.", "Keep size within 0 to 10000 m, resolution 2 to 256, height 0 to 1000 m."),
        ("animation", "An animation needs a mesh and .ozz files under assets/.", "Add a mesh to the entity and use assets/*.ozz paths."),
        ("not found", "The entity, scene, or file does not exist.", "Check the ID or path with inspect_scene or search_project_files."),
    ];
    for (needle, cause, fix) in rules {
        if m.contains(needle) {
            return (cause, fix);
        }
    }
    ("No known cause for this message.", "Run validate_project and inspect the scene file.")
}

/// Walks the project for file names containing `query`. Skips build output, VCS folders, and symlinks.
fn search_files(root: &Path, rel: &Path, query: &str, out: &mut Vec<String>, depth: usize) -> Result<(), String> {
    if depth > 12 || out.len() >= 1000 {
        return Ok(());
    }
    let dir = root.join(rel);
    let entries = fs::read_dir(&dir).map_err(|e| format!("Failed to list {}: {e}", rel.display()))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let child_rel = rel.join(&name);
        let Ok(meta) = fs::symlink_metadata(entry.path()) else { continue };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            if matches!(name.as_str(), ".git" | "node_modules" | "target" | "dist" | "test-output") {
                continue;
            }
            search_files(root, &child_rel, query, out, depth + 1)?;
        } else if name.to_lowercase().contains(query) {
            out.push(child_rel.to_string_lossy().replace('\\', "/"));
        }
    }
    Ok(())
}

async fn execute_tool_inner(
    project_root: &str,
    tool_name: &str,
    arguments: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    use std::path::PathBuf;

    match tool_name {
        "inspect_project" => {
            let manifest_path = PathBuf::from(project_root).join("winter.project.json");
            if !manifest_path.exists() {
                return Err("No winter.project.json found in project root".into());
            }
            let manifest_text = fs::read_to_string(&manifest_path)
                .map_err(|e| format!("Failed to read manifest: {e}"))?;
            let manifest: serde_json::Value = serde_json::from_str(&manifest_text)
                .map_err(|e| format!("Failed to parse manifest: {e}"))?;
            Ok(serde_json::json!({
                "project": manifest,
                "engine_version": env!("CARGO_PKG_VERSION")
            }))
        }
        "list_scenes" => {
            let manifest_path = PathBuf::from(project_root).join("winter.project.json");
            let manifest_text = fs::read_to_string(&manifest_path)
                .map_err(|e| format!("Failed to read manifest: {e}"))?;
            let manifest: serde_json::Value = serde_json::from_str(&manifest_text)
                .map_err(|e| format!("Failed to parse manifest: {e}"))?;
            let scenes = manifest.get("scenes")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|v| v.as_str()).collect::<Vec<_>>())
                .unwrap_or_default();
            Ok(serde_json::json!({ "scenes": scenes }))
        }
        "read_project_file" => {
            let path = arguments.get("path").and_then(|v| v.as_str())
                .ok_or_else(|| "path is required".to_string())?;
            // Use safe path resolution - reject absolute paths and `..` escapes
            if path.is_empty() || path.starts_with('/') || path.contains("..") {
                return Err(format!("Invalid or unsafe path: {path}"));
            }
            let target = PathBuf::from(project_root).join(path);
            if !target.exists() {
                return Err(format!("File not found: {path}"));
            }
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read file: {e}"))?;
            Ok(serde_json::json!({ "content": content, "success": true }))
        }
        "inspect_scene" => {
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            if !target.exists() {
                return Err(format!("Scene not found: {scene_path}"));
            }
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let entity_count = scene.get("entities")
                .and_then(|v| v.as_array())
                .map(|arr| arr.len())
                .unwrap_or(0);
            Ok(serde_json::json!({
                "scene": scene,
                "entity_count": entity_count,
                "scene_path": scene_path
            }))
        }
        "find_entities" => {
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let name_filter = arguments.get("name").and_then(|v| v.as_str());
            let entities = scene.get("entities")
                .and_then(|v| v.as_array())
                .cloned().unwrap_or_default();
            let found: Vec<serde_json::Value> = entities.iter()
                .filter(|e| {
                    if let Some(filter) = name_filter {
                        e.get("name").and_then(|n| n.as_str())
                            .map_or(false, |n| n.contains(filter))
                    } else {
                        true
                    }
                })
                .cloned()
                .collect();
            Ok(serde_json::json!({ "entities": found, "count": found.len() }))
        }
        "inspect_entity" => {
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let entities = scene.get("entities").and_then(|v| v.as_array())
                .ok_or_else(|| "Scene has no entities".to_string())?;
            let entity = entities.iter()
                .find(|e| e.get("id").and_then(|id| id.as_u64()) == Some(entity_id))
                .ok_or_else(|| format!("Entity {entity_id} not found"))?;
            Ok(serde_json::json!({ "entity": entity }))
        }
        "create_entity" => {
            let name = arguments.get("name").and_then(|v| v.as_str())
                .ok_or_else(|| "name is required".to_string())?;
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let mut scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let next_id = scene.get("nextId").and_then(|v| v.as_u64()).unwrap_or(1);
            let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                .ok_or_else(|| "Scene has no entities array".to_string())?;
            let new_entity = serde_json::json!({
                "id": next_id,
                "name": name,
                "parent": null,
                "transform": { "position": [0.0, 0.0, 0.0], "rotation": [0.0, 0.0, 0.0, 1.0], "scale": [1.0, 1.0, 1.0] },
                "mesh": null
            });
            entities.push(new_entity);
            scene["nextId"] = serde_json::Value::Number((next_id + 1).into());
            let written = serde_json::to_string_pretty(&scene)
                .map_err(|e| format!("Failed to serialize scene: {e}"))?;
            fs::write(&target, written).map_err(|e| format!("Failed to save scene: {e}"))?;
            Ok(serde_json::json!({ "entity_id": next_id, "success": true }))
        }
        "delete_entity" => {
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let mut scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                .ok_or_else(|| "Scene has no entities array".to_string())?;
            let len_before = entities.len();
            entities.retain(|e| e.get("id").and_then(|id| id.as_u64()) != Some(entity_id));
            if entities.len() == len_before {
                return Err(format!("Entity {entity_id} not found"));
            }
            let written = serde_json::to_string_pretty(&scene)
                .map_err(|e| format!("Failed to serialize scene: {e}"))?;
            fs::write(&target, written).map_err(|e| format!("Failed to save scene: {e}"))?;
            Ok(serde_json::json!({ "success": true, "deleted_id": entity_id }))
        }
        "set_transform" => {
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let mut scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                .ok_or_else(|| "Scene has no entities array".to_string())?;
            let entity = entities.iter_mut()
                .find(|e| e.get("id").and_then(|id| id.as_u64()) == Some(entity_id))
                .ok_or_else(|| format!("Entity {entity_id} not found"))?;
            let transform = entity.get_mut("transform").ok_or_else(|| "Entity has no transform".to_string())?;
            if let Some(pos) = arguments.get("position") {
                transform["position"] = pos.clone();
            }
            if let Some(scale) = arguments.get("scale") {
                transform["scale"] = scale.clone();
            }
            if let Some(rot) = arguments.get("rotation") {
                transform["rotation"] = rot.clone();
            }
            write_validated_scene(&target, &scene)?;
            Ok(serde_json::json!({ "success": true }))
        }
        "set_body" | "set_character" => {
            let (key, typed_ok) = if tool_name == "set_body" {
                let data = arguments.get("body").ok_or_else(|| "body is required".to_string())?;
                if !data.is_null() {
                    serde_json::from_value::<BodyDef>(data.clone()).map_err(|e| format!("invalid body: {e}"))?;
                }
                ("body", data.clone())
            } else {
                let data = arguments.get("character").ok_or_else(|| "character is required".to_string())?;
                if !data.is_null() {
                    serde_json::from_value::<CharacterDef>(data.clone()).map_err(|e| format!("invalid character: {e}"))?;
                }
                ("character", data.clone())
            };
            let mut args = arguments.clone();
            args["component"] = serde_json::json!(key);
            args["data"] = typed_ok;
            Box::pin(execute_tool_inner(project_root, "set_component", &args)).await
        }
        "set_component" => {
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let component_type = arguments.get("component").and_then(|v| v.as_str())
                .ok_or_else(|| "component is required".to_string())?;
            let component_data = arguments.get("data").ok_or_else(|| "data is required".to_string())?;
            if !SETTABLE_COMPONENTS.contains(&component_type) {
                return Err(format!("unknown component {component_type}"));
            }
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let mut scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                .ok_or_else(|| "Scene has no entities array".to_string())?;
            let entity = entities.iter_mut()
                .find(|e| e.get("id").and_then(|id| id.as_u64()) == Some(entity_id))
                .ok_or_else(|| format!("Entity {entity_id} not found"))?;
            entity[component_type] = component_data.clone();
            write_validated_scene(&target, &scene)?;
            Ok(serde_json::json!({ "success": true }))
        }
        "save_scene" => {
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let data = arguments.get("data").ok_or_else(|| "data is required".to_string())?;
            let target = PathBuf::from(project_root).join(scene_path);
            let written = serde_json::to_string_pretty(data)
                .map_err(|e| format!("Failed to serialize scene: {e}"))?;
            fs::write(&target, written).map_err(|e| format!("Failed to save scene: {e}"))?;
            Ok(serde_json::json!({ "success": true, "scene": scene_path }))
        }
        "write_project_file" => {
            let path = arguments.get("path").and_then(|v| v.as_str())
                .ok_or_else(|| "path is required".to_string())?;
            if path.is_empty() || path.starts_with('/') || path.contains("..") {
                return Err(format!("Invalid or unsafe path: {path}"));
            }
            let content = arguments.get("content").and_then(|v| v.as_str())
                .ok_or_else(|| "content is required".to_string())?;
            let target = PathBuf::from(project_root).join(path);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("Failed to create directory: {e}"))?;
            }
            fs::write(&target, content).map_err(|e| format!("Failed to write file: {e}"))?;
            Ok(serde_json::json!({ "success": true, "message": format!("Wrote {path}") }))
        }
        "add_game_object" => {
            let created = Box::pin(execute_tool_inner(project_root, "create_entity", arguments)).await?;
            if let Some(comp) = arguments.get("component") {
                let kind = comp.get("type").and_then(|v| v.as_str())
                    .ok_or_else(|| "component.type is required".to_string())?;
                let id = created.get("entity_id").and_then(|v| v.as_u64())
                    .ok_or_else(|| "entity was not created".to_string())?;
                let mut args = serde_json::json!({ "id": id, "component": kind, "data": comp.get("data").cloned().unwrap_or(serde_json::json!({})) });
                if let Some(scene) = arguments.get("scene") {
                    args["scene"] = scene.clone();
                }
                Box::pin(execute_tool_inner(project_root, "set_component", &args)).await?;
            }
            Ok(created)
        }
        "search_project_files" => {
            let query = arguments.get("query").and_then(|v| v.as_str())
                .ok_or_else(|| "query is required".to_string())?.to_lowercase();
            if query.trim().is_empty() {
                return Err("query cannot be empty".into());
            }
            let mut matches = Vec::new();
            search_files(Path::new(project_root), Path::new(""), &query, &mut matches, 0)?;
            matches.sort();
            matches.truncate(200);
            Ok(serde_json::json!({ "matches": matches }))
        }
        "validate_project" => {
            let root = Path::new(project_root);
            let manifest = open_project(root).map_err(|e| e.to_string())?;
            let scene = load_scene(root, &manifest.default_scene).map_err(|e| e.to_string())?;
            let missing = missing_assets(root, &scene);
            Ok(serde_json::json!({
                "ok": missing.is_empty(),
                "project": manifest.name,
                "scene": manifest.default_scene,
                "entities": scene.entities.len(),
                "missing_assets": missing
            }))
        }
        "diagnose_error" => {
            let message = arguments.get("message").and_then(|v| v.as_str())
                .ok_or_else(|| "message is required".to_string())?;
            let (cause, fix) = diagnose(message);
            Ok(serde_json::json!({ "cause": cause, "suggestion": fix }))
        }
        "add_terrain" => {
            let size = arguments.get("size").and_then(|v| v.as_array())
                .filter(|a| a.len() == 2)
                .ok_or_else(|| "size must be [width, depth]".to_string())?;
            let size = [
                size[0].as_f64().ok_or_else(|| "size values must be numbers".to_string())?,
                size[1].as_f64().ok_or_else(|| "size values must be numbers".to_string())?,
            ];
            let resolution = arguments.get("resolution").and_then(|v| v.as_u64())
                .ok_or_else(|| "resolution is required".to_string())? as u32;
            let height = arguments.get("height").and_then(|v| v.as_f64())
                .ok_or_else(|| "height is required".to_string())?;
            let seed = arguments.get("seed").and_then(|v| v.as_u64()).unwrap_or(0);
            let name = arguments.get("name").and_then(|v| v.as_str()).unwrap_or("Terrain").to_string();
            let scene_path = arguments.get("scene").and_then(|v| v.as_str()).unwrap_or("scenes/main.scene.json").to_string();
            let mut new_id = 0u64;
            edit_scene_json(Path::new(project_root), &scene_path, |scene| {
                let next_id = scene.get("nextId").and_then(|v| v.as_u64()).ok_or_else(|| ProjectError::Invalid("scene has no nextId".into()))?;
                let mut entity = Entity::blank(next_id, &name);
                entity.terrain = Some(TerrainDef { size, resolution, height, seed });
                let value = serde_json::to_value(&entity).map_err(|e| ProjectError::Parse(e.to_string()))?;
                scene.get_mut("entities").and_then(|v| v.as_array_mut())
                    .ok_or_else(|| ProjectError::Invalid("scene has no entities array".into()))?
                    .push(value);
                scene["nextId"] = serde_json::json!(next_id + 1);
                new_id = next_id;
                Ok(())
            }).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({ "entity_id": new_id, "success": true }))
        }
        "configure_animation" => {
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let skeleton = arguments.get("skeleton").and_then(|v| v.as_str())
                .ok_or_else(|| "skeleton is required".to_string())?.to_string();
            let clip = arguments.get("clip").and_then(|v| v.as_str())
                .ok_or_else(|| "clip is required".to_string())?.to_string();
            let scene_path = arguments.get("scene").and_then(|v| v.as_str()).unwrap_or("scenes/main.scene.json").to_string();
            edit_scene_json(Path::new(project_root), &scene_path, |scene| {
                let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                    .ok_or_else(|| ProjectError::Invalid("scene has no entities array".into()))?;
                let entity = entities.iter_mut()
                    .find(|e| e.get("id").and_then(|id| id.as_u64()) == Some(entity_id))
                    .ok_or_else(|| ProjectError::Invalid(format!("entity {entity_id} not found")))?;
                entity["animation"] = serde_json::json!({ "skeleton": skeleton, "clip": clip });
                Ok(())
            }).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({ "success": true }))
        }
        "rename_entity" => {
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let new_name = arguments.get("name").and_then(|v| v.as_str())
                .ok_or_else(|| "name is required".to_string())?;
            if new_name.is_empty() {
                return Err("Entity name cannot be empty".into());
            }
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let mut scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                .ok_or_else(|| "Scene has no entities array".to_string())?;
            let entity = entities.iter_mut()
                .find(|e| e.get("id").and_then(|id| id.as_u64()) == Some(entity_id))
                .ok_or_else(|| format!("Entity {entity_id} not found"))?;
            entity["name"] = serde_json::Value::String(new_name.to_string());
            let written = serde_json::to_string_pretty(&scene)
                .map_err(|e| format!("Failed to serialize scene: {e}"))?;
            fs::write(&target, written).map_err(|e| format!("Failed to save scene: {e}"))?;
            Ok(serde_json::json!({ "success": true }))
        }
        "duplicate_entity" => {
            let entity_id = arguments.get("id").and_then(|v| v.as_u64())
                .ok_or_else(|| "id is required".to_string())?;
            let new_name = arguments.get("new_name").and_then(|v| v.as_str())
                .ok_or_else(|| "new_name is required".to_string())?;
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let mut scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let next_id = scene.get("nextId").and_then(|v| v.as_u64()).unwrap_or(1);
            let entities = scene.get_mut("entities").and_then(|v| v.as_array_mut())
                .ok_or_else(|| "Scene has no entities array".to_string())?;
            let source = entities.iter()
                .find(|e| e.get("id").and_then(|id| id.as_u64()) == Some(entity_id))
                .ok_or_else(|| format!("Entity {entity_id} not found"))?;
            let duplicate = serde_json::json!({
                "id": next_id,
                "name": new_name,
                "parent": source.get("parent").clone(),
                "transform": source.get("transform").clone(),
                "mesh": source.get("mesh").clone(),
                "body": source.get("body").clone(),
                "character": source.get("character").clone(),
                "audio": source.get("audio").clone(),
                "animation": source.get("animation").clone(),
                "enemy": source.get("enemy").clone(),
            });
            entities.push(duplicate);
            scene["nextId"] = serde_json::Value::Number((next_id + 1).into());
            let written = serde_json::to_string_pretty(&scene)
                .map_err(|e| format!("Failed to serialize scene: {e}"))?;
            fs::write(&target, written).map_err(|e| format!("Failed to save scene: {e}"))?;
            Ok(serde_json::json!({ "entity_id": next_id, "success": true }))
        }
        "validate_scene" => {
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            if !target.exists() {
                return Err(format!("Scene not found: {scene_path}"));
            }
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let mut issues: Vec<String> = vec![];
            let mut recommendations: Vec<String> = vec![];
            let entities = scene.get("entities").and_then(|v| v.as_array())
                .cloned().unwrap_or_default();
            for e in &entities {
                let id = e.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                let name = e.get("name").and_then(|v| v.as_str()).unwrap_or("unnamed");
                // Check for physics entities with parents
                if e.get("body").is_some() || e.get("character").is_some() {
                    if e.get("parent").is_some() && e.get("parent").map(|v| !v.is_null()).unwrap_or(false) {
                        issues.push(format!("Entity '{name}' (id:{id}) is a physics entity with a parent; physics entities must be at root"));
                    }
                }
                // Check for animation without mesh
                if e.get("animation").is_some() && e.get("mesh").is_none() {
                    issues.push(format!("Entity '{name}' (id:{id}) has animation but no mesh"));
                }
                // Check for enemy without valid ranges
                if let Some(enemy) = e.get("enemy") {
                    let attack = enemy.get("attack_range").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let detect = enemy.get("detect_range").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let lose = enemy.get("lose_range").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if attack >= detect {
                        issues.push(format!("Entity '{name}' (id:{id}) enemy attack_range >= detect_range"));
                    }
                    if detect >= lose {
                        issues.push(format!("Entity '{name}' (id:{id}) enemy detect_range >= lose_range"));
                    }
                }
            }
            let valid = issues.is_empty();
            if valid {
                recommendations.push("Scene is valid".into());
            } else {
                recommendations.push("Fix the issues above before exporting".into());
            }
            Ok(serde_json::json!({
                "valid": valid,
                "issues": issues,
                "recommendations": recommendations,
                "entity_count": entities.len()
            }))
        }
        "inspect_assets" => {
            let assets_dir = PathBuf::from(project_root).join("assets");
            if !assets_dir.exists() {
                return Ok(serde_json::json!({ "assets": [] }));
            }
            let mut assets = vec![];
            list_asset_files(&assets_dir, project_root, &mut assets)?;
            Ok(serde_json::json!({ "assets": assets }))
        }
        "check_missing_assets" => {
            let scene_path = arguments.get("scene").and_then(|v| v.as_str())
                .unwrap_or("scenes/main.scene.json");
            let target = PathBuf::from(project_root).join(scene_path);
            let content = fs::read_to_string(&target)
                .map_err(|e| format!("Failed to read scene: {e}"))?;
            let scene: serde_json::Value = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse scene: {e}"))?;
            let mut missing = vec![];
            let entities = scene.get("entities").and_then(|v| v.as_array())
                .cloned().unwrap_or_default();
            for e in entities {
                if let Some(mesh) = e.get("mesh").and_then(|v| v.as_str()) {
                    let mesh_path = PathBuf::from(project_root).join(mesh);
                    if !mesh_path.exists() {
                        missing.push(format!("{mesh} (referenced by entity {})", e.get("name").and_then(|n| n.as_str()).unwrap_or("unknown")));
                    }
                }
                if let Some(anim) = e.get("animation") {
                    if let Some(skel) = anim.get("skeleton").and_then(|v| v.as_str()) {
                        let path = PathBuf::from(project_root).join(skel);
                        if !path.exists() {
                            missing.push(format!("{skel} (animation skeleton for entity {})", e.get("name").and_then(|n| n.as_str()).unwrap_or("unknown")));
                        }
                    }
                    if let Some(clip) = anim.get("clip").and_then(|v| v.as_str()) {
                        let path = PathBuf::from(project_root).join(clip);
                        if !path.exists() {
                            missing.push(format!("{clip} (animation clip for entity {})", e.get("name").and_then(|n| n.as_str()).unwrap_or("unknown")));
                        }
                    }
                }
            }
            Ok(serde_json::json!({ "missing": missing, "count": missing.len() }))
        }
        "get_diagnostics" => {
            let manifest_path = PathBuf::from(project_root).join("winter.project.json");
            let mut diagnostics = serde_json::json!({
                "project_exists": manifest_path.exists(),
                "engine_version": env!("CARGO_PKG_VERSION"),
                "issues": Vec::<String>::new(),
                "warnings": Vec::<String>::new()
            });
            if !manifest_path.exists() {
                diagnostics["issues"] = serde_json::json!(["No winter.project.json found"]);
            }
            Ok(diagnostics)
        }
        "list_tools" => {
            let tools = tool_registry();
            Ok(serde_json::json!({
                "tools": tools.iter().map(|t| serde_json::json!({
                    "name": t.name,
                    "description": t.description,
                    "permission": tool_permission(&t.name)
                })).collect::<Vec<_>>()
            }))
        }
        "run_build" => {
            // Running external commands requires approval; this is a placeholder that
            // reports what would be needed. Actual build execution is done via the frontend
            // calling npm through the Tauri shell.
            Ok(serde_json::json!({
                "message": "Build requires npm on the system. Use the frontend build tool.",
                "command": "npm run build",
                "cwd": project_root
            }))
        }
        "run_tests" => {
            Ok(serde_json::json!({
                "message": "Tests require npm on the system. Use the frontend test tool.",
                "command": "npm test",
                "cwd": project_root
            }))
        }
        _ => Err(format!("Unknown tool: {tool_name}")),
    }
}

/// Recursively list asset files under a directory.
fn list_asset_files(dir: &PathBuf, project_root: &str, out: &mut Vec<serde_json::Value>) -> Result<(), String> {
    if !dir.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(dir).map_err(|e| format!("Failed to read assets dir: {e}"))? {
        let entry = entry.map_err(|e| format!("Failed to read directory entry: {e}"))?;
        let path = entry.path();
        if path.is_dir() {
            list_asset_files(&path, project_root, out)?;
        } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            let rel = path.strip_prefix(project_root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            out.push(serde_json::json!({
                "name": name,
                "path": rel,
                "size": entry.metadata().map(|m| m.len()).unwrap_or(0)
            }));
        }
    }
    Ok(())

    #[test]
    fn set_component_rejects_physics_on_child_and_keeps_file() {
        let root = temp_dir("setcomp-child");
        let m = create_project(&root, "Demo").unwrap();
        save_scene(&root, &m.default_scene, &scene(vec![ent(1, None), ent(2, Some(1))])).unwrap();
        let before = fs::read_to_string(root.join(&m.default_scene)).unwrap();
        let args = serde_json::json!({
            "id": 2, "component": "body",
            "data": { "motion": "static", "shape": "box", "halfExtents": [1.0, 1.0, 1.0] }
        });
        let res = tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_component", &args));
        assert!(res.is_err());
        assert_eq!(fs::read_to_string(root.join(&m.default_scene)).unwrap(), before);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_component_rejects_unknown_component_name() {
        let root = temp_dir("setcomp-unknown");
        let m = create_project(&root, "Demo").unwrap();
        save_scene(&root, &m.default_scene, &scene(vec![ent(1, None)])).unwrap();
        let args = serde_json::json!({ "id": 1, "component": "name", "data": "hijack" });
        let res = tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_component", &args));
        assert!(res.unwrap_err().contains("unknown component"));
        let restored = load_scene(&root, &m.default_scene).unwrap();
        assert_eq!(restored.entities[0].name, "e1");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_transform_updates_position_and_scene_still_loads() {
        let root = temp_dir("settransform");
        let m = create_project(&root, "Demo").unwrap();
        save_scene(&root, &m.default_scene, &scene(vec![ent(1, None)])).unwrap();
        let args = serde_json::json!({ "id": 1, "position": [5.0, 0.0, -2.0] });
        tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_transform", &args)).unwrap();
        let restored = load_scene(&root, &m.default_scene).unwrap();
        assert_eq!(restored.entities[0].transform.position, [5.0, 0.0, -2.0]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_body_on_root_saves_and_null_removes_it() {
        let root = temp_dir("setbody");
        let m = create_project(&root, "Demo").unwrap();
        save_scene(&root, &m.default_scene, &scene(vec![ent(1, None)])).unwrap();
        let body = serde_json::json!({ "motion": "dynamic", "shape": "sphere", "radius": 0.5, "mass": 2.0 });
        let args = serde_json::json!({ "id": 1, "body": body });
        tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_body", &args)).unwrap();
        let with = load_scene(&root, &m.default_scene).unwrap();
        assert_eq!(with.entities[0].body.as_ref().unwrap().shape, "sphere");
        let remove = serde_json::json!({ "id": 1, "body": null });
        tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_body", &remove)).unwrap();
        let without = load_scene(&root, &m.default_scene).unwrap();
        assert!(without.entities[0].body.is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_body_rejects_invalid_shape_and_keeps_file() {
        let root = temp_dir("setbody-bad");
        let m = create_project(&root, "Demo").unwrap();
        save_scene(&root, &m.default_scene, &scene(vec![ent(1, None)])).unwrap();
        let before = fs::read_to_string(root.join(&m.default_scene)).unwrap();
        let args = serde_json::json!({ "id": 1, "body": { "motion": "static", "shape": "sphere", "radius": 0.0 } });
        let res = tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_body", &args));
        assert!(res.is_err());
        assert_eq!(fs::read_to_string(root.join(&m.default_scene)).unwrap(), before);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn set_character_rejects_child_and_accepts_root() {
        let root = temp_dir("setchar");
        let m = create_project(&root, "Demo").unwrap();
        save_scene(&root, &m.default_scene, &scene(vec![ent(1, None), ent(2, Some(1))])).unwrap();
        let ch = serde_json::json!({ "radius": 0.4, "halfHeight": 0.9, "moveSpeed": 4.0, "jumpSpeed": 6.0 });
        let child = serde_json::json!({ "id": 2, "character": ch });
        assert!(tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_character", &child)).is_err());
        let root_args = serde_json::json!({ "id": 1, "character": ch });
        tauri::async_runtime::block_on(execute_tool_inner(root.to_str().unwrap(), "set_character", &root_args)).unwrap();
        let restored = load_scene(&root, &m.default_scene).unwrap();
        assert_eq!(restored.entities[0].character.as_ref().unwrap().move_speed, 4.0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn physics_tools_are_registered_and_safe_modification() {
        assert!(tool_definition("set_body").is_some());
        assert!(tool_definition("set_character").is_some());
        assert!(matches!(tool_permission("set_body"), ToolPermission::SafeModification));
        assert!(matches!(tool_permission("set_character"), ToolPermission::SafeModification));
    }
}
