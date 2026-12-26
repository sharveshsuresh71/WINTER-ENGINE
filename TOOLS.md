# WINTER tool inventory

Generated from the code. Re-check after changing project.rs, main.rs, or app.js.

## AI assistant tools (advertised to the model; each has execution code)

- `inspect_project`: Inspect the current project manifest, scene list, and engine version.
- `search_project_files`: Search for files in the project directory by name pattern.
- `read_project_file`: Read the content of a project file by relative path.
- `inspect_scene`: Inspect the current scene hierarchy, entities, and components.
- `add_game_object`: Add a new entity to the current scene.
- `add_terrain`: Add a heightfield terrain entity to the scene. Heights are generated from the seed when the engine builds it.
- `configure_animation`: Attach an Ozz skeleton and clip to an entity that has a mesh. Both must be .ozz files under assets/.
- `diagnose_error`: Diagnose a console or build error.
- `validate_project`: Validate the project for export, checking for missing assets and dependencies.
- `inspect_entity`: Inspect a specific entity by ID, including all its components.
- `rename_entity`: Rename an existing entity in the scene.
- `duplicate_entity`: Duplicate an existing entity with all its components.
- `write_project_file`: Write or overwrite a project file atomically. Requires approval.

Removed: `configure_material`. The scene schema has no material component, so it could not work.

## Desktop commands (Tauri)

- `project_create`: used by the UI
- `project_open`: used by the UI
- `project_threejs_launch`: used by the UI
- `scene_load`: used by the UI
- `scene_save`: used by the UI
- `editor_doc_save`: used by the UI
- `editor_doc_load`: used by the UI
- `editor_doc_list`: used by the UI
- `scene_missing_assets`: used by the UI
- `asset_import`: used by the UI
- `asset_list`: used by the UI
- `asset_read`: used by the UI
- `ai_load_settings`: used by the UI
- `ai_save_settings`: used by the UI
- `ai_save_api_key`: used by the UI
- `ai_has_api_key`: used by the UI
- `ai_remove_api_key`: registered, no UI control yet
- `ai_list_keys`: registered, no UI control yet
- `ai_test_connection`: used by the UI
- `ai_chat`: used by the UI
- `ai_list_tools_cmd`: used by the UI
- `ai_execute_tool`: used by the UI
- `ai_execution_history`: registered, no UI control yet
- `ai_clear_history`: registered, no UI control yet
- `ai_generate_code`: registered, no UI control yet
- `ai_explain_code`: registered, no UI control yet
- `ai_edit_file`: registered, no UI control yet

## Editor tools

- Node material, geometry, particles, render graph: Babylon 9.40.0 editors, saved to the project under `editors/<kind>/`.
- GUI editor: Babylon 9.40.0, uses its own built-in save (not project-backed).
- Editor preview sample files come from assets.babylonjs.com. They need internet access, or a local copy (see the fetch step in NPM_FIX_NOTES.md if added).

## Animation and terrain

- Ozz animation: scene component `animation` (skeleton + clip, .ozz under assets/), runtime in `src/game/ozz`, AI tool `configure_animation`.
- Terrain: scene component `terrain` (size, resolution, height, seed), AI tool `add_terrain`. The viewport does not draw terrain yet.

## Build and test tools referenced by package.json but not in this upload

These scripts point at folders that are not in the upload, so they cannot run from it:

- `tools/babylon-server`, `tools/smart-filters-editor-control`, `tools/test-tools`, `tools/snippet-loader`, `tools/memory-leak-tests`, `tools/tests`
- `scripts/treeshaking/*`, `scripts/typedoc-generator.mjs`, `scripts/generateUMDDocumentation.mjs`, `scripts/runKHRInteractivityAssetTests.mjs`
- `scripts/validateMcpRegistryMetadata.mjs`, `scripts/verifyMcpServerPackages.mjs`, `scripts/publishMcpRegistry.mjs`

Those features need the full monorepo to run.
