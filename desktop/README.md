# WINTER ENGINE desktop editor

Tauri 2 shell with a plain-JavaScript editor (`ui/`) and a Rust project backend (`src-tauri/`).

## Status

| Area | Status |
| --- | --- |
| Project create, open, save (Rust) | Tested: `cargo test` |
| GLB import, list, read (Rust) | Tested: `cargo test` |
| Editor: hierarchy, inspector, viewport | Tested end to end on Linux (WebKitGTK, Xvfb) |
| Play and Stop with Jolt physics | Tested end to end on Linux |
| Character controller (WASD, Space) | Tested end to end on Linux |
| Windows build and NSIS installer | **UNVERIFIED.** No Windows machine was available. The icon and bundle config are set, but no installer has been built or run. |

## Build and test

1. `npm ci` in the repository root.
2. `npm run desktop:ui` copies the engine's render and physics modules into `ui/engine/`. This folder is generated and git-ignored.
3. `cargo build` in `src-tauri/` builds the app. Linux needs WebKitGTK 4.1 and GTK 3 development packages.
4. `cargo test` in `src-tauri/` runs the backend tests.
5. `node desktop/e2e/run.mjs <app binary> <glb file> <work dir>` runs the end-to-end suite. It needs `tauri-driver` and `WebKitWebDriver` on the PATH, and an X display (Xvfb works). It takes about four minutes.

## Scene format

Entities may carry a `body` (static, dynamic or kinematic; box, sphere or capsule) or a `character`, not both. Physics entities must sit at the root of the hierarchy. Shape sizes are in metres and are multiplied by the entity's scale. Existing scenes without these keys load unchanged.
