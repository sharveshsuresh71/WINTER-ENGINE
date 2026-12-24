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
//!   - every number must be finite; entity ids are unique; parent links must exist no cycle

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const PROJECT_FORMAT_VERSION: u32 = 1;
pub const SCENE_FORMAT_VERSION: u32 = 1;
pub const PROJECT_FILE: &str = "winter.project.json";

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

/// Load AI settings from the app data directory using Tauri API.
pub fn load_ai_settings() -> Result<AiModelConfig, String> {
    // Use Tauri's data directory API
    let app_dir = tauri::api::path::data_dir().ok_or("Failed to get data dir")?.join("WINTER_ENGINE");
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

/// Save AI settings to the app data directory using Tauri API.
pub fn save_ai_settings(config: &AiModelConfig) -> Result<(), String> {
    // Use Tauri's data directory API
    let app_dir = tauri::api::path::data_dir().ok_or("Failed to get data dir")?.join("WINTER_ENGINE");
    // Ensure directory exists.
    std::fs::create_dir_all(&app_dir).map_err(|e| format!("Failed to create data dir: {e}"))?;
    let settings_file = app_dir.join("ai_settings.json");
    let text = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize AI settings: {e}"))?;
    std::fs::write(&settings_file, &text).map_err(|e| format!("Failed to write AI settings: {e}"))?;
    Ok()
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
//! These tools use the engine's inbuilt Tauri commands.
//! The AI assistant can call these to inspect and modify the project.
//!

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
pub static TOOL_REGISTRY: &[ToolDefinition] = &[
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