# WINTER ENGINE — AI Tool Inventory

## Provider Architecture
Support for user-supplied API keys with the following providers:

### 1. NVIDIA Nemotron
- **Endpoint**: https://ai.nvidia.com/v1 (official NVIDIA API)
- **Model IDs**: Nemotron, Nemotron-Reward, etc. (user-configurable)
- **API Key**: User-supplied, stored in app data directory
- **Features**: Chat completion, code generation
- **Status**: Configurable, not yet connected

### 2. OpenAI
- **Endpoint**: https://api.openai.com/v1
- **Model IDs**: gpt-4o, gpt-4-turbo, gpt-3.5-turbo (user-configurable)
- **API Key**: User-supplied, never hardcoded
- **Features**: Chat completion, code completion, function calling
- **Status**: Configurable

### 3. Anthropic Claude
- **Endpoint**: https://api.anthropic.com/v1
- **Model IDs**: claude-3-opus-20240229, claude-3-sonnet-20240229 (user-configurable)
- **API Key**: User-supplied
- **Features**: Chat completion, tool use
- **Status**: Configurable

### 4. Google Gemini
- **Endpoint**: https://generativelanguage.googleapis.com/v1beta
- **Model IDs**: gemini-1.5-flash, gemini-1.5-pro (user-configurable)
- **API Key**: User-supplied
- **Features**: Chat, content generation
- **Status**: Configurable

### 5. OpenAI-compatible Endpoints
- **Endpoints**: Together API, Groq, etc.
- **Model IDs**: Provider-specific (user-configurable)
- **API Key**: User-supplied
- **Features**: Chat completion, varies by provider
- **Status**: Configurable with custom base URL

### 6. Ollama Local Models
- **Endpoint**: http://localhost:11434
- **Model IDs**: llama3, mistral, phi3, etc. (locally available)
- **API Key**: Not required (local)
- **Features**: Chat completion, local only
- **Status**: Optional, local only

## AI Tool Registry

Every tool must call actual engine implementation. Never return fabricated success.

### PROJECT Tools
| Tool | Description | Status |
|------|-------------|--------|
| `inspect_project` | Read project manifest, scene list, assets | Partial (manifest read) |
| `search_project_files` | Search by name/pattern in project | Not implemented |
| `read_project_file` | Read any project file by path | Partial (winter.project.json, summer.json) |
| `create_project_file` | Create new file in project | Not implemented |
| `edit_project_file` | Edit existing project file | Not implemented (requires approval) |
| `inspect_dependencies` | List asset/Script dependencies | Partial |

### SCENE Tools
| Tool | Description | Status |
|------|-------------|--------|
| `inspect_scene` | Read scene hierarchy, entities, components | Partial |
| `create_scene` | Create new scene file | Not implemented |
| `add_game_object` | Add entity to current scene | Partial (Tauri commands exist) |
| `remove_game_object` | Remove entity from scene | Not implemented |
| `modify_transform` | Change position/rotation/scale | Partial (Tauri commands exist) |
| `add_component` | Add mesh/body/audio/component | Partial |
| `configure_component` | Set component properties | Partial |

### RENDERING Tools
| Tool | Description | Status |
|------|-------------|--------|
| `configure_material` | Set material properties (PBR workflow not present) | Not implemented |
| `create_material` | Create new material | Not implemented |
| `configure_lighting` | Set light properties | Partial (directional light exists) |
| `configure_shadows` | Configure shadow mapping | Not implemented |

### ASSETS Tools
| Tool | Description | Status |
|------|-------------|--------|
| `import_asset` | Import GLB file | Partial (Tauri command exists) |
| `inspect_asset` | Read asset metadata | Partial |
| `create_asset_manifest` | Generate asset manifest | Not implemented |
| `inspect_asset_dependencies` | List asset dependencies | Partial |

### GAMEPLAY Tools
| Tool | Description | Status |
|------|-------------|--------|
| `create_character_controller` | Setup physics character | Partial |
| `configure_physics` | Set physics parameters | Partial |
| `configure_animation` | Animation config (not implemented) | Not implemented |
| `configure_navigation` | Recast navigation setup | Present but not exposed |
| `create_gameplay_script` | Create TypeScript script | Partial (file creation not implemented) |

### DEBUGGING Tools
| Tool | Description | Status |
|------|-------------|--------|
| `inspect_console` | Read console log | Present |
| `diagnose_error` | Error analysis | Not implemented |
| `run_typecheck` | TypeScript type checking | Not implemented |
| `run_tests` | Run project tests | Not implemented |
| `run_build` | Build the project | Not implemented |
| `inspect_performance` | Performance metrics | Basic (drawn/culled counts) |

### EXPORT Tools
| Tool | Description | Status |
|------|-------------|--------|
| `validate_project` | Check project completeness | Partial |
| `prepare_release` | Prepare release build | Not implemented |
| `export_project_zip` | Create ZIP export | Not implemented |
| `build_windows` | Build Windows executable | Not implemented |
| `generate_export_report` | Generate EXPORT_REPORT.md | Not implemented |

## AI Permission System

Six levels, ask before destructive changes:

1. **Read-only inspection** — View project, scenes, assets, no modifications
2. **Suggested changes** — Propose changes, show before/after, user decides
3. **User-approved file modifications** — Edit files after explicit user approval
4. **User-approved engine operations** — Run builds, exports after approval
5. **User-approved terminal commands** — Execute shell commands after approval
6. **User-approved builds and exports** — Generate ZIP, installer after full approval

**Always show**:
- Files affected
- Proposed changes
- Reason for changes
- Validation results
- Undo/rollback capability where feasible

## AI High-Quality Game Creation Workflow

The assistant should be able to:

1. ✅ Understand the game idea — In progress (natural language chat)
2. ⬜ Inspect existing project systems — Partial (can read manifest, scene info)
3. ⬜ Plan the required gameplay — In progress (chat planning)
4. ⬜ Identify required assets — Partial (can list assets, import GLB)
5. ⬜ Generate or import suitable assets — Partial (GLB import works)
6. ⬜ Build scenes using real engine tools — Partial (entity creation works)
7. ⬜ Configure lighting and materials — Limited (basic lighting only)
8. ⬜ Create gameplay scripts — Partial (TS file creation not implemented)
9. ⬜ Configure physics and animation — Partial (basic physics shapes)
10. ⬜ Build environments — Limited (no terrain)
11. ⬜ Run the game — ✅ Works (Play button)
12. ⬜ Inspect errors — Partial (console logging)
13. ⬜ Measure performance — Basic (drawn/culled counts)
14. ⬜ Improve visual quality — Limited (no PBR, basic shaders)
15. ⬜ Run regression tests — ❌ Not implemented
16. ⬜ Prepare a release — ❌ Not implemented

**The AI must distinguish between actual assets and placeholders** — Must check if mesh exists on disk before referencing it.

## Tool Execution Hierarchy

```
User Request
    ↓
Permission Check (level 1-6)
    ↓
If approved → Tool Execution
    ↓
Result Verification
    ↓
Show Result to User
    ↓
Store in History
    ↓
Offer Undo/Rollback (if applicable)
```

## Security Requirements

- ✅ Never hardcode API keys
- ✅ Use secure OS credential storage (app data directory)
- ✅ Never expose secrets in logs or project exports
- ✅ Prompt for API key on first use, persist after
- ✅ Prompt approval before destructive operations
- ✅ Show files affected before editing
- ✅ Provide undo/rollback where feasible
- ✅ Sanitize all user input to tool commands

## Workflow Integration

The AI assistant sits in the WINTER ENGINE editor sidebar. User configures provider + key once. Then:

1. **Chat**: Natural language requests
2. **Tools**: Assistant selects appropriate tool from registry
3. **Approval**: User approves/file edit/operation
4. **Execution**: Tool calls actual engine implementation
5. **Result**: Assistant shows verification + next steps
6. **Loop**: Continue or finish

## Currently Available (from this session)

- `ai_load_settings` / `ai_save_settings`: Load/save provider config
- `ai_test_connection`: Verify provider config
- `ai_generate_code`: Generate code from prompt + context
- `ai_explain_code`: Explain code with project context
- `ai_edit_file`: Request file edit with approval dialog
- AI Assistant panel in UI (chat interface, send button, new chat)
- Provider selection UI (NVIDIA, OpenAI, Anthropic, Google, OpenAI-compatible, Ollama)
- API key configuration UI
- Test Connection button

**Missing**: Actual API calls to any provider, real tool execution with verification, full project inspection, export functionality.