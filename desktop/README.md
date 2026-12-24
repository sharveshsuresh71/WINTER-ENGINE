# WINTER ENGINE desktop editor

Tauri 2 shell with a plain-JavaScript editor (`ui/`) and a Rust project backend (`src-tauri/`).

## Status

<<<<<<< HEAD
Labels: IMPLEMENTED (code exists), TESTED (automated test passes), RUNTIME_VERIFIED (the real desktop
binary ran it on Linux under Xvfb, driven by WebDriver), BLOCKED (cannot be verified here).

| Area | Labels | Evidence |
| --- | --- | --- |
| Project create, open, save | IMPLEMENTED, TESTED, RUNTIME_VERIFIED (Linux) | `cargo test` (21), `desktop/e2e/run.mjs` |
| GLB, WAV, OGG, MP3 import | IMPLEMENTED, TESTED, RUNTIME_VERIFIED (GLB and WAV on Linux) | `cargo test`, e2e. OGG and MP3 are header-checked only. |
| Viewport, Inspector, undo and redo | IMPLEMENTED, RUNTIME_VERIFIED (Linux) | e2e: typed and keyboard edits, Ctrl+Z, Ctrl+Y |
| Play and Stop with Jolt physics | IMPLEMENTED, RUNTIME_VERIFIED (Linux) | e2e: crate lands, 3 Play/Stop cycles, no bodies left after Stop |
| Character controller in Play | IMPLEMENTED, RUNTIME_VERIFIED (Linux) | e2e: moves, jumps, lands |
| Audio on Play | IMPLEMENTED, RUNTIME_VERIFIED (Linux, voice starts and is released; no sound output measured) | e2e |
| Windows installer (NSIS) | IMPLEMENTED (CI job), BLOCKED | `.github/workflows/desktop-windows.yml`. Not run. No Windows machine. |
| Windows app launch | BLOCKED | Not verified on Windows. |
| Particles, navigation, terrain, AI in editor | not started | Cores exist in `src/game/`. |
| Debugger, sample game, export | not started | |
=======
| Area | Status |
| --- | --- |
| Project create, open, save (Rust) | Tested: `cargo test` |
| GLB import, list, read (Rust) | Tested: `cargo test` |
| Editor: hierarchy, inspector, viewport | Tested end to end on Linux (WebKitGTK, Xvfb) |
| Play and Stop with Jolt physics | Tested end to end on Linux |
| Character controller (WASD, Space) | Tested end to end on Linux |
| Windows build and NSIS installer | **UNVERIFIED.** No Windows machine was available. The icon and bundle config are set, but no installer has been built or run. |
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6

## Build and test

1. `npm ci` in the repository root.
2. `npm run desktop:ui` copies the engine's render and physics modules into `ui/engine/`. This folder is generated and git-ignored.
3. `cargo build` in `src-tauri/` builds the app. Linux needs WebKitGTK 4.1 and GTK 3 development packages.
4. `cargo test` in `src-tauri/` runs the backend tests.
5. `node desktop/e2e/run.mjs <app binary> <glb file> <work dir>` runs the end-to-end suite. It needs `tauri-driver` and `WebKitWebDriver` on the PATH, and an X display (Xvfb works). It takes about four minutes.

## Scene format

<<<<<<< HEAD
Entities may carry a `body` (static, dynamic or kinematic; box, sphere or capsule) or a `character`, not both. Any entity may also carry an `audio` component (an `assets/` WAV, OGG or MP3 with volume 0 to 1 and a loop flag). Physics entities must sit at the root of the hierarchy. Shape sizes are in metres and are multiplied by the entity's scale. Existing scenes without these keys load unchanged.

## Windows CI

`.github/workflows/desktop-windows.yml` runs on `windows-latest`: it builds the engine into the UI, runs the Rust backend tests, builds the NSIS installer with `@tauri-apps/cli@2`, and uploads it as the `winter-engine-installer` artifact. This job has not yet run; the first run will show whether the installer build works. The end-to-end suite is Linux-only for now (it uses WebKitWebDriver).
=======
Entities may carry a `body` (static, dynamic or kinematic; box, sphere or capsule) or a `character`, not both. Physics entities must sit at the root of the hierarchy. Shape sizes are in metres and are multiplied by the entity's scale. Existing scenes without these keys load unchanged.
>>>>>>> 296f4479a0e0c124229d199b210f9ecf9ed60de6
