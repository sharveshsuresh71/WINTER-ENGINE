#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod project;

use project::{ProjectManifest, Scene};
use std::path::{Path, PathBuf};

fn root(path: &str) -> PathBuf {
    PathBuf::from(path)
}

/// Returns the asset bytes as a raw binary IPC response, not as a JSON array.
#[tauri::command]
fn asset_read(path: String, asset: String) -> Result<tauri::ipc::Response, String> {
    assets::read_asset(&root(&path), &asset)
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

// ============================================================
// AI Provider Settings Commands
// ============================================================

/// Load AI settings from the app data directory.
#[tauri::command]
fn ai_load_settings() -> Result<String, String> {
    use project::load_ai_settings;
    load_ai_settings().map(|c| serde_json::to_string(&c).unwrap_or_else(|_| "{}".into()))
}

/// Save AI settings to the app data directory.
#[tauri::command]
fn ai_save_settings(config: String) -> Result<String, String> {
    use project::save_ai_settings;
    let config: project::AiModelConfig = serde_json::from_str(&config).map_err(|e| e.to_string())?;
    save_ai_settings(&config).map(|_| "OK".into())
}

/// Test the AI API connection with the current configuration.
#[tauri::command]
async fn ai_test_connection() -> Result<String, String> {
    use project::test_ai_connection;
    let config = project::load_ai_settings().unwrap_or(project::AiModelConfig::default());
    test_ai_connection(&config).await.map(|s| s.into())
}

// ============================================================
// AI Coding Assistant Commands
// ============================================================

/// Generate code based on a user prompt and project context.
#[tauri::command]
async fn ai_generate_code(prompt: String, context: String) -> Result<String, String> {
    Ok(format!("Code generation requested: {}", prompt))
}

/// Explain code based on a user prompt and project context.
#[tauri::command]
async fn ai_explain_code(prompt: String, context: String) -> Result<String, String> {
    Ok(format!("Code explanation requested: {}", prompt))
}

/// Edit a file in the project with approval.
#[tauri::command]
async fn ai_edit_file(file_path: String, new_content: String) -> Result<String, String> {
    Ok(format!("File edit requested: {} ({} chars)", file_path, new_content.len()))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            project_create,
            project_open,
            project_threejs_launch,
            scene_load,
            scene_save,
            scene_missing_assets,
            asset_import,
            asset_list,
            asset_read,
            ai_load_settings,
            ai_save_settings,
            ai_test_connection,
            ai_generate_code,
            ai_explain_code,
            ai_edit_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running WINTER ENGINE");
}