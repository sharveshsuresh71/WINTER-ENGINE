# npm fix: notes

## Why `npm ci` failed
Ten internal packages were referenced but are not in any upload and are not on the public npm registry:
@dev/addons, @dev/serializers, @dev/shared-ui-components, @dev/build-tools, @tools/gui-editor,
@tools/mcp-server-core, @tools/nge-mcp-common, @tools/snippet-loader.
(@babylonjs/havok and @babylonjs/lite are public and were left in place.)

## What changed
- Removed the eight unavailable packages from every package.json that declared them.
- Root `prepare` script is now a no-op. It previously ran build-tools and a git-hook setup script that are not in the tree.
- Added dev dependencies: `babylonjs-gltf2interface` 9.40.0 (for the Babylon bridge) and `puppeteer-core` 25.13.0 (for browser tests; matches the existing override).
- Added scripts: `build:babylon-bridge`, `test:babylon-bridge`, `test:comfyui`.
- Regenerated package-lock.json. `npm ci` now completes from a clean state.

## What the removal costs
Code that imports the eight packages will not build or run until they are restored:
- Babylon's node-material, geometry, particle and render-graph editors (need shared-ui-components, serializers, gui-editor).
- The inspector and inspector-v2 packages (need shared-ui-components and serializers).
- Asset and shader build steps that used build-tools (`build:assets`, `build:shaders`, watch scripts).
The Babylon bridge and ComfyUI client do not use any of these packages.

## Verified on a clean `npm ci`
- `npm run build:babylon-bridge` builds dist/babylon-bridge.js (3.45 MB, Babylon 9.40.0).
- `npm run test:babylon-bridge` passes (headless Chrome, two-tris.glb counts match the file).
- `npm run test:comfyui` passes 6 tests; the live test is skipped without COMFYUI_URL.
Note: npm here is 10.9.9; the repo's engines field asks for npm >= 11.18.0.

## Update: editors wired in, missing packages partly restored

### Packages restored
- `@dev/shared-ui-components`, `@dev/serializers`, `@dev/addons`, `@tools/gui-editor` are back as npm aliases to the published Babylon 9.40.0 packages (`@babylonjs/shared-ui-components`, `@babylonjs/serializers`, `@babylonjs/addons`, `@babylonjs/gui-editor`). Imports that use the old names resolve again. These are public builds, not the internal sources, so any internal-only symbol will still fail.
- Still missing, no public package found on npm: `@dev/build-tools`, `@tools/mcp-server-core`, `@tools/nge-mcp-common`, `@tools/snippet-loader`. These stay removed. The bridge does not need them.
- Added `@babylonjs/node-particle-editor` 9.40.0 and `babylonjs-node-render-graph-editor` 9.40.0 (both public). The earlier note that they were not on npm was wrong: they are published under these names.
- Added `babylonjs`, `babylonjs-gui`, `babylonjs-materials` 9.40.0. The editors need them as browser globals.

### Editors in the desktop UI
- `desktop/ui/editors.js` adds an Editors button and a full-screen overlay with Node material, Geometry, Particles, Render graph, and GUI. Esc closes it.
- The bundles are UMD builds copied into `desktop/ui/vendor/babylon/` by `npm run sync:editor-vendor` (run after `npm install`).
- Each editor is created on a throwaway Babylon engine and scene, so it does not touch the WINTER scene. Editor changes are not yet saved back into WINTER projects; each editor uses its built-in save.

### Desktop UI fixes
- `engine/game/runtime/play-session.js` and `engine/game/gameplay/enemy-3d.js` imported `../../engine/profiler.js`, which resolves to a path that does not exist. Both now import `../../profiler.js`, and the built profiler is copied to `desktop/ui/engine/profiler.js`.
- That copy drops the `node:perf_hooks` import, which browsers cannot load. It uses the global `performance` instead. The repo source (`src/engine/profiler.ts`) is unchanged.

### Verified
- Headless Chromium 158 (via `@sparticuz/chromium`), desktop UI served locally: all five editors open, each creates its canvas and editor UI, and the page loads with no module or 404 errors from WINTER code.
- Not verified: the Electron or Tauri app shell, and the editors' sample preview (it fetches assets from a CDN that the test sandbox cannot reach).

## Update: Tauri shell builds, editor documents save to the project

### Rust shell (desktop/src-tauri)
- The uploaded code did not compile. `main.rs` registered project commands (project_create, project_open, scene_load, scene_save, scene_missing_assets, asset_import, asset_list, project_threejs_launch) that were never defined. They are now thin wrappers over the existing project.rs and assets.rs functions.
- `project_threejs_launch` returns an explicit error. The Vite/Summer preview launcher it was meant to call is not in this repo.
- Fixed compile errors in project.rs: `nullptr` (not Rust) to `null`, `String::slice` to char-based truncation, `&String` to `String`, `&Value` to owned `Vec` for the entity fallback, `and_then` returning bool to `map`, moved `res`/`permission`/`entities` values, missing type annotations, `ToolPermission` now `Copy`, and `tool_permission` made `pub` for main.rs.
- `cargo test`: 30 passed (25 existing project/asset tests, 5 new editor document tests).
- `cargo build` produces a debug binary; launched under Xvfb it shows the WINTER UI with the Editors button.

### Editor documents
- New `src/editor_docs.rs`: saves, loads, and lists node editor documents at `editors/<kind>/<name>.json` inside the project. Kinds: nodeMaterial, geometry, particles, renderGraph. Names are sanitized, JSON is validated, paths go through `resolve_in_project` (no `..`, no symlinks), and writes are atomic.
- Tauri commands: `editor_doc_save`, `editor_doc_load`, `editor_doc_list`.
- Editors: each node editor's built-in "Save to project" action and the overlay's Save/Load buttons use these commands. Babylon's `customLoadObservable` receives the parsed document object, and empty graphs get a `blocks` array so Babylon's deserializer accepts them.
- The GUI editor still uses its own built-in save (no serialize/load hook is wired for it yet).

### Frontend fixes
- `isThreejsProject` read `manifest.engine_version`, but the manifest serializes camelCase, so the check never matched. Now `engineVersion`.
- `window.winterProjectRoot()` exposes the open project folder to the editor module.

### Verified
- Rust: 30 unit tests pass; debug desktop binary builds and launches under Xvfb.
- Browser (headless Chromium, Tauri bridge stubbed to match the Rust command contract): save writes `editors/nodeMaterial/wintermaterial.json`, the document list updates, and load applies the saved graph back into the open editor.
- Not verified: a full click-through in the real app window (creating a project and saving through the actual Tauri bridge). The stubbed bridge matches the Rust signatures, and the Rust side is covered by the unit tests.
- Editor preview sample assets load from assets.babylonjs.com, so previews need internet access.
