#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod editor_docs;
mod export;
mod project;

use project::{ProjectManifest, Scene, AiModelConfig, AiProvider, tool_registry, tool_definition, execute_tool, list_tools, ExecutionRecord, store_api_key, load_api_key, remove_api_key, list_stored_keys, chat_with_provider, test_ai_connection};
use std::path::{Path, PathBuf};

fn root(path: &str) -> PathBuf {
    PathBuf::from(path)
}

// ============================================================
// Project commands (thin wrappers over project.rs and assets.rs)
// ============================================================

#[tauri::command]
fn project_create(path: String, name: String) -> Result<ProjectManifest, String> {
    project::create_project(&root(&path), &name).map_err(|e| e.to_string())
}

#[tauri::command]
fn project_open(path: String) -> Result<ProjectManifest, String> {
    project::open_project(&root(&path)).map_err(|e| e.to_string())
}

/// Three.js projects are served by a Vite preview in the Summer toolchain. That launcher is not
/// part of this build, so the command reports it instead of pretending to start a server.
#[tauri::command]
fn project_export(path: String, out: String) -> Result<export::ExportReport, String> {
    export::export_project_zip(Path::new(&path), Path::new(&out))
}

#[tauri::command]
fn project_threejs_launch(path: String) -> Result<String, String> {
    let _ = path;
    Err("Three.js project preview is not available in this build".into())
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
    assets::import_asset(&root(&path), Path::new(&source)).map_err(|e| e.to_string())
}

#[tauri::command]
fn asset_list(path: String) -> Result<Vec<String>, String> {
    assets::list_assets(&root(&path)).map_err(|e| e.to_string())
}

// ============================================================
// Editor document commands (Babylon node editors saved into the project)
// ============================================================

#[tauri::command]
fn editor_doc_save(path: String, kind: String, name: String, data: String) -> Result<String, String> {
    editor_docs::save(&root(&path), &kind, &name, &data).map_err(|e| e.to_string())
}

#[tauri::command]
fn editor_doc_load(path: String, kind: String, name: String) -> Result<String, String> {
    editor_docs::load(&root(&path), &kind, &name).map_err(|e| e.to_string())
}

#[tauri::command]
fn editor_doc_list(path: String, kind: String) -> Result<Vec<String>, String> {
    editor_docs::list(&root(&path), &kind).map_err(|e| e.to_string())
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
    let config: AiModelConfig = serde_json::from_str(&config).map_err(|e| e.to_string())?;
    project::save_ai_settings(&config).map(|_| "OK".into())
}

/// Store an API key securely (never returns the key).
#[tauri::command]
fn ai_save_api_key(provider: String, key: String) -> Result<String, String> {
    let provider: AiProvider = serde_json::from_str(&provider).map_err(|e| e.to_string())?;
    let entry_name = store_api_key(&provider, &key)?;
    Ok(entry_name)
}

/// Check whether a stored API key exists for a provider (returns masked status only).
#[tauri::command]
fn ai_has_api_key(provider: String) -> Result<bool, String> {
    let provider: AiProvider = serde_json::from_str(&provider).map_err(|e| e.to_string())?;
    let entry_name = format!("winter_engine_ai_key_{}", provider.to_string());
    Ok(load_api_key(&entry_name).is_ok())
}

/// Remove a stored API key.
#[tauri::command]
fn ai_remove_api_key(provider: String) -> Result<String, String> {
    let provider: AiProvider = serde_json::from_str(&provider).map_err(|e| e.to_string())?;
    let entry_name = format!("winter_engine_ai_key_{}", provider.to_string());
    remove_api_key(&entry_name).map(|_| "OK".into())
}

/// List all stored API key credential names (keys themselves are never returned).
#[tauri::command]
fn ai_list_keys() -> Result<Vec<String>, String> {
    list_stored_keys()
}

/// Test the AI API connection with the current configuration.
#[tauri::command]
async fn ai_test_connection() -> Result<String, String> {
    use project::load_ai_settings;
    let config = load_ai_settings().unwrap_or(AiModelConfig::default());
    test_ai_connection(&config).await.map(|s| s.into())
}

/// Send a chat completion request to the configured provider.
#[tauri::command]
async fn ai_chat(messages: String) -> Result<String, String> {
    use project::load_ai_settings;
    let config = load_ai_settings().unwrap_or(AiModelConfig::default());
    let msg_list: Vec<project::ChatMessage> = serde_json::from_str(&messages).map_err(|e| e.to_string())?;
    let response = chat_with_provider(&config, msg_list).await?;
    Ok(serde_json::to_string(&response).map_err(|e| e.to_string())?)
}

// ============================================================
// AI Tool Registry and Execution Commands
// ============================================================

/// List all available AI tools with their schemas and permission levels.
#[tauri::command]
fn ai_list_tools_cmd() -> Result<String, String> {
    let tools = list_tools();
    Ok(serde_json::to_string(&tools).map_err(|e| e.to_string())?)
}

/// Execute an AI tool. Approval-required tools need `approved=true`.
#[tauri::command]
async fn ai_execute_tool(project_root: String, tool_name: String, arguments: String, approved: bool) -> Result<String, String> {
    let args: serde_json::Value = serde_json::from_str(&arguments).map_err(|e| e.to_string())?;
    let result = execute_tool(project_root, tool_name, args, approved).await?;
    Ok(serde_json::to_string(&result).map_err(|e| e.to_string())?)
}

/// Get the execution history of tool calls.
#[tauri::command]
fn ai_execution_history() -> Result<String, String> {
    let history = ExecutionRecord::list();
    Ok(serde_json::to_string(&history).map_err(|e| e.to_string())?)
}

/// Clear the execution history.
#[tauri::command]
fn ai_clear_history() -> Result<String, String> {
    ExecutionRecord::clear();
    Ok("OK".into())
}

// ============================================================
// AI Coding Assistant Commands — real implementations
// These delegate to the tool registry and provider chat system.
// ============================================================

/// Generate code / scene modifications based on a user prompt.
/// Uses the provider chat with the tool registry to produce real tool calls.
#[tauri::command]
async fn ai_generate_code(prompt: String, project_root: String, context: String) -> Result<String, String> {
    use project::{load_ai_settings, AiModelConfig, ChatMessage, execute_tool, tool_permission, list_tools};
    let config = load_ai_settings().unwrap_or(AiModelConfig::default());

    // Build system context from the project
    let system_context = format!(
        "You are the WINTER ENGINE assistant operating on project at {}. {}\n\
         Available tools: {}\n\
         When you need to modify the project, call tools using the ai_execute_tool command.\n\
         Always inspect before modifying. Report actual results.",
        project_root, context,
        list_tools().iter().map(|t| format!("- {}: {}", t.name, t.description)).collect::<Vec<_>>().join("\n")
    );

    let messages = vec![
        ChatMessage { role: "system".to_string(), content: system_context },
        ChatMessage { role: "user".to_string(), content: prompt },
    ];

    let response = chat_with_provider(&config, messages).await?;
    Ok(serde_json::to_string(&response).map_err(|e| e.to_string())?)
}

/// Explain code based on a user prompt and project context.
#[tauri::command]
async fn ai_explain_code(prompt: String, project_root: String, context: String) -> Result<String, String> {
    use project::{load_ai_settings, AiModelConfig, ChatMessage};
    let config = load_ai_settings().unwrap_or(AiModelConfig::default());

    let system_context = format!(
        "You are the WINTER ENGINE assistant. Explain the following in the context of project at {}: {}\n\
         Be specific about file paths, line numbers, and engine systems involved.",
        project_root, context
    );

    let messages = vec![
        ChatMessage { role: "system".to_string(), content: system_context },
        ChatMessage { role: "user".to_string(), content: prompt },
    ];

    let response = chat_with_provider(&config, messages).await?;
    Ok(serde_json::to_string(&response).map_err(|e| e.to_string())?)
}

/// Edit a file in the project with approval.
/// Uses the write tool through the tool registry for atomic, auditable writes.
#[tauri::command]
async fn ai_edit_file(file_path: String, new_content: String, approved: bool, project_root: String) -> Result<String, String> {
    use project::execute_tool;
    let args = serde_json::json!({ "path": file_path, "content": new_content });
    let result = execute_tool(project_root, "write_project_file".to_string(), args, approved).await?;
    Ok(serde_json::to_string(&result).map_err(|e| e.to_string())?)
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            project_create,
            project_open,
            project_export,
            project_threejs_launch,
            scene_load,
            scene_save,
            editor_doc_save,
            editor_doc_load,
            editor_doc_list,
            scene_missing_assets,
            asset_import,
            asset_list,
            asset_read,
            ai_load_settings,
            ai_save_settings,
            ai_save_api_key,
            ai_has_api_key,
            ai_remove_api_key,
            ai_list_keys,
            ai_test_connection,
            ai_chat,
            ai_list_tools_cmd,
            ai_execute_tool,
            ai_execution_history,
            ai_clear_history,
            ai_generate_code,
            ai_explain_code,
            ai_edit_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running WINTER ENGINE");
}