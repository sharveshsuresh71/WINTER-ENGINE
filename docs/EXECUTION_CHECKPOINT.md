# Execution checkpoint

Updated 2026-12-24.

## Completed
- Milestone 0 (audit): baseline re-run (build 0, unit 181/181, render 9/9). Audit docs updated in place: `docs/MASTER_ENGINE_AUDIT.md`, `docs/MASTER_INTEGRATION_MATRIX.md`. Created `docs/WINDOWS_DESKTOP_ROADMAP.md`, `docs/KNOWN_LIMITATIONS.md`.
- Framework decision: Tauri, chosen on evidence. Linux prerequisites installed in this environment only (webkit2gtk-4.1 2.52.6, gtk+-3.0 3.24.41, libsoup-3.0 3.4.4, xvfb).
- Tauri shell: `desktop/src-tauri` builds with `cargo build` (dev, exit 0). Launched under Xvfb: process alive after 12 s, window titled "WINTER ENGINE" found, screenshot shows the frontend rendered.
- Project format (Rust, `desktop/src-tauri/src/project.rs`): versioned manifest and scene files, validation (duplicate ids, missing parents, cycles, non-finite transforms, invalid names), safe relative paths, symlink rejection, atomic saves, invalid files not overwritten. `cargo test`: 10 passed, 0 failed.
- Tauri commands wired (`src/main.rs`): project_create, project_open, scene_load, scene_save, scene_missing_assets. Not yet called from any UI.

## Current milestone
Milestone 1 (desktop shell). Partially done: window and backend commands exist; no UI yet.

## Changed files
- `docs/MASTER_ENGINE_AUDIT.md` (appended Milestone 0 section)
- `docs/MASTER_INTEGRATION_MATRIX.md` (appended note)
- `docs/WINDOWS_DESKTOP_ROADMAP.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/EXECUTION_CHECKPOINT.md` (new)
- `desktop/` (new): `src-tauri/Cargo.toml`, `build.rs`, `tauri.conf.json`, `capabilities/default.json`, `src/main.rs`, `src/project.rs`, `icons/icon.png` (generated), `ui/index.html` (placeholder)

No TypeScript source under `src/` was changed. The Node suite was not re-run after this work; it does not cover `desktop/`.

## Exact commands and results
- `npm run build` → exit 0
- `npm test` → exit 0, 181/181
- `npm run test:render` → exit 0, 9/9
- `cargo build --manifest-path desktop/src-tauri/Cargo.toml` → exit 0
- `cargo test --manifest-path desktop/src-tauri/Cargo.toml` → exit 0, 10/10
- Launch: `Xvfb :99`, then the debug binary under DISPLAY=:99 → alive after 12 s, window found by title, screenshot at /tmp/shell.png

## Known gaps
- Frontend is a placeholder; the existing engine is not loaded in the shell.
- `tauri.conf.json` bundle targets `nsis` with no icon list yet; no Windows build has been attempted.
- Windows runtime verification: BLOCKED (no Windows machine).
- Project paths come from a text field planned for the UI; no native folder dialog yet.
- Renderer, asset import, animation, Play mode, input, scripting, audio, navigation, particles, terrain, AI, debugger, export and sample game: not started.

## Remaining work, in order
1. Replace `desktop/ui/index.html` with the editor layout (menu, project manager, hierarchy, inspector, console, status bar) and call the five Tauri commands from it.
2. Build the existing TypeScript engine into `desktop/ui/engine/` via a script, and render a viewport with `createEngine` in the editor.
3. GLB import: validate, reference by project-relative path, load into the viewport. Verify with a real asset from `assets/`.
4. Play/Stop using the engine lifecycle; character controller in Play mode.
5. Windows PowerShell build, package and smoke-test scripts. Mark Windows runtime as BLOCKED.

## Exact next task
Create `desktop/ui/index.html` plus a `desktop/ui/app.js` that calls `window.__TAURI__.core.invoke('project_create'|'project_open'|'scene_load'|'scene_save')` (set `"withGlobalTauri": true` in `tauri.conf.json`), and check it with a Xvfb screenshot and an `xdotool` click on "New project".
