#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod project;

use project::{ProjectManifest, Scene};
use std::path::{Path, PathBuf};

fn root(path: &str) -> PathBuf {
    PathBuf::from(path)
}

#[tauri::command]
fn project_create(path: String, name: String) -> Result<ProjectManifest, String> {
    project::create_project(&root(&path), &name).map_err(|e| e.to_string())
}

#[tauri::command]
fn project_open(path: String) -> Result<ProjectManifest, String> {
    project::open_project(&root(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn scene_load(path: String, scene: String) -> Result<Scene, String> {
    project::load_scene(&root(&path), &scene).map_err(|e| e.to_string())
}

#[tauri::command]
fn scene_save(path: String, scene: String, data: Scene) -> Result<(), String> {
    project::save_scene(&root(&path), &scene, &data).map_err(|e| e.to_string())
}

#[tauri::command]
fn scene_missing_assets(path: String, scene: String) -> Result<Vec<String>, String> {
    let s = project::load_scene(&root(&path), &scene).map_err(|e| e.to_string())?;
    Ok(project::missing_assets(&root(&path), &s))
}

#[tauri::command]
fn asset_import(path: String, source: String) -> Result<String, String> {
<<<<<<< HEAD
    assets::import_asset(&root(&path), Path::new(&source)).map_err(|e| e.to_string())
=======
    assets::import_glb(&root(&path), Path::new(&source)).map_err(|e| e.to_string())
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
}

#[tauri::command]
fn asset_list(path: String) -> Result<Vec<String>, String> {
    assets::list_assets(&root(&path)).map_err(|e| e.to_string())
}

/// Returns the asset bytes as a raw binary IPC response, not as a JSON array.
#[tauri::command]
fn asset_read(path: String, asset: String) -> Result<tauri::ipc::Response, String> {
    assets::read_asset(&root(&path), &asset)
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            project_create,
            project_open,
            scene_load,
            scene_save,
            scene_missing_assets,
            asset_import,
            asset_list,
            asset_read
        ])
        .run(tauri::generate_context!())
        .expect("error while running WINTER ENGINE");
}
