#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod project;

use project::{ProjectManifest, Scene};
use std::path::PathBuf;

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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            project_create,
            project_open,
            scene_load,
            scene_save,
            scene_missing_assets
        ])
        .run(tauri::generate_context!())
        .expect("error while running WINTER ENGINE");
}
